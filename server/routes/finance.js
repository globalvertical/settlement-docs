import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { EXPORT_DIR, DOC_TYPES, DOC_LABELS, FINANCE_USERNAME } from '../config.js';
import { get, all, run, parseJson, nowIso } from '../db.js';
import {
  requireAuth, requireRole, requireFinanceReady, financePasswordPending, loadBusinessForUser, canAccessBusiness, audit,
  hashPassword, verifyPassword, ownerUserId, parseCookies,
} from '../auth.js';
import {
  applyDocumentChanges, applyTemplateToBusiness, applyFinalAccount, ensureDocumentRendered, getActiveBinding, getTemplateByCode,
  getBusinessBundle, contextForDoc, resolveDocType, absPath, getTemplateById, documentSummaries, uid,
} from '../template-engine.js';
import { validateBusiness } from '../validators.js';
import { notify, publishToRoles } from '../realtime.js';
import { buildFullZipForBusiness, buildBatchZip } from '../export-service.js';
import {
  asyncH, businessSummary, businessDetail, httpError, sendErr, latestExport, docFileBaseName, zipBaseName, statusLabel, businessOwner,
} from './helpers.js';

const router = express.Router();

function passwordStrong(pw) {
  return typeof pw === 'string' && pw.length >= 10 && /[A-Z]/.test(pw) && /[a-z]/.test(pw) && /\d/.test(pw) && /[^A-Za-z0-9]/.test(pw);
}

function requireFinanceOrAdminReady(req, res, next) {
  requireAuth(req, res, () => {
    if (!['finance', 'admin'].includes(req.user.role)) return sendErr(res, 403, 'FORBIDDEN', '无权限执行此操作');
    if (req.user.role === 'finance' && financePasswordPending(req)) return sendErr(res, 403, 'PASSWORD_CHANGE_REQUIRED', '请先修改财务初始密码，修改后方可审核、修改与导出单证');
    next();
  });
}

function pushFinanceAndOwner(business, { title, message, type, eventType, ownerAlso = true }) {
  const ownerUid = ownerUserId(business.owner_id);
  if (ownerAlso && ownerUid) {
    notify({ userIds: [ownerUid], businessId: business.id, type, title, message, eventType });
  } else {
    publishToRoles(['finance'], { type: eventType, title, message, businessId: business.id, at: nowIso() });
  }
  publishToRoles(['finance'], { type: eventType, title, message, businessId: business.id, at: nowIso() });
}

// ---------------------------------------------------------------------------
// 财务直接修改单证任意字段 -> 新版本
// ---------------------------------------------------------------------------
router.post('/documents/:id/edit', requireAuth, requireRole('finance'), requireFinanceReady, asyncH(async (req, res) => {
  const doc = get('SELECT * FROM documents WHERE id = ?', [req.params.id]);
  if (!doc) throw httpError(404, 'NOT_FOUND', '单证不存在');
  const bundle = getBusinessBundle(doc.business_id);
  const { file } = getActiveBinding(bundle.business.finance_template_id, doc.doc_type);
  const allowedKeys = new Set(parseJson(file?.placeholder_map, []));
  const rawChanges = req.body?.changes;
  if (!rawChanges || typeof rawChanges !== 'object' || !Object.keys(rawChanges).length) throw httpError(422, 'NO_CHANGES', '没有需要保存的字段修改');
  const changes = {};
  for (const [k, v] of Object.entries(rawChanges)) {
    if (!/^[a-zA-Z0-9_]+$/.test(k)) throw httpError(422, 'BAD_FIELD', `非法字段名: ${k}`);
    if (allowedKeys.size && !allowedKeys.has(k)) throw httpError(422, 'FIELD_NOT_IN_TEMPLATE', `字段 ${k} 不在当前模板占位符列表中`);
    if (v !== null && typeof v === 'object') throw httpError(422, 'BAD_VALUE', `字段 ${k} 的值格式不正确`);
    const s = v === null || v === undefined ? '' : String(v);
    if (s.length > 2000) throw httpError(422, 'VALUE_TOO_LONG', `字段 ${k} 内容过长`);
    changes[k] = s;
  }
  const comment = String(req.body?.comment || '').slice(0, 300);
  const result = await applyDocumentChanges({ documentId: doc.id, changes, actor: req.user, comment, changeType: 'finance_edit' });
  if (result.noChange) return res.json({ ok: true, noChange: true, message: '内容未变化，未生成新版本', validation: validateBusiness(doc.business_id) });
  const f = parseJson(bundle.business.fields, {});
  const labels = result.changedFields.map((c) => c.label).join('、');
  const biz = get('SELECT * FROM businesses WHERE id = ?', [doc.business_id]);
  audit(req, {
    action: 'finance_edit', ownerId: biz.owner_id, businessId: biz.id, targetType: 'document', targetId: doc.id,
    detail: { doc_type: doc.doc_type, doc_label: DOC_LABELS[doc.doc_type], version: result.version, contract_no: f.contract_no, fields: result.changedFields, comment, status_after: biz.status },
    before: Object.fromEntries(result.changedFields.map((c) => [c.token, c.before])),
    after: Object.fromEntries(result.changedFields.map((c) => [c.token, c.after])),
  });
  notify({
    userIds: [ownerUserId(biz.owner_id)], businessId: biz.id, type: 'finance_edited', eventType: 'finance_edited',
    title: '财务修改了您的单证', message: `财务已修改 ${f.contract_no} 的「${DOC_LABELS[doc.doc_type]}」字段（${labels}），新版本 v${result.version}，请查看版本差异。`,
  });
  publishToRoles(['finance'], { type: 'finance_edited', title: '单证已修改', message: `${f.contract_no} · ${DOC_LABELS[doc.doc_type]} → v${result.version}`, businessId: biz.id, at: nowIso() });
  res.json({ ok: true, document: { id: doc.id, doc_type: doc.doc_type, version: result.version }, changedFields: result.changedFields, validation: validateBusiness(biz.id), business: businessSummary(biz), message: `已保存新版本 v${result.version}` });
}));

// ---------------------------------------------------------------------------
// 一键修正多项字段（同一或不同单证）
// ---------------------------------------------------------------------------
router.post('/finance/businesses/:id/apply-fixes', requireAuth, requireRole('finance'), requireFinanceReady, asyncH(async (req, res) => {
  const business = loadBusinessForUser(req, req.params.id, { write: true });
  if (business.status === 'voided') throw httpError(409, 'VOIDED', '业务已作废，不可修改');
  const changesByDoc = req.body?.changesByDoc;
  if (!changesByDoc || typeof changesByDoc !== 'object') throw httpError(422, 'NO_FIXES', '没有可应用的修正项');
  const allChanged = [];
  let lastBiz = business;
  for (const [docTypeRaw, changes] of Object.entries(changesByDoc)) {
    const docType = resolveDocType(docTypeRaw);
    if (!DOC_TYPES.includes(docType)) continue;
    const doc = get('SELECT * FROM documents WHERE business_id = ? AND doc_type = ?', [business.id, docType]);
    if (!doc) continue;
    const clean = {};
    for (const [k, v] of Object.entries(changes || {})) {
      if (!/^[a-zA-Z0-9_]+$/.test(k) || (v !== null && typeof v === 'object')) continue;
      clean[k] = v === null || v === undefined ? '' : String(v).slice(0, 2000);
    }
    if (!Object.keys(clean).length) continue;
    const result = await applyDocumentChanges({ documentId: doc.id, changes: clean, actor: req.user, comment: String(req.body?.comment || '财务一键修正'), changeType: 'finance_edit' });
    if (result.noChange) continue;
    allChanged.push({ doc_type: docType, document_id: doc.id, version: result.version, changedFields: result.changedFields });
    const freshBiz = get('SELECT * FROM businesses WHERE id = ?', [business.id]);
    lastBiz = freshBiz;
    audit(req, {
      action: 'finance_edit', ownerId: business.owner_id, businessId: business.id, targetType: 'document', targetId: doc.id,
      detail: { doc_type: docType, doc_label: DOC_LABELS[docType], version: result.version, quick_fix: true, fields: result.changedFields, comment: '一键修正' },
      before: Object.fromEntries(result.changedFields.map((c) => [c.token, c.before])),
      after: Object.fromEntries(result.changedFields.map((c) => [c.token, c.after])),
    });
  }
  const freshBiz = get('SELECT * FROM businesses WHERE id = ?', [business.id]);
  if (allChanged.length) {
    const f = parseJson(freshBiz.fields, {});
    const uidOwner = ownerUserId(freshBiz.owner_id);
    notify({ userIds: [uidOwner], businessId: freshBiz.id, type: 'finance_edited', title: '财务修改了您的单证', message: `财务一键修正了 ${f.contract_no} 的 ${allChanged.length} 份单证字段，请查看版本差异。`, eventType: 'finance_edited' });
    publishToRoles(['finance'], { type: 'finance_edited', title: '单证已修正', message: `${f.contract_no} 一键修正完成`, businessId: freshBiz.id, at: nowIso() });
  }
  res.json({ ok: true, changed: allChanged, validation: validateBusiness(business.id), business: businessSummary(freshBiz), message: allChanged.length ? `已修正 ${allChanged.length} 份单证并生成新版本` : '没有字段需要变更' });
}));

// ---------------------------------------------------------------------------
// 切换财务抬头模板 / 最终收款账号
// ---------------------------------------------------------------------------
router.post('/finance/businesses/:id/apply-template', requireAuth, requireRole('finance'), requireFinanceReady, asyncH(async (req, res) => {
  const business = loadBusinessForUser(req, req.params.id, { write: true });
  const templateCode = String(req.body?.templateCode || '').trim();
  const tpl = getTemplateByCode(templateCode);
  if (!tpl) throw httpError(422, 'TEMPLATE_INVALID', '所选财务抬头模板不存在');
  const beforeName = getTemplateById(business.finance_template_id)?.name || '';
  const result = await applyTemplateToBusiness({ businessId: business.id, templateCode, actor: req.user, comment: String(req.body?.comment || '') });
  if (result.noChange) return res.json({ ok: true, noChange: true, validation: validateBusiness(business.id), message: '已是该抬头模板' });
  audit(req, { action: 'template_switch', ownerId: business.owner_id, businessId: business.id, targetType: 'business', targetId: business.id, detail: { from: beforeName, to: tpl.name, template_code: tpl.code, doc_versions: result.docs.map((d) => ({ doc_type: d.doc_type, version: d.version })) }, before: { template: beforeName }, after: { template: tpl.name } });
  const f = parseJson(business.fields, {});
  notify({ userIds: [ownerUserId(business.owner_id)], businessId: business.id, type: 'finance_edited', title: '财务切换了结汇抬头模板', message: `财务将 ${f.contract_no} 的财务抬头切换为「${tpl.name}」，六份单证已重新生成新版本。`, eventType: 'finance_edited' });
  publishToRoles(['finance'], { type: 'finance_edited', title: '抬头模板已切换', message: `${f.contract_no} → ${tpl.name}`, businessId: business.id, at: nowIso() });
  res.json({ ok: true, docs: result.docs, validation: validateBusiness(business.id), business: businessSummary(get('SELECT * FROM businesses WHERE id = ?', [business.id])), message: `已切换为「${tpl.name}」并生成六份单证新版本` });
}));

router.post('/finance/businesses/:id/final-account', requireAuth, requireRole('finance'), requireFinanceReady, asyncH(async (req, res) => {
  const business = loadBusinessForUser(req, req.params.id, { write: true });
  const account = String(req.body?.account ?? '').trim();
  const result = await applyFinalAccount({ businessId: business.id, account, actor: req.user, comment: String(req.body?.comment || '') });
  const f = parseJson(business.fields, {});
  audit(req, { action: 'final_account_select', ownerId: business.owner_id, businessId: business.id, targetType: 'business', targetId: business.id, detail: { contract_no: f.contract_no, account: account || '(unconfirmed)', changed_docs: result.changedDocs.map((d) => ({ doc_type: d.doc_type, version: d.version })) }, before: { final_receipt_account: f.final_receipt_account || '' }, after: { final_receipt_account: account } });
  if (result.changedDocs.length) {
    notify({ userIds: [ownerUserId(business.owner_id)], businessId: business.id, type: 'finance_edited', title: '财务确认了最终收款账号', message: `财务确认 ${f.contract_no} 的最终收款账号为 ${account || '未选择'}，相关单证已生成新版本。`, eventType: 'finance_edited' });
    publishToRoles(['finance'], { type: 'finance_edited', title: '最终收款账号已确认', message: `${f.contract_no} → ${account || '未选择'}`, businessId: business.id, at: nowIso() });
  }
  res.json({ ok: true, changedDocs: result.changedDocs, validation: validateBusiness(business.id), business: businessSummary(get('SELECT * FROM businesses WHERE id = ?', [business.id])), message: account ? `最终收款账号已确认为 ${account}` : '已清除最终收款账号' });
}));

// ---------------------------------------------------------------------------
// 审核核对勾选（每份单证）
// ---------------------------------------------------------------------------
router.patch('/finance/businesses/:id/checklist', requireAuth, requireRole('finance'), requireFinanceReady, asyncH(async (req, res) => {
  const business = loadBusinessForUser(req, req.params.id, { write: true });
  if (business.status === 'voided') throw httpError(409, 'VOIDED', '业务已作废');
  const docType = resolveDocType(String(req.body?.docType || ''));
  if (!DOC_TYPES.includes(docType)) throw httpError(422, 'BAD_DOC_TYPE', '未知单证类型');
  const checked = Boolean(req.body?.checked);
  const checklist = parseJson(business.review_checklist, {});
  checklist[docType] = checked;
  run('UPDATE businesses SET review_checklist = ?, updated_at = ? WHERE id = ?', [JSON.stringify(checklist), nowIso(), business.id]);
  audit(req, { action: 'review_check', ownerId: business.owner_id, businessId: business.id, targetType: 'document', targetId: docType, detail: { doc_type: docType, label: DOC_LABELS[docType], checked } });
  res.json({ ok: true, checklist });
}));

// ---------------------------------------------------------------------------
// 审核通过并导出 ZIP
// ---------------------------------------------------------------------------
router.post('/finance/businesses/:id/approve-export', requireAuth, requireRole('finance'), requireFinanceReady, asyncH(async (req, res) => {
  const business = loadBusinessForUser(req, req.params.id, { write: true });
  if (business.status === 'voided') throw httpError(409, 'VOIDED', '业务已作废，不可审核');
  if (business.status === 'draft') throw httpError(409, 'NOT_SUBMITTED', '业务员尚未提交，不能审核');
  if (business.status === 'approved') throw httpError(409, 'ALREADY_APPROVED', '业务已审核通过，可直接重新导出');
  const checks = req.body?.checks || {};
  const missing = DOC_TYPES.filter((dt) => !checks[dt]);
  if (missing.length) throw httpError(422, 'CHECKLIST_INCOMPLETE', `请先逐份勾选“已核对”：${missing.map((dt) => DOC_LABELS[dt]).join('、')}`, { missing });
  const validation = validateBusiness(business.id);
  if (validation.blockers > 0) {
    return res.status(409).json({ error: { code: 'CONSISTENCY_BLOCKED', message: `仍有 ${validation.blockers} 项红色阻断项未解决，不能审核导出`, validation }, validation });
  }
  const f = parseJson(business.fields, {});
  const now = nowIso();
  const fullChecklist = Object.fromEntries(DOC_TYPES.map((d) => [d, true]));
  // 先生成六份 PDF + ZIP（allowPending 跳过状态检查，ZIP 内文件名/版本号按当前版本）
  const built = await buildFullZipForBusiness(req, business, { allowPending: true });
  run("UPDATE businesses SET status = 'approved', reviewed_at = ?, reviewer_id = ?, review_checklist = ?, updated_at = ? WHERE id = ?", [now, req.user.id, JSON.stringify(fullChecklist), now, business.id]);
  audit(req, { action: 'finance_approve', ownerId: business.owner_id, businessId: business.id, targetType: 'business', targetId: business.id, detail: { contract_no: f.contract_no, template: getTemplateById(business.finance_template_id)?.name, checked_docs: DOC_TYPES, version_map: built.versionMap, validation: { blockers: 0, warnings: validation.warnings } }, before: { status: 'pending_review' }, after: { status: 'approved' } });
  const exp = built.export;
  notify({
    userIds: [ownerUserId(business.owner_id)], businessId: business.id, type: 'business_approved', eventType: 'business_approved',
    title: '审核通过，可下载结汇单证', message: `您的业务 ${f.contract_no} 已通过财务审核并导出，文件「${exp.file_name}」已可下载。`,
  });
  publishToRoles(['finance'], { type: 'business_approved', title: '业务已审核导出', message: `${req.user.name} 审核通过 ${f.contract_no}`, businessId: business.id, at: now });
  res.json({ ok: true, export: { ...exp, version_map: built.versionMap, download_url: `/api/exports/${exp.id}/file` }, files: built.filesMeta, validation, business: businessSummary(get('SELECT * FROM businesses WHERE id = ?', [business.id])), message: '审核通过，六份单证 PDF 已打包为 ZIP' });
}));

// 已审核业务重新导出（审计记录新的 ZIP 哈希）
router.post('/finance/businesses/:id/export', requireAuth, requireRole('finance'), requireFinanceReady, asyncH(async (req, res) => {
  const business = loadBusinessForUser(req, req.params.id, { write: true });
  if (business.status !== 'approved') throw httpError(409, 'NOT_APPROVED', '业务当前不是“审核通过”状态，需先审核通过并导出');
  const validation = validateBusiness(business.id);
  if (validation.blockers > 0) return res.status(409).json({ error: { code: 'CONSISTENCY_BLOCKED', message: '存在未解决的阻断项，不能导出', validation }, validation });
  const built = await buildFullZipForBusiness(req, business);
  res.json({ ok: true, export: { ...built.export, version_map: built.versionMap, download_url: `/api/exports/${built.export.id}/file` }, files: built.filesMeta, message: '已重新导出整套结汇单证 ZIP' });
}));

// 批量导出（财务）：只导出已审核通过的业务，其余列入 skipped
router.post('/finance/export-batch', requireAuth, requireRole('finance'), requireFinanceReady, asyncH(async (req, res) => {
  const ids = Array.isArray(req.body?.businessIds) ? req.body.businessIds : [];
  try {
    const r = await buildBatchZip(req, ids);
    res.json({
      ok: true, file_name: r.zipName, sha256: r.sha256, size_bytes: r.size_bytes, business_count: r.business_count,
      skipped: r.skipped, businesses: r.businesses, download_url: `/api/finance/batch/${encodeURIComponent(r.zipName)}/download`,
    });
  } catch (e) {
    if (e.skipped) return res.status(409).json({ error: { code: e.code || 'NOTHING_TO_EXPORT', message: e.message, skipped: e.skipped } });
    throw e;
  }
}));

router.get('/finance/batch/:file/download', requireAuth, requireRole('finance'), requireFinanceReady, (req, res) => {
  const name = path.basename(String(req.params.file || ''));
  if (!/^结汇单证_批量_[\w-]+\.zip$/.test(name)) return sendErr(res, 400, 'BAD_FILE', '非法文件名');
  const abs = path.join(EXPORT_DIR, 'batch', name);
  if (!fs.existsSync(abs)) return sendErr(res, 404, 'NOT_FOUND', '批量导出文件不存在或已过期');
  audit(req, { action: 'finance_download_batch', targetType: 'export', targetId: name, detail: { file_name: name, sha256: crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex') } });
  res.download(abs, name);
});

// ---------------------------------------------------------------------------
// 作废（不可删除原始业务，仅标记作废并保留审计）
// ---------------------------------------------------------------------------
router.post('/finance/businesses/:id/void', requireAuth, asyncH(async (req, res) => {
  if (!['finance', 'admin'].includes(req.user.role)) return sendErr(res, 403, 'FORBIDDEN', '仅财务或管理员可作废业务');
  if (req.user.role === 'finance' && financePasswordPending(req)) return sendErr(res, 403, 'PASSWORD_CHANGE_REQUIRED', '请先修改财务初始密码');
  const business = loadBusinessForUser(req, req.params.id, { write: true });
  if (business.status === 'voided') throw httpError(409, 'ALREADY_VOIDED', '业务已作废');
  const reason = String(req.body?.reason || '').trim();
  if (reason.length < 2) throw httpError(422, 'REASON_REQUIRED', '请填写作废原因（至少 2 个字符）');
  const f = parseJson(business.fields, {});
  const now = nowIso();
  run("UPDATE businesses SET status = 'voided', void_reason = ?, voided_at = ?, voided_by = ?, review_checklist = '{}', updated_at = ? WHERE id = ?", [reason.slice(0, 500), now, req.user.id, now, business.id]);
  const ownerUid = ownerUserId(business.owner_id);
  if (req.user.role === 'finance') {
    audit(req, { action: 'business_void', ownerId: business.owner_id, businessId: business.id, targetType: 'business', targetId: business.id, detail: { contract_no: f.contract_no, reason, previous_status: business.status, original_business_preserved: true }, before: { status: business.status }, after: { status: 'voided', void_reason: reason } });
  } else {
    audit(req, { action: 'business_void', ownerId: business.owner_id, businessId: business.id, actor: req.user, targetType: 'business', targetId: business.id, detail: { contract_no: f.contract_no, reason, previous_status: business.status, by_admin: true }, before: { status: business.status }, after: { status: 'voided', void_reason: reason } });
  }
  notify({ userIds: [ownerUid], businessId: business.id, type: 'business_voided', eventType: 'business_voided', title: '业务被标记作废', message: `业务 ${f.contract_no} 已被标记作废，原因：${reason}。原始记录与审计日志均已保留。` });
  publishToRoles(['finance'], { type: 'business_voided', title: '业务已作废', message: `${f.contract_no}：${reason}`, businessId: business.id, at: now });
  res.json({ ok: true, business: businessDetail(get('SELECT * FROM businesses WHERE id = ?', [business.id])), message: '已标记作废，原始记录与审计日志保留' });
}));

// ---------------------------------------------------------------------------
// 导出文件下载（财务/管理员需修改过初始密码；业务员仅可下载已审核通过的）
// ---------------------------------------------------------------------------
router.get('/documents/:id/export.pdf', requireAuth, asyncH(async (req, res) => {
  const doc = get('SELECT * FROM documents WHERE id = ?', [req.params.id]);
  if (!doc) throw httpError(404, 'NOT_FOUND', '单证不存在');
  const business = loadBusinessForUser(req, doc.business_id);
  if (req.user.role === 'finance') {
    if (financePasswordPending(req)) throw httpError(403, 'PASSWORD_CHANGE_REQUIRED', '请先修改财务初始密码后再导出');
  } else if (req.user.role === 'sales') {
    if (business.status !== 'approved') throw httpError(403, 'NOT_APPROVED', '财务审核通过后才能下载导出文件');
  }
  if (business.status !== 'approved') throw httpError(409, 'NOT_APPROVED', '单证尚未审核通过，不能导出 PDF（业务员可预览草稿/审核中版本）');
  const rendered = await ensureDocumentRendered(doc.id);
  const template = getTemplateById(business.finance_template_id);
  const name = `${docFileBaseName(business, template, doc.doc_type, rendered.document.current_version)}.pdf`;
  audit(req, { action: req.user.role === 'sales' ? 'sales_download_document' : 'finance_download_document', ownerId: business.owner_id, businessId: business.id, targetType: 'document', targetId: doc.id, detail: { doc_type: doc.doc_type, version: rendered.document.current_version, file_name: name, sha256: crypto.createHash('sha256').update(fs.readFileSync(rendered.pdfPath)).digest('hex') } });
  res.download(rendered.pdfPath, name);
}));

router.get('/businesses/:id/export.zip', requireAuth, asyncH(async (req, res) => {
  const business = loadBusinessForUser(req, req.params.id);
  if (req.user.role === 'finance' && financePasswordPending(req)) throw httpError(403, 'PASSWORD_CHANGE_REQUIRED', '请先修改财务初始密码后再导出');
  if (business.status !== 'approved') throw httpError(403, 'NOT_APPROVED', '财务审核通过后才能下载导出文件');
  const exp = latestExport(business.id);
  if (!exp) throw httpError(404, 'NOT_FOUND', '尚未生成整套导出文件，请在财务审核台审核通过并导出');
  const abs = absPath(exp.file_path);
  if (!fs.existsSync(abs)) throw httpError(404, 'NOT_FOUND', '导出文件已不在存储中，请联系财务重新导出');
  audit(req, { action: req.user.role === 'sales' ? 'sales_download_zip' : 'finance_download_zip', ownerId: business.owner_id, businessId: business.id, targetType: 'export', targetId: exp.id, detail: { file_name: exp.file_name, sha256: exp.sha256, size_bytes: exp.size_bytes } });
  res.download(abs, exp.file_name);
}));

router.get('/exports/:id/file', requireAuth, asyncH(async (req, res) => {
  const exp = get('SELECT * FROM exports WHERE id = ?', [req.params.id]);
  if (!exp) throw httpError(404, 'NOT_FOUND', '导出记录不存在');
  const business = loadBusinessForUser(req, exp.business_id);
  if (req.user.role === 'finance' && financePasswordPending(req)) throw httpError(403, 'PASSWORD_CHANGE_REQUIRED', '请先修改财务初始密码后再导出');
  if (req.user.role === 'sales' && business.status !== 'approved') throw httpError(403, 'NOT_APPROVED', '财务审核通过后才能下载导出文件');
  const abs = absPath(exp.file_path);
  if (!fs.existsSync(abs)) throw httpError(404, 'NOT_FOUND', '导出文件已不在存储中');
  audit(req, { action: 'download_export', ownerId: business.owner_id, businessId: business.id, targetType: 'export', targetId: exp.id, detail: { file_name: exp.file_name, sha256: exp.sha256 } });
  res.download(abs, exp.file_name);
}));

// ---------------------------------------------------------------------------
// 财务设置 / 修改密码
// ---------------------------------------------------------------------------
router.get('/finance/settings', requireAuth, requireRole('finance', 'admin'), (req, res) => {
  const settings = get('SELECT * FROM finance_settings WHERE id = 1');
  const financeUser = get("SELECT * FROM users WHERE role = 'finance' AND finance_username = ?", [FINANCE_USERNAME]);
  res.json({
    settings: {
      username: settings?.username || FINANCE_USERNAME,
      forceChangeInitial: Boolean(settings?.force_change_initial),
      forceChange: Boolean(settings?.force_change),
      mustChangePassword: Boolean(financeUser?.must_change_password),
      passwordChangedAt: financeUser?.updated_at || null,
      updatedAt: settings?.updated_at || null,
    },
  });
});

router.patch('/finance/settings', requireAuth, requireRole('finance', 'admin'), (req, res) => {
  const prev = get('SELECT * FROM finance_settings WHERE id = 1');
  if (!prev) return sendErr(res, 500, 'NOT_CONFIGURED', '财务设置尚未初始化');
  const nextForce = req.body?.forceChangeInitial === undefined ? Boolean(prev.force_change_initial) : Boolean(req.body.forceChangeInitial);
  const now = nowIso();
  run('UPDATE finance_settings SET force_change_initial = ?, force_change = ?, updated_at = ? WHERE id = 1', [nextForce ? 1 : 0, nextForce ? 1 : 0, now]);
  run("UPDATE users SET must_change_password = ?, updated_at = ? WHERE role = 'finance'", [nextForce ? 1 : 0, now]);
  audit(req, { action: 'finance_settings_update', detail: { force_change_initial: nextForce, before: Boolean(prev.force_change_initial) }, before: { force_change_initial: Boolean(prev.force_change_initial) }, after: { force_change_initial: nextForce } });
  res.json({ settings: { username: prev.username, forceChangeInitial: nextForce, forceChange: nextForce, updatedAt: now }, message: nextForce ? '已开启首次强制修改初始密码' : '已关闭强制修改初始密码（演示模式）' });
});

router.post('/finance/password', requireAuth, requireRole('finance'), (req, res) => {
  const oldPassword = String(req.body?.oldPassword || '');
  const newPassword = String(req.body?.newPassword || '');
  const user = get('SELECT * FROM users WHERE id = ?', [req.user.id]);
  if (!verifyPassword(oldPassword, user.password_hash)) {
    audit(req, { action: 'finance_password_change_failed', targetType: 'user', targetId: user.id, detail: { reason: 'old_password_mismatch' } });
    return sendErr(res, 400, 'OLD_PASSWORD_WRONG', '旧密码不正确');
  }
  if (!passwordStrong(newPassword)) return sendErr(res, 422, 'WEAK_PASSWORD', '新密码至少 10 位，且必须包含大写字母、小写字母、数字和特殊符号');
  if (oldPassword === newPassword) return sendErr(res, 422, 'SAME_PASSWORD', '新密码不能与旧密码相同');
  const now = nowIso();
  const wasForced = Boolean(user.must_change_password);
  run('UPDATE users SET password_hash = ?, must_change_password = 0, failed_login_count = 0, locked_until = NULL, updated_at = ? WHERE id = ?', [hashPassword(newPassword), now, user.id]);
  run('UPDATE finance_settings SET force_change = 0, updated_at = ? WHERE id = 1', [now]);
  run('DELETE FROM sessions WHERE user_id = ? AND id <> ?', [user.id, req.session.id]);
  audit(req, { action: 'finance_password_change', targetType: 'user', targetId: user.id, detail: { was_forced_initial_change: wasForced, sessions_revoked_except_current: true, password_updated_at: now } });
  const fresh = get('SELECT * FROM users WHERE id = ?', [user.id]);
  res.json({ ok: true, message: '财务密码已更新，旧密码立即失效，其他终端会话已注销', user: { id: fresh.id, name: fresh.name, role: fresh.role, mustChangePassword: false } });
});

// ---------------------------------------------------------------------------
// 全量审计日志查询（财务/管理员）
// ---------------------------------------------------------------------------
router.get('/audit', requireAuth, requireRole('finance', 'admin'), (req, res) => {
  const { action, q, businessId, actor, from, to } = req.query;
  const where = ['1=1']; const params = [];
  if (action) { where.push('action = ?'); params.push(String(action)); }
  if (businessId) { where.push('business_id = ?'); params.push(String(businessId)); }
  if (actor) { where.push('(actor_name LIKE ? OR actor_role LIKE ?)'); params.push(`%${actor}%`, `%${actor}%`); }
  if (from) { where.push('created_at >= ?'); params.push(`${String(from)}T00:00:00.000Z`); }
  if (to) { where.push('created_at <= ?'); params.push(`${String(to)}T23:59:59.999Z`); }
  if (q) {
    const like = `%${String(q)}%`;
    where.push('(action LIKE ? OR actor_name LIKE ? OR detail LIKE ? OR IP LIKE ?)');
    params.push(like, like, like, like);
  }
  const limit = Math.min(1000, Math.max(1, Number(req.query.limit) || 300));
  const logs = all(`SELECT * FROM audit_logs WHERE ${where.join(' AND ')} ORDER BY created_at DESC LIMIT ${limit}`, params);
  const actions = all('SELECT DISTINCT action FROM audit_logs ORDER BY action').map((r) => r.action);
  res.json({
    logs: logs.map((l) => ({ ...l, detail: parseJson(l.detail, {}), before_json: parseJson(l.before_json, null), after_json: parseJson(l.after_json, null) })),
    actions, total: logs.length,
  });
});

export default router;
