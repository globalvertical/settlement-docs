import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import multer from 'multer';
import {
  TEMPLATE_UPLOAD_DIR, PREVIEW_DIR, PYTHON_BIN, SCRIPT_DIR, DOC_TYPES, DOC_LABELS, ROOT,
} from '../config.js';
import { get, all, run, nowIso, parseJson } from '../db.js';
import {
  requireAuth, requireRole, audit, hashPassword, ownerUserId, serializeUser, financePasswordPending,
} from '../auth.js';
import {
  getTemplateByCode, getTemplateById, getActiveBinding, previewTemplate, relPath, absPath, uid, getBusinessBundle, contextForDoc,
} from '../template-engine.js';
import { notify } from '../realtime.js';
import { asyncH, httpError, sendErr, businessSummary } from './helpers.js';

const router = express.Router();
const execFileAsync = promisify(execFile);
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 30 * 1024 * 1024, files: 1 } });
router.use('/admin', requireAuth, requireRole('admin'));

async function parsePlaceholders(absFile) {
  const { stdout } = await execFileAsync(PYTHON_BIN, [path.join(SCRIPT_DIR, 'parse_placeholders.py'), absFile], {
    cwd: ROOT, timeout: 60000, maxBuffer: 4 * 1024 * 1024, windowsHide: true,
    env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
  });
  const lines = String(stdout || '').trim().split(/\r?\n/).filter(Boolean);
  return JSON.parse(lines[lines.length - 1]);
}

function randomDigits(n) {
  let s = '';
  for (let i = 0; i < n; i += 1) s += crypto.randomInt(0, 10);
  return s;
}
function randomStrongPassword() {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; const lower = 'abcdefghijkmnopqrstuvwxyz'; const digits = '23456789'; const symbols = '!@#$%&*';
  const pick = (set) => set[crypto.randomInt(0, set.length)];
  const core = [pick(upper), pick(upper), pick(lower), pick(lower), pick(lower), pick(digits), pick(digits), pick(symbols), pick(symbols)];
  const rest = [...upper + lower + digits + symbols];
  while (core.length < 16) core.push(rest[crypto.randomInt(0, rest.length)]);
  for (let i = core.length - 1; i > 0; i -= 1) { const j = crypto.randomInt(0, i + 1); [core[i], core[j]] = [core[j], core[i]]; }
  return 'Gv' + core.join('');
}

function adminFile(f) {
  return {
    id: f.id, finance_template_id: f.finance_template_id, doc_type: f.doc_type, source_file_name: f.source_file_name,
    source_file_path: f.source_file_path, file_path: f.file_path, format: f.format, layout_version: f.layout_version,
    placeholder_map: parseJson(f.placeholder_map, []), is_active: Boolean(f.is_active), is_reserved: Boolean(f.is_reserved),
    is_inherited: Boolean(f.is_inherited), sha256: f.sha256, uploaded_by: f.uploaded_by, created_at: f.created_at,
    is_custom: String(f.file_path || '').includes('/custom/') || String(f.file_path || '').includes('\\custom\\'),
  };
}

// ---------------------------------------------------------------------------
// 模板矩阵：四套财务抬头 × 六种单证
// ---------------------------------------------------------------------------
router.get('/admin/templates', (req, res) => {
  const order = { zaoyi_company: 1, zaoyi_personal: 2, global_personal: 3, global_company: 4 };
  const tpls = all('SELECT * FROM templates').sort((a, b) => (order[a.code] || 9) - (order[b.code] || 9));
  const templates = tpls.map((t) => {
    const cells = DOC_TYPES.map((dt) => {
      const { file: active } = getActiveBinding(t.id, dt);
      const files = all('SELECT * FROM template_files WHERE finance_template_id = ? AND doc_type = ? ORDER BY created_at DESC', [t.id, dt]).map(adminFile);
      const versions = all('SELECT * FROM template_versions WHERE finance_template_id = ? AND doc_type = ? ORDER BY created_at DESC LIMIT 20', [t.id, dt]).map((v) => ({ ...v, placeholder_map: parseJson(v.placeholder_map, []), snapshot_meta: parseJson(v.snapshot_meta, {}) }));
      return {
        doc_type: dt, doc_label: DOC_LABELS[dt], active_file: active ? adminFile(active) : null, files, versions,
        status: !active ? 'missing' : active.is_custom ? 'custom' : active.is_inherited ? 'reserved_inherited' : t.is_reserved ? 'reserved' : 'uploaded',
      };
    });
    return { ...t, is_reserved: Boolean(t.is_reserved), cells };
  });
  res.json({ templates, docTypes: DOC_TYPES.map((dt) => ({ key: dt, label: DOC_LABELS[dt] })) });
});

// ---------------------------------------------------------------------------
// 上传模板文件 -> 解析占位符（新文件先作为候选版本，不立即替换当前绑定）
// ---------------------------------------------------------------------------
router.post('/admin/templates/:code/:docType/upload', upload.single('file'), asyncH(async (req, res) => {
  const tpl = getTemplateByCode(req.params.code);
  if (!tpl) throw httpError(404, 'NOT_FOUND', '财务抬头模板不存在');
  const docType = req.params.docType;
  if (!DOC_TYPES.includes(docType)) throw httpError(422, 'BAD_DOC_TYPE', '未知单证类型');
  if (!req.file) throw httpError(422, 'FILE_REQUIRED', '请选择要上传的模板文件');
  const ext = path.extname(req.file.originalname || '').toLowerCase().replace('.', '');
  if (!['xlsx', 'docx', 'pdf', 'html', 'htm'].includes(ext)) throw httpError(422, 'FILE_TYPE', '模板文件仅支持 xlsx、docx、pdf、html');
  const fmt = ext === 'htm' ? 'html' : ext;
  const dir = path.join(TEMPLATE_UPLOAD_DIR, tpl.code);
  fs.mkdirSync(dir, { recursive: true });
  const existingCustom = all('SELECT * FROM template_files WHERE finance_template_id = ? AND doc_type = ?', [tpl.id, docType]).filter((f) => adminFile(f).is_custom).length;
  const layoutVersion = `2.${existingCustom}`;
  const fileName = `${docType}_v${layoutVersion.replace('.', '_')}_${Date.now()}.${fmt}`;
  const abs = path.join(dir, fileName);
  fs.writeFileSync(abs, req.file.buffer);
  let parsed;
  try {
    parsed = await parsePlaceholders(abs);
  } catch (e) {
    try { fs.rmSync(abs, { force: true }); } catch { /* ignore */ }
    throw httpError(422, 'PARSE_FAILED', `无法解析模板占位符：${String(e.message || e).slice(0, 200)}`);
  }
  const placeholders = parsed.placeholders || [];
  if (!placeholders.length) {
    fs.rmSync(abs, { force: true });
    throw httpError(422, 'NO_PLACEHOLDERS', '未在模板中检测到 {{placeholder}} 占位符。请参考 README 的占位符命名表（如 {{contract_no}}、{{invoice_amount}}）。');
  }
  const id = uid('tf');
  const now = nowIso();
  run(`INSERT INTO template_files (id, finance_template_id, doc_type, source_file_name, source_file_path, file_path, format, layout_version, placeholder_map, is_active, is_reserved, is_inherited, sha256, uploaded_by, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, [
    id, tpl.id, docType, req.file.originalname || fileName, null, relPath(abs), fmt, layoutVersion, JSON.stringify(placeholders), 0, 0, 0,
    crypto.createHash('sha256').update(req.file.buffer).digest('hex'), req.user.name, now,
  ]);
  run(`INSERT INTO template_versions (id, template_file_id, finance_template_id, doc_type, layout_version, file_path, source_file_name, placeholder_map, snapshot_meta, change_type, created_by, created_by_name, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, [uid('tv'), id, tpl.id, docType, layoutVersion, relPath(abs), req.file.originalname || fileName, JSON.stringify(placeholders), JSON.stringify({ sha256: crypto.createHash('sha256').update(req.file.buffer).digest('hex'), format: fmt }), 'upload', req.user.id, req.user.name, now]);
  audit(req, { action: 'template_upload', targetType: 'template_file', targetId: id, detail: { template: tpl.name, template_code: tpl.code, doc_type: docType, file_name: req.file.originalname, format: fmt, layout_version: layoutVersion, placeholders } });
  res.status(201).json({ file: adminFile(get('SELECT * FROM template_files WHERE id = ?', [id])), message: `模板已上传并解析出 ${placeholders.length} 个占位符。可先预览套填效果，再设为当前版本。` });
}));

// 套填预览（当前绑定或指定候选版本）
router.post('/admin/templates/:code/:docType/preview', asyncH(async (req, res) => {
  const tpl = getTemplateByCode(req.params.code);
  if (!tpl) throw httpError(404, 'NOT_FOUND', '财务抬头模板不存在');
  const docType = req.params.docType;
  if (!DOC_TYPES.includes(docType)) throw httpError(422, 'BAD_DOC_TYPE', '未知单证类型');
  let result;
  try { result = await previewTemplate(tpl.code, docType, req.body?.sampleBusinessKey || undefined, req.body?.templateFileId || null); }
  catch (e) { throw httpError(422, 'PREVIEW_FAILED', `套填预览失败：${String(e.message || e).slice(0, 300)}`); }
  res.json({
    preview: {
      previewId: result.previewId, code: tpl.code, docType, templateName: tpl.name,
      pages: result.pages.map((p) => ({ ...p, url: `/api/admin/previews/${result.previewId}/pages/${p.image}` })),
      hotspots: result.hotspots, createdAt: result.createdAt,
    },
  });
}));

router.get('/admin/previews/:previewId/pages/:file', (req, res) => {
  const { previewId } = req.params;
  const file = path.basename(String(req.params.file || ''));
  if (!/^pv_[a-zA-Z0-9_]+$/.test(previewId) || !/^page-\d+\.png$/.test(file)) return sendErr(res, 400, 'BAD_FILE', '非法预览路径');
  const abs = path.join(PREVIEW_DIR, previewId, 'pages', file);
  if (!fs.existsSync(abs)) return sendErr(res, 404, 'NOT_FOUND', '预览图不存在');
  res.sendFile(abs);
});

// 设为当前版本 / 回滚旧版本
router.post('/admin/templates/:code/:docType/bind', asyncH(async (req, res) => {
  const tpl = getTemplateByCode(req.params.code);
  if (!tpl) throw httpError(404, 'NOT_FOUND', '财务抬头模板不存在');
  const docType = req.params.docType;
  if (!DOC_TYPES.includes(docType)) throw httpError(422, 'BAD_DOC_TYPE', '未知单证类型');
  const fileId = String(req.body?.templateFileId || '');
  const file = get('SELECT * FROM template_files WHERE id = ? AND finance_template_id = ? AND doc_type = ?', [fileId, tpl.id, docType]);
  if (!file) throw httpError(404, 'NOT_FOUND', '模板文件不存在或不属于该抬头/单证类型');
  const { file: prevFile } = getActiveBinding(tpl.id, docType);
  if (prevFile?.id === file.id) return res.json({ ok: true, noChange: true, message: '该版本已经是当前版本' });
  const now = nowIso();
  const isRollback = Boolean(req.body?.rollback) || (prevFile && new Date(file.created_at).getTime() < new Date(prevFile.created_at).getTime());
  run('UPDATE template_files SET is_active = 0 WHERE finance_template_id = ? AND doc_type = ?', [tpl.id, docType]);
  run('UPDATE template_files SET is_active = 1 WHERE id = ?', [file.id]);
  run(`INSERT INTO template_bindings (finance_template_id, doc_type, template_file_id, is_active, updated_at) VALUES (?,?,?,?,?)
       ON CONFLICT(finance_template_id, doc_type) DO UPDATE SET template_file_id = excluded.template_file_id, is_active = 1, updated_at = excluded.updated_at`, [tpl.id, docType, file.id, 1, now]);
  run(`INSERT INTO template_versions (id, template_file_id, finance_template_id, doc_type, layout_version, file_path, source_file_name, placeholder_map, snapshot_meta, change_type, created_by, created_by_name, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, [uid('tv'), file.id, tpl.id, docType, file.layout_version, file.file_path, file.source_file_name, file.placeholder_map, JSON.stringify({ previous_file_id: prevFile?.id || null, action: isRollback ? 'rollback' : 'set_active' }), isRollback ? 'rollback' : 'set_active', req.user.id, req.user.name, now]);
  // 该模板下的缓存单证预览/导出下次按新绑定重渲染（快照版本号不变，导出严格使用当前绑定模板文件）
  run(`UPDATE documents SET rendered_pdf_path = NULL, rendered_meta = NULL, rendered_dir = NULL, rendered_template_file_id = NULL, rendered_at = NULL
       WHERE doc_type = ? AND business_id IN (SELECT id FROM businesses WHERE finance_template_id = ?)`, [docType, tpl.id]);
  audit(req, { action: isRollback ? 'template_rollback' : 'template_bind', targetType: 'template_file', targetId: file.id, detail: { template: tpl.name, template_code: tpl.code, doc_type: docType, from_file_id: prevFile?.id || null, to_file_id: file.id, to_layout_version: file.layout_version, rollback: isRollback } });
  res.json({ ok: true, message: `${DOC_LABELS[docType]} 已${isRollback ? '回滚' : '设为'}当前版本（${file.layout_version}）` });
}));

// 编辑模板元数据 / 公司抬头配置
router.patch('/admin/templates/:id', asyncH(async (req, res) => {
  const tpl = getTemplateById(req.params.id);
  if (!tpl) throw httpError(404, 'NOT_FOUND', '模板不存在');
  const allowed = ['name', 'color', 'glyph', 'wording', 'is_reserved', 'reserved_note', 'contract_account', 'invoice_account', 'confirmation_recipient', 'commitment_recipient', 'is_active'];
  const before = {}; const after = {}; const next = { ...tpl };
  for (const k of allowed) {
    if (req.body?.[k] === undefined) continue;
    let v = req.body[k];
    if (['is_reserved', 'is_active'].includes(k)) v = v ? 1 : 0;
    else v = String(v ?? '').trim().slice(0, 500);
    if (k === 'name' && !v) throw httpError(422, 'VALIDATION_ERROR', '模板名称不能为空');
    if (k === 'color' && !/^#[0-9a-fA-F]{6}$/.test(v)) throw httpError(422, 'VALIDATION_ERROR', '颜色必须为 #RRGGBB');
    if (k === 'wording' && !['company', 'personal'].includes(v)) throw httpError(422, 'VALIDATION_ERROR', '措辞类型仅支持 company/personal');
    if (k === 'contract_account' && !v) throw httpError(422, 'VALIDATION_ERROR', '合同账号不能为空');
    if (k === 'invoice_account' && !v) throw httpError(422, 'VALIDATION_ERROR', '发票账号不能为空');
    if (String(tpl[k] ?? '') !== String(v ?? '')) { before[k] = tpl[k]; after[k] = v; }
    next[k] = v;
  }
  if (!Object.keys(after).length) return res.json({ ok: true, noChange: true, message: '无变化' });
  const now = nowIso();
  run(`UPDATE templates SET name=?, color=?, glyph=?, wording=?, is_reserved=?, reserved_note=?, contract_account=?, invoice_account=?, confirmation_recipient=?, commitment_recipient=?, is_active=?, updated_at=? WHERE id=?`, [
    next.name, next.color, next.glyph, next.wording, next.is_reserved, next.reserved_note, next.contract_account, next.invoice_account, next.confirmation_recipient, next.commitment_recipient, next.is_active, now, tpl.id,
  ]);
  audit(req, { action: 'template_update', targetType: 'template', targetId: tpl.id, detail: { template: tpl.name, changed: Object.keys(after) }, before, after });
  res.json({ ok: true, template: getTemplateById(tpl.id), message: '模板配置已更新（新建业务及后续版本生效）' });
}));

// ---------------------------------------------------------------------------
// 业务员账号管理
// ---------------------------------------------------------------------------
router.get('/admin/sales', (req, res) => {
  const users = all("SELECT * FROM users WHERE role = 'sales' ORDER BY created_at");
  const sales = users.map((u) => {
    const count = get('SELECT COUNT(*) AS n FROM businesses WHERE owner_id = ? AND deleted_at IS NULL', [u.owner_id]).n;
    const pending = get("SELECT COUNT(*) AS n FROM businesses WHERE owner_id = ? AND status = 'pending_review'", [u.owner_id]).n;
    return { ...serializeUser(u), businesses: count, pending };
  });
  res.json({ sales });
});

router.patch('/admin/sales/:id', asyncH(async (req, res) => {
  const user = get("SELECT * FROM users WHERE id = ? AND role = 'sales'", [req.params.id]);
  if (!user) throw httpError(404, 'NOT_FOUND', '业务员不存在');
  if (req.body?.isActive === undefined) throw httpError(422, 'VALIDATION_ERROR', '缺少 isActive');
  const active = Boolean(req.body.isActive);
  run('UPDATE users SET is_active = ?, updated_at = ? WHERE id = ?', [active ? 1 : 0, nowIso(), user.id]);
  if (!active) run('DELETE FROM sessions WHERE user_id = ?', [user.id]);
  audit(req, { action: active ? 'sales_enable' : 'sales_disable', ownerId: user.owner_id, targetType: 'user', targetId: user.id, detail: { name: user.name, phone: user.phone, email: user.email, disabled: !active }, before: { is_active: Boolean(user.is_active) }, after: { is_active: active } });
  res.json({ ok: true, user: serializeUser(get('SELECT * FROM users WHERE id = ?', [user.id])), message: active ? '业务员账号已启用' : '业务员账号已禁用，现有会话已注销' });
}));

router.post('/admin/sales/:id/reset-password', asyncH(async (req, res) => {
  const user = get("SELECT * FROM users WHERE id = ? AND role = 'sales'", [req.params.id]);
  if (!user) throw httpError(404, 'NOT_FOUND', '业务员不存在');
  const tempPassword = randomDigits(6);
  const now = nowIso();
  run('UPDATE users SET password_hash = ?, must_change_password = 0, failed_login_count = 0, locked_until = NULL, updated_at = ? WHERE id = ?', [hashPassword(tempPassword), now, user.id]);
  run('DELETE FROM sessions WHERE user_id = ?', [user.id]);
  audit(req, { action: 'sales_password_reset', ownerId: user.owner_id, targetType: 'user', targetId: user.id, detail: { name: user.name, reset_by_admin: true, notified: true, password_policy: '6-digit', sessions_revoked: true } });
  notify({ userIds: [user.id], businessId: null, type: 'password_reset', title: '管理员已重置您的登录密码', message: '管理员已重置您的 6 位数字登录密码并注销了旧会话。请向管理员获取新的六位数字密码，切勿告知他人。' });
  res.json({ ok: true, temporaryPassword: tempPassword, notified: true, message: '已重置为新的六位数字密码，并通过站内消息通知本人；临时密码仅显示一次，请管理员告知业务员本人。' });
}));

// ---------------------------------------------------------------------------
// 财务账号管理（固定账号名不可改；可重置密码/启停用/强制修改）
// ---------------------------------------------------------------------------
function adminFinanceView() {
  const user = get("SELECT * FROM users WHERE role = 'finance'");
  const settings = get('SELECT * FROM finance_settings WHERE id = 1');
  return user ? { ...serializeUser(user), settings: settings ? { forceChangeInitial: Boolean(settings.force_change_initial), forceChange: Boolean(settings.force_change), updatedAt: settings.updated_at } : null } : null;
}

router.get('/admin/finance', (req, res) => {
  res.json({ finance: adminFinanceView() });
});

router.post('/admin/finance/reset-password', asyncH(async (req, res) => {
  const user = get("SELECT * FROM users WHERE role = 'finance'");
  if (!user) throw httpError(404, 'NOT_FOUND', '财务账号不存在');
  const tempPassword = randomStrongPassword();
  const now = nowIso();
  run('UPDATE users SET password_hash = ?, must_change_password = 1, failed_login_count = 0, locked_until = NULL, updated_at = ? WHERE id = ?', [hashPassword(tempPassword), now, user.id]);
  run('UPDATE finance_settings SET force_change = 1, updated_at = ? WHERE id = 1', [now]);
  run('DELETE FROM sessions WHERE user_id = ?', [user.id]);
  audit(req, { action: 'finance_password_reset', targetType: 'user', targetId: user.id, detail: { reset_by_admin: true, notified: true, must_change_password: true, sessions_revoked: true, password_policy: 'strong' } });
  notify({ userIds: [user.id], businessId: null, type: 'password_reset', title: '管理员已重置财务密码', message: '管理员已重置财务账号密码并注销旧会话，下次登录后必须立即修改初始密码。请向管理员获取临时密码。' });
  res.json({ ok: true, temporaryPassword: tempPassword, notified: true, mustChangePassword: true, message: '财务密码已重置为临时强密码，仅显示一次；财务下次登录必须立即修改。' });
}));

router.patch('/admin/finance', asyncH(async (req, res) => {
  const user = get("SELECT * FROM users WHERE role = 'finance'");
  if (!user) throw httpError(404, 'NOT_FOUND', '财务账号不存在');
  const before = { is_active: Boolean(user.is_active), forceChangeInitial: Boolean(get('SELECT force_change_initial FROM finance_settings WHERE id = 1')?.force_change_initial) };
  if (req.body?.isActive !== undefined) {
    const active = Boolean(req.body.isActive);
    run('UPDATE users SET is_active = ?, updated_at = ? WHERE id = ?', [active ? 1 : 0, nowIso(), user.id]);
    if (!active) run('DELETE FROM sessions WHERE user_id = ?', [user.id]);
  }
  if (req.body?.forceChangeInitial !== undefined) {
    const force = Boolean(req.body.forceChangeInitial);
    run('UPDATE finance_settings SET force_change_initial = ?, force_change = ?, updated_at = ? WHERE id = 1', [force ? 1 : 0, force ? 1 : 0, nowIso()]);
    run("UPDATE users SET must_change_password = ?, updated_at = ? WHERE role = 'finance'", [force ? 1 : 0, nowIso()]);
  }
  const after = adminFinanceView();
  audit(req, { action: 'finance_account_update', targetType: 'user', targetId: user.id, detail: { changed: Object.keys(req.body || {}) }, before, after: { is_active: after.is_active, forceChangeInitial: after.settings?.forceChangeInitial } });
  res.json({ ok: true, finance: after, message: '财务账号设置已更新' });
}));

// 管理员仅可查看全部业务摘要（用于后台总览）
router.get('/admin/businesses', (req, res) => {
  const rows = all('SELECT * FROM businesses WHERE deleted_at IS NULL ORDER BY updated_at DESC');
  res.json({ businesses: rows.map((b) => businessSummary(b, { withValidation: false })) });
});

export default router;
