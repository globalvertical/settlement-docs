import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import {
  UPLOAD_DIR, SLIP_DIR, ATTACHMENT_DIR, TEMPLATE_UPLOAD_DIR, DOC_TYPES, DOC_LABELS,
} from '../config.js';
import { get, all, run, tx, parseJson, nowIso } from '../db.js';
import {
  requireAuth, requireRole, loadBusinessForUser, canAccessBusiness, audit, financePasswordPending,
} from '../auth.js';
import {
  getBusinessBundle, getActiveBinding, getTemplateByCode, ensureDocumentRendered, refreshDraftDocuments, finalizeSubmissionDocuments,
  initDocumentsForBusiness, documentSummaries, resolveDocType, contextForDoc, getTemplateById, uid, absPath, relPath,
} from '../template-engine.js';
import { editableFieldsForDoc, labelFor, FIELD_LABELS } from '../context.js';
import { validateBusiness } from '../validators.js';
import { notify } from '../realtime.js';
import { syncBusinessAfterEdit } from '../business-sync.js';
import {
  asyncH, businessSummary, businessDetail, cleanFields, cleanItems, replaceItems, upsertPaymentFromFields,
  businessOwner, latestExport, httpError, sendErr, docFileBaseName,
} from './helpers.js';

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 12 * 1024 * 1024, files: 1 } });
const uidSafe = (prefix) => uid(prefix);
const safeFileName = (name) => {
  const base = path.basename(String(name || 'file')).replace(/[^\w.\-\u4e00-\u9fa5]+/g, '_');
  return base.slice(-120) || 'file';
};

router.use(requireAuth);

// ---------------------------------------------------------------------------
// 全局搜索（受 RLS 过滤）
// ---------------------------------------------------------------------------
router.get('/search', (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q) return res.json({ results: [] });
  const like = `%${q}%`;
  let rows;
  if (req.user.role === 'sales') {
    rows = all(`SELECT * FROM businesses WHERE owner_id = ? AND deleted_at IS NULL AND (fields LIKE ? OR business_no LIKE ?) ORDER BY updated_at DESC LIMIT 20`, [req.user.owner_id, like, like]);
  } else {
    rows = all(`SELECT * FROM businesses WHERE deleted_at IS NULL AND (fields LIKE ? OR business_no LIKE ?) ORDER BY updated_at DESC LIMIT 20`, [like, like]);
  }
  const results = rows.map((b) => {
    const s = businessSummary(b, { withValidation: false });
    return { id: s.id, contract_no: s.contract_no, buyer_name: s.buyer_name, status: s.status, template_name: s.template_name, owner_name: s.owner_name, amount: s.amount, currency: s.currency };
  });
  res.json({ results });
});

// ---------------------------------------------------------------------------
// 业务列表（业务员仅自己 owner_id）
// ---------------------------------------------------------------------------
router.get('/businesses', (req, res) => {
  const { status, q, sort, owner, template } = req.query;
  const where = ['deleted_at IS NULL'];
  const params = [];
  if (req.user.role === 'sales') { where.push('owner_id = ?'); params.push(req.user.owner_id); }
  else if (owner) { where.push('owner_id = ?'); params.push(String(owner)); }
  if (status && status !== 'all') { where.push('status = ?'); params.push(String(status)); }
  if (template) { where.push("json_extract(fields, '$.finance_template') = ?"); params.push(String(template)); }
  if (q) {
    const like = `%${String(q).trim()}%`;
    if (req.user.role !== 'sales') {
      where.push("(fields LIKE ? OR business_no LIKE ? OR owner_id IN (SELECT owner_id FROM users WHERE name LIKE ? OR phone LIKE ? OR email LIKE ?))");
      params.push(like, like, like, like, like);
    } else {
      where.push('(fields LIKE ? OR business_no LIKE ?)'); params.push(like, like);
    }
  }
  let order = 'COALESCE(submitted_at, updated_at) DESC';
  if (sort === 'date_asc') order = 'COALESCE(submitted_at, updated_at) ASC';
  else if (sort === 'amount_desc') order = "CAST(json_extract(fields, '$.business_amount') AS REAL) DESC";
  else if (sort === 'amount_asc') order = "CAST(json_extract(fields, '$.business_amount') AS REAL) ASC";
  else if (sort === 'updated_desc') order = 'updated_at DESC';
  const rows = all(`SELECT * FROM businesses WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT 500`, params);
  const items = rows.map((b) => businessSummary(b, { withValidation: req.query.withIssues !== '0' }));
  res.json({ businesses: items, total: items.length });
});

// ---------------------------------------------------------------------------
// 新建草稿业务（业务员自助）
// ---------------------------------------------------------------------------
router.post('/businesses', requireRole('sales'), asyncH(async (req, res) => {
  const templateCode = String(req.body?.finance_template || req.body?.fields?.finance_template || '').trim();
  if (!templateCode) return sendErr(res, 422, 'TEMPLATE_REQUIRED', '请先选择“财务抬头与结汇模板”（必填）');
  const template = getTemplateByCode(templateCode);
  if (!template) return sendErr(res, 422, 'TEMPLATE_INVALID', '所选财务抬头模板不存在');
  const f = cleanFields(req.body?.fields || req.body || {}, template, req.user);
  if (!f.contract_no) return sendErr(res, 422, 'CONTRACT_NO_REQUIRED', '请填写合同号');
  const items = cleanItems(req.body?.items);
  if (!f.goods_description && items[0]?.description) f.goods_description = items[0].description;
  if (!f.package_qty && items[0]?.package_qty) f.package_qty = items[0].package_qty;
  if (!f.gross_weight && items[0]?.gross_weight) f.gross_weight = items[0].gross_weight;
  if (!f.net_weight && items[0]?.net_weight) f.net_weight = items[0].net_weight;
  if (!f.volume && items[0]?.volume) f.volume = items[0].volume;
  if (!f.marks && items[0]?.marks) f.marks = items[0].marks;
  for (const it of items) {
    if (!it.description) it.description = f.goods_description;
    if (!it.package_qty) it.package_qty = f.package_qty;
    if (!it.gross_weight) it.gross_weight = f.gross_weight;
    if (!it.net_weight) it.net_weight = f.net_weight;
    if (!it.volume) it.volume = f.volume;
    if (!it.marks) it.marks = f.marks;
  }
  const id = uid('biz');
  const now = nowIso();
  const year = new Date().getFullYear();
  let businessNo = `SJ-${year}-${String(get('SELECT COUNT(*) AS n FROM businesses').n + 1).padStart(4, '0')}`;
  if (get('SELECT id FROM businesses WHERE business_no = ?', [businessNo])) businessNo = `${businessNo}-${Math.random().toString(16).slice(2, 5).toUpperCase()}`;
  tx(() => {
    run(`INSERT INTO businesses (id, business_no, owner_id, status, finance_template_id, fields, doc_overrides, review_checklist, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?)`, [id, businessNo, req.user.owner_id, 'draft', template.id, JSON.stringify(f), '{}', '{}', now, now]);
    replaceItems(id, items, now);
    upsertPaymentFromFields(id, req.user.owner_id, f, req.user);
  });
  initDocumentsForBusiness(id, req.user);
  audit(req, { action: 'business_create', ownerId: req.user.owner_id, businessId: id, targetType: 'business', targetId: id, detail: { business_no: businessNo, contract_no: f.contract_no, template: template.code }, after: { status: 'draft' } });
  const row = get('SELECT * FROM businesses WHERE id = ?', [id]);
  res.status(201).json({ business: businessDetail(row), message: '草稿业务已创建' });
}));

// ---------------------------------------------------------------------------
// 业务详情
// ---------------------------------------------------------------------------
router.get('/businesses/:id', asyncH(async (req, res) => {
  const business = loadBusinessForUser(req, req.params.id);
  res.json({ business: businessDetail(business) });
}));

// 业务员编辑自己的草稿
router.put('/businesses/:id', requireRole('sales'), asyncH(async (req, res) => {
  const business = loadBusinessForUser(req, req.params.id, { write: true });
  if (business.owner_id !== req.user.owner_id) throw httpError(403, 'RLS_DENIED', '无权修改该业务');
  if (!['draft', 'returned'].includes(business.status)) throw httpError(409, 'NOT_DRAFT', business.status === 'pending_review' ? '业务已提交待财务审核，请先撤回审核后再修改' : '仅草稿或财务已打回的业务可以修改');
  const isReturnedEdit = business.status === 'returned';
  const oldFields = parseJson(business.fields, {});
  const templateCode = String(req.body?.finance_template || req.body?.fields?.finance_template || oldFields.finance_template || '').trim();
  const template = getTemplateByCode(templateCode);
  if (!template) throw httpError(422, 'TEMPLATE_INVALID', '请选择有效的财务抬头模板');
  if (isReturnedEdit && business.finance_template_id !== template.id) throw httpError(409, 'TEMPLATE_LOCKED', '财务打回的业务请在原财务抬头模板下修改；如需更换抬头模板，请联系财务');
  const f = cleanFields(req.body?.fields || req.body || {}, template, req.user);
  const items = cleanItems(req.body?.items);
  if (!f.contract_no) throw httpError(422, 'CONTRACT_NO_REQUIRED', '请填写合同号');
  // 如果列表货物行未带明细，使用主表字段回填第一行
  if (!f.goods_description && items[0]?.description) f.goods_description = items[0].description;
  if (!f.package_qty && items[0]?.package_qty) f.package_qty = items[0].package_qty;
  if (!f.gross_weight && items[0]?.gross_weight) f.gross_weight = items[0].gross_weight;
  if (!f.net_weight && items[0]?.net_weight) f.net_weight = items[0].net_weight;
  if (!f.volume && items[0]?.volume) f.volume = items[0].volume;
  if (!f.marks && items[0]?.marks) f.marks = items[0].marks;
  for (const it of items) {
    if (!it.description) it.description = f.goods_description;
    if (!it.package_qty) it.package_qty = f.package_qty;
    if (!it.gross_weight) it.gross_weight = f.gross_weight;
    if (!it.net_weight) it.net_weight = f.net_weight;
    if (!it.volume) it.volume = f.volume;
    if (!it.marks) it.marks = f.marks;
  }
  const now = nowIso();
  const oldTemplateId = business.finance_template_id;
  if (isReturnedEdit) {
    // 财务打回后的修改：保留历史版本，按新资料为变化的单证生成新版本（不回退到 v1）
    syncBusinessAfterEdit({
      businessId: business.id, newFields: f, newItems: items, actor: req.user,
      comment: '财务打回后业务员修改', changeType: 'sales_correction', resetApproved: false,
    });
    upsertPaymentFromFields(business.id, business.owner_id, f, req.user);
    run('UPDATE users SET updated_at = ? WHERE id = ?', [now, req.user.id]);
  } else {
    tx(() => {
      run(`UPDATE businesses SET finance_template_id = ?, fields = ?, updated_at = ? WHERE id = ?`, [template.id, JSON.stringify(f), now, business.id]);
      replaceItems(business.id, items, now);
      upsertPaymentFromFields(business.id, business.owner_id, f, req.user);
      // 已填写字段不再为空时，同步回写业务员默认电话/姓名
      run('UPDATE users SET updated_at = ? WHERE id = ?', [now, req.user.id]);
    });
    if (oldTemplateId !== template.id) {
      run("UPDATE businesses SET doc_overrides = '{}', review_checklist = '{}' WHERE id = ?", [business.id]);
    }
    refreshDraftDocuments(business.id, req.user);
  }
  const changed = {};
  for (const k of Object.keys(f)) {
    if (JSON.stringify(f[k]) !== JSON.stringify(oldFields[k])) changed[k] = { before: oldFields[k], after: f[k] };
  }
  audit(req, { action: 'business_update', ownerId: req.user.owner_id, businessId: business.id, targetType: 'business', targetId: business.id, detail: { changed_fields: Object.keys(changed), returned_correction: isReturnedEdit }, before: changed });
  res.json({ business: businessDetail(get('SELECT * FROM businesses WHERE id = ?', [business.id])), message: isReturnedEdit ? '修改已保存，相关单证已生成新版本，请重新提交财务审核' : '草稿已保存，单证已实时刷新' });
}));

// 业务员删除自己的草稿（财务不可删除业务员原始记录，只能作废）
router.delete('/businesses/:id', requireRole('sales'), asyncH(async (req, res) => {
  const business = loadBusinessForUser(req, req.params.id, { write: true });
  if (business.owner_id !== req.user.owner_id) throw httpError(403, 'RLS_DENIED', '无权删除该业务');
  if (business.status !== 'draft') throw httpError(409, 'NOT_DRAFT', '仅草稿业务可删除；已提交/已审核业务不可删除');
  const f = parseJson(business.fields, {});
  const atts = all('SELECT * FROM attachments WHERE business_id = ?', [business.id]);
  for (const a of atts) { try { fs.rmSync(absPath(a.storage_path), { force: true }); } catch { /* ignore */ } }
  run('DELETE FROM businesses WHERE id = ?', [business.id]);
  audit(req, { action: 'business_delete', ownerId: req.user.owner_id, businessId: business.id, targetType: 'business', targetId: business.id, detail: { contract_no: f.contract_no, business_no: business.business_no, deleted_by_owner: true } });
  res.json({ ok: true, message: '草稿业务已删除' });
}));

// 业务员提交 -> 待财务审核（实时通知财务）
router.post('/businesses/:id/submit', requireRole('sales'), asyncH(async (req, res) => {
  const business = loadBusinessForUser(req, req.params.id, { write: true });
  if (business.owner_id !== req.user.owner_id) throw httpError(403, 'RLS_DENIED', '无权提交该业务');
  if (!['draft', 'returned'].includes(business.status)) throw httpError(409, 'NOT_DRAFT', '仅草稿或财务已打回的业务可以提交');
  const wasReturned = business.status === 'returned';
  const f = parseJson(business.fields, {});
  const template = getTemplateById(business.finance_template_id);
  const required = [
    ['contract_no', '合同号'], ['invoice_no', '发票号'], ['bl_no', '提单号'], ['buyer_name', '买方名称'], ['buyer_address', '买方地址'],
    ['contract_date', '合同日期'], ['invoice_date', '发票日期'], ['bill_issue_date', '提单签发日期'], ['shipment_date', '开船日期'], ['issue_date', '出具日期'],
    ['payment_date', '付款日期'], ['received_amount', '到账金额'], ['business_amount', '业务金额'], ['goods_description', '品名'], ['package_qty', '包装数量'],
    ['pol', '装运港'], ['pod', '目的港'], ['vessel_voyage', '船名航次'], ['responsible_person', '负责人/签字人'], ['sales_id_no', '业务员身份证号'],
  ];
  if (!template) return sendErr(res, 422, 'TEMPLATE_REQUIRED', '请选择“财务抬头与结汇模板”');
  const missing = required.filter(([k]) => f[k] === undefined || f[k] === null || String(f[k]).trim() === '').map(([, label]) => label);
  if (missing.length) {
    return sendErr(res, 422, 'INCOMPLETE', `提交前请补全：${missing.join('、')}`, { missing });
  }
  const now = nowIso();
  if (wasReturned) {
    // 财务打回后重新提交：保留此前全部版本与财务修改，不重置为 v1
    syncBusinessAfterEdit({
      businessId: business.id, actor: req.user, comment: '财务打回后重新提交财务审核', changeType: 'sales_correction', resetApproved: false,
    });
  } else {
    finalizeSubmissionDocuments(business.id, req.user);
  }
  run("UPDATE businesses SET status = 'pending_review', submitted_at = ?, review_checklist = '{}', updated_at = ? WHERE id = ?", [now, now, business.id]);
  audit(req, {
    action: 'business_submit', ownerId: req.user.owner_id, businessId: business.id, targetType: 'business', targetId: business.id,
    detail: { contract_no: f.contract_no, template: template.name, amount: f.business_amount, currency: f.currency, resubmitted_from_returned: wasReturned },
    before: { status: wasReturned ? 'returned' : 'draft' }, after: { status: 'pending_review' },
  });
  notify({
    roles: ['finance'], businessId: business.id, type: 'business_submitted', eventType: 'business_submitted',
    title: wasReturned ? '打回业务已重新提交，待审核' : '新提交的结汇业务待审核',
    message: `${req.user.name} ${wasReturned ? '重新' : ''}提交了 ${f.contract_no}（${f.buyer_name}），请进入财务审核台处理。`,
  });
  res.json({ business: businessDetail(get('SELECT * FROM businesses WHERE id = ?', [business.id])), message: wasReturned ? '已重新提交财务审核' : '已提交财务审核' });
}));

// 业务员撤回（仅待审核状态可撤回）
router.post('/businesses/:id/withdraw', requireRole('sales'), asyncH(async (req, res) => {
  const business = loadBusinessForUser(req, req.params.id, { write: true });
  if (business.owner_id !== req.user.owner_id) throw httpError(403, 'RLS_DENIED', '无权撤回该业务');
  if (business.status !== 'pending_review') throw httpError(409, 'NOT_PENDING', '仅“待财务审核”状态的业务可以撤回');
  const f = parseJson(business.fields, {});
  const now = nowIso();
  run("UPDATE businesses SET status = 'draft', submitted_at = NULL, review_checklist = '{}', updated_at = ? WHERE id = ?", [now, business.id]);
  audit(req, { action: 'business_withdraw', ownerId: req.user.owner_id, businessId: business.id, targetType: 'business', targetId: business.id, detail: { contract_no: f.contract_no }, before: { status: 'pending_review' }, after: { status: 'draft' } });
  notify({ roles: ['finance'], businessId: business.id, type: 'business_withdrawn', title: '业务已撤回审核', message: `${req.user.name} 撤回了 ${f.contract_no}，财务队列已更新。`, eventType: 'business_withdrawn' });
  res.json({ business: businessDetail(get('SELECT * FROM businesses WHERE id = ?', [business.id])), message: '已撤回，业务回到草稿状态，可继续修改' });
}));

// ---------------------------------------------------------------------------
// 附件：上传水单 + 模拟 OCR 识别
// ---------------------------------------------------------------------------
const IMAGE_MIMES = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp'];

async function saveAttachment(req, business, file, kind, meta = {}) {
  if (!IMAGE_MIMES.includes(file.mimetype)) throw httpError(422, 'FILE_TYPE', '仅支持 PNG/JPG/WEBP 水单图片');
  const isSlip = kind === 'payment_slip';
  const baseDir = isSlip ? SLIP_DIR : ATTACHMENT_DIR;
  const fname = `${Date.now()}_${uidSafe('f').slice(2)}_${safeFileName(file.originalname)}`;
  const destAbs = path.join(baseDir, fname);
  fs.writeFileSync(destAbs, file.buffer);
  const storagePath = relPath(destAbs);
  const id = uid('att');
  const now = nowIso();
  run(`INSERT INTO attachments (id, business_id, owner_id, kind, file_name, storage_path, mime_type, size_bytes, meta, uploaded_by, uploaded_by_name, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, [id, business.id, business.owner_id, kind, file.originalname || fname, storagePath, file.mimetype, file.size, JSON.stringify(meta), req.user.id, req.user.name, now]);
  return { id, business_id: business.id, kind, file_name: file.originalname || fname, storage_path: storagePath, mime_type: file.mimetype, size_bytes: file.size, meta, uploaded_by_name: req.user.name, created_at: now, url: `/api/attachments/${id}/file` };
}

router.post('/businesses/:id/attachments/ocr', upload.single('file'), asyncH(async (req, res) => {
  const business = loadBusinessForUser(req, req.params.id, { write: true });
  if (!req.file) throw httpError(422, 'FILE_REQUIRED', '请选择水单图片');
  if (req.user.role === 'sales' && !['draft', 'returned'].includes(business.status)) throw httpError(409, 'NOT_DRAFT', '请先撤回审核，或等待财务打回后再上传/更新水单');
  if (business.status === 'voided') throw httpError(409, 'VOIDED', '业务已作废');
  const f = parseJson(business.fields, {});
  const template = getTemplateById(business.finance_template_id);
  const pay = get('SELECT * FROM payments WHERE business_id = ? ORDER BY created_at LIMIT 1', [business.id]);
  // 模拟 OCR 识别：返回可编辑的到账信息（真实部署可替换为腾讯云/百度/阿里 OCR）
  const ocr = {
    simulated: true,
    amount: pay?.amount ?? f.received_amount ?? f.business_amount ?? '',
    currency: pay?.currency || f.currency || 'USD',
    payment_date: pay?.payment_date || f.payment_date || '',
    payer_name: pay?.payer_name || f.payer_name || f.buyer_name || '',
    reference: pay?.reference || '',
    bank: template?.bank_name || 'BANK OF COMMUNICATIONS HUNAN BRANCH',
    confidence: 0.93,
    note: '模拟 OCR 识别结果，已解析到账金额、付款日期、付款人，可手工校正后保存。',
  };
  const att = await saveAttachment(req, business, req.file, 'payment_slip', { ocr, source: 'simulated_ocr' });
  audit(req, { action: 'ocr_recognize', ownerId: business.owner_id, businessId: business.id, targetType: 'attachment', targetId: att.id, detail: { file_name: att.file_name, simulated: true, ocr_amount: ocr.amount, ocr_payer: ocr.payer_name } });
  audit(req, { action: 'attachment_upload', ownerId: business.owner_id, businessId: business.id, targetType: 'attachment', targetId: att.id, detail: { kind: 'payment_slip', file_name: att.file_name, size_bytes: att.size_bytes } });
  res.status(201).json({ attachment: att, ocr, message: '水单已保存，识别结果已填充，可校正后保存业务' });
}));

router.post('/businesses/:id/attachments', upload.single('file'), asyncH(async (req, res) => {
  const business = loadBusinessForUser(req, req.params.id, { write: true });
  if (!req.file) throw httpError(422, 'FILE_REQUIRED', '请选择文件');
  if (req.user.role === 'sales' && !['draft', 'returned'].includes(business.status)) throw httpError(409, 'NOT_DRAFT', '当前状态不可修改附件');
  if (business.status === 'voided') throw httpError(409, 'VOIDED', '业务已作废');
  const kind = ['payment_slip', 'other'].includes(req.body?.kind) ? req.body.kind : 'other';
  const att = await saveAttachment(req, business, req.file, kind, { source: 'manual_upload' });
  audit(req, { action: 'attachment_upload', ownerId: business.owner_id, businessId: business.id, targetType: 'attachment', targetId: att.id, detail: { kind, file_name: att.file_name, size_bytes: att.size_bytes } });
  res.status(201).json({ attachment: att, message: '附件已上传' });
}));

router.get('/attachments/:id/file', (req, res) => {
  const att = get('SELECT * FROM attachments WHERE id = ?', [req.params.id]);
  if (!att) return sendErr(res, 404, 'NOT_FOUND', '附件不存在');
  const business = get('SELECT * FROM businesses WHERE id = ?', [att.business_id]);
  if (!canAccessBusiness(req.user, business)) {
    audit(req, { action: 'unauthorized_access', businessId: att.business_id, targetType: 'attachment', targetId: att.id, detail: { reason: 'attachment_access_denied' } });
    return sendErr(res, 403, 'RLS_DENIED', '无权访问该附件');
  }
  const abs = absPath(att.storage_path);
  if (!fs.existsSync(abs)) return sendErr(res, 404, 'NOT_FOUND', '附件文件不存在');
  res.setHeader('Content-Type', att.mime_type || 'application/octet-stream');
  res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(att.file_name)}`);
  res.sendFile(abs);
});

router.delete('/attachments/:id', (req, res) => {
  const att = get('SELECT * FROM attachments WHERE id = ?', [req.params.id]);
  if (!att) return sendErr(res, 404, 'NOT_FOUND', '附件不存在');
  let business;
  try { business = loadBusinessForUser(req, att.business_id, { write: true }); } catch (e) { return sendErr(res, e.status || 403, e.code || 'RLS_DENIED', e.message); }
  if (req.user.role === 'sales' && !['draft', 'returned'].includes(business.status)) return sendErr(res, 409, 'NOT_DRAFT', '仅草稿或财务已打回的业务可删除附件');
  try { fs.rmSync(absPath(att.storage_path), { force: true }); } catch { /* ignore */ }
  run('DELETE FROM attachments WHERE id = ?', [att.id]);
  audit(req, { action: 'attachment_delete', ownerId: business.owner_id, businessId: business.id, targetType: 'attachment', targetId: att.id, detail: { file_name: att.file_name } });
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// 单证预览 / 页面图
// ---------------------------------------------------------------------------
router.get('/businesses/:id/documents/:docType/preview', asyncH(async (req, res) => {
  const business = loadBusinessForUser(req, req.params.id);
  const docType = resolveDocType(req.params.docType);
  if (!DOC_TYPES.includes(docType)) throw httpError(400, 'BAD_DOC_TYPE', '未知单证类型');
  const doc = get('SELECT * FROM documents WHERE business_id = ? AND doc_type = ?', [business.id, docType]);
  if (!doc) throw httpError(404, 'NOT_FOUND', '单证不存在');
  const rendered = await ensureDocumentRendered(doc.id);
  const updated = get('SELECT * FROM documents WHERE id = ?', [doc.id]);
  const { file } = getActiveBinding(business.finance_template_id, docType);
  const placeholderMap = parseJson(file?.placeholder_map, []);
  const fields = editableFieldsForDoc(docType, placeholderMap, parseJson(updated.field_values, {}));
  const canEdit = req.user.role === 'finance' || req.user.role === 'admin';
  const financePending = financePasswordPending(req);
  res.json({
    document: {
      id: doc.id, doc_type: docType, label: DOC_LABELS[docType],
      version: updated.current_version, pages: rendered.meta.pages.map((p) => ({ ...p, url: `/api/documents/${doc.id}/pages/${p.image}?v=${updated.current_version}&t=${encodeURIComponent(rendered.meta.filled_at)}` })),
      hotspots: rendered.meta.hotspots,
      fields,
      template_file: file ? { id: file.id, format: file.format, layout_version: file.layout_version, is_inherited: Boolean(file.is_inherited), is_reserved: Boolean(file.is_reserved), source_file_name: file.source_file_name } : null,
      filled_at: rendered.meta.filled_at, cached: rendered.cached,
      can_edit: canEdit && !financePending && business.status !== 'voided' && business.status !== 'returned' && !(req.user.role === 'sales'),
      finance_password_pending: financePending,
      business_status: business.status,
    },
  });
}));

router.get('/documents/:id/pages/:file', (req, res) => {
  const doc = get('SELECT * FROM documents WHERE id = ?', [req.params.id]);
  if (!doc) return sendErr(res, 404, 'NOT_FOUND', '单证不存在');
  const business = get('SELECT * FROM businesses WHERE id = ?', [doc.business_id]);
  if (!canAccessBusiness(req.user, business)) {
    audit(req, { action: 'unauthorized_access', businessId: doc.business_id, targetType: 'document', targetId: doc.id, detail: { reason: 'page_read_denied' } });
    return sendErr(res, 403, 'RLS_DENIED', '无权访问该单证');
  }
  const file = path.basename(String(req.params.file || ''));
  if (!/^page-\d+\.png$/.test(file)) return sendErr(res, 400, 'BAD_FILE', '非法文件名');
  if (!doc.rendered_dir) return sendErr(res, 404, 'NOT_RENDERED', '单证尚未生成预览');
  const abs = path.join(absPath(doc.rendered_dir), 'pages', file);
  if (!fs.existsSync(abs)) return sendErr(res, 404, 'NOT_FOUND', '预览图不存在');
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.sendFile(abs);
});

// ---------------------------------------------------------------------------
// 版本记录 / 版本对比 / 业务审计
// ---------------------------------------------------------------------------
router.get('/businesses/:id/versions', (req, res) => {
  let business;
  try { business = loadBusinessForUser(req, req.params.id); } catch (e) { return sendErr(res, e.status || 403, e.code || 'RLS_DENIED', e.message); }
  const docs = all('SELECT id, doc_type, current_version FROM documents WHERE business_id = ?', [business.id]);
  const order = Object.fromEntries(DOC_TYPES.map((d, i) => [d, i]));
  const versions = all(`SELECT v.id, v.document_id, v.doc_type, v.version_no, v.changed_fields, v.change_type, v.created_by_name, v.created_by_role, v.comment, v.created_at
                        FROM document_versions v WHERE v.business_id = ? ORDER BY v.doc_type, v.version_no DESC`, [business.id]);
  versions.sort((a, b) => (order[a.doc_type] - order[b.doc_type]) || (b.version_no - a.version_no));
  res.json({ versions: versions.map((v) => ({ ...v, changed_fields: parseJson(v.changed_fields, []) })), documents: docs });
});

router.get('/versions/:id', (req, res) => {
  const v = get('SELECT * FROM document_versions WHERE id = ?', [req.params.id]);
  if (!v) return sendErr(res, 404, 'NOT_FOUND', '版本不存在');
  const business = get('SELECT * FROM businesses WHERE id = ?', [v.business_id]);
  if (!canAccessBusiness(req.user, business)) {
    audit(req, { action: 'unauthorized_access', businessId: v.business_id, targetType: 'document_version', targetId: v.id, detail: { reason: 'version_read_denied' } });
    return sendErr(res, 403, 'RLS_DENIED', '无权访问该版本');
  }
  res.json({ version: { ...v, field_values: parseJson(v.field_values, {}), changed_fields: parseJson(v.changed_fields, []), snapshot: parseJson(v.snapshot_json, {}), labels: FIELD_LABELS } });
});

router.get('/businesses/:id/audit', (req, res) => {
  let business;
  try { business = loadBusinessForUser(req, req.params.id); } catch (e) { return sendErr(res, e.status || 403, e.code || 'RLS_DENIED', e.message); }
  const logs = all('SELECT * FROM audit_logs WHERE business_id = ? ORDER BY created_at DESC LIMIT 300', [business.id]);
  res.json({ logs: logs.map((l) => ({ ...l, detail: parseJson(l.detail, {}), before_json: parseJson(l.before_json, null), after_json: parseJson(l.after_json, null) })) });
});

export default router;
