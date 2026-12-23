// 数据备份导出 / 恢复导入（管理员与财务可用；财务需已修改初始密码）
import express from 'express';
import crypto from 'node:crypto';
import { get, all, run, db, tx, nowIso, parseJson } from '../db.js';
import { requireAuth, requireRole, financePasswordPending, audit } from '../auth.js';
import { asyncH, httpError, sendErr } from './helpers.js';

const router = express.Router();
router.use('/backup', requireAuth, requireRole('finance', 'admin'));

const BACKUP_TABLES = [
  'users', 'templates', 'template_files', 'template_bindings', 'template_versions', 'company_profiles',
  'businesses', 'business_items', 'documents', 'document_versions', 'payments', 'attachments', 'exports', 'audit_logs',
];
const USERS_COLS = ['id', 'role', 'name', 'phone', 'email', 'password_hash', 'owner_id', 'finance_username', 'github_username', 'github_id', 'avatar_url', 'github_nickname', 'is_active', 'must_change_password', 'created_at', 'updated_at'];
const BUSINESS_CHILD_TABLES = ['business_items', 'documents', 'document_versions', 'payments', 'attachments', 'exports'];

function cols(table) { return all(`PRAGMA table_info(${table})`).map((c) => c.name); }
function assertFinanceReady(req, res) {
  if (req.user.role === 'finance' && financePasswordPending(req)) {
    sendErr(res, 403, 'PASSWORD_CHANGE_REQUIRED', '请先修改财务初始密码后再使用备份功能');
    return false;
  }
  return true;
}

router.get('/backup/export', asyncH(async (req, res) => {
  if (!assertFinanceReady(req, res)) return;
  const tables = {};
  const counts = {};
  for (const t of BACKUP_TABLES) {
    let rows;
    if (t === 'users') rows = all(`SELECT ${USERS_COLS.join(', ')} FROM users`);
    else rows = all(`SELECT * FROM ${t}`);
    tables[t] = rows;
    counts[t] = rows.length;
  }
  const payload = {
    schema_version: 1, product: 'settlement-docs', exported_at: nowIso(), exported_by: { id: req.user.id, name: req.user.name, role: req.user.role },
    counts, tables,
    notes: '仅含附件元数据，不含二进制文件；文档 PDF 可由模板引擎重新生成。users.password_hash 为 bcrypt 单向哈希，导入时不会覆盖已有账号的密码。',
  };
  const json = JSON.stringify(payload, null, 2);
  const hash = crypto.createHash('sha256').update(json).digest('hex');
  audit(req, { action: 'backup_export', targetType: 'backup', targetId: hash, detail: { counts, sha256: hash, size_bytes: Buffer.byteLength(json) } });
  const stamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '').replace(/(\d{8})(\d{6})/, '$1_$2');
  const fileName = `结汇系统备份_${stamp}.json`;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`);
  res.send(json);
}));

function validateBackup(backup) {
  if (!backup || typeof backup !== 'object') return '备份 JSON 为空或格式错误';
  if (backup.schema_version !== 1) return `不支持的 schema_version: ${backup.schema_version}`;
  if (!backup.tables || typeof backup.tables !== 'object') return '备份缺少 tables 对象';
  for (const t of ['businesses', 'documents', 'document_versions', 'audit_logs']) {
    if (!Array.isArray(backup.tables[t])) return `备份缺少表数据: ${t}`;
  }
  for (const t of BACKUP_TABLES) {
    if (backup.tables[t] !== undefined && !Array.isArray(backup.tables[t])) return `表 ${t} 的数据必须是数组`;
  }
  if (!backup.tables.businesses.every((b) => b && typeof b.id === 'string' && typeof b.owner_id === 'string')) return 'businesses 记录缺少 id/owner_id';
  return null;
}

function insertCols(table, row, { ignore = false } = {}) {
  const valid = cols(table);
  const keys = Object.keys(row).filter((k) => valid.includes(k));
  if (!keys.length) return false;
  const sql = `INSERT ${ignore ? 'OR IGNORE ' : ''}INTO ${table} (${keys.map((k) => `"${k}"`).join(',')}) VALUES (${keys.map(() => '?').join(',')})`;
  try {
    const r = run(sql, keys.map((k) => row[k] === undefined ? null : row[k]));
    return r.changes > 0;
  } catch (e) {
    return false;
  }
}

router.post('/backup/import', asyncH(async (req, res) => {
  if (!assertFinanceReady(req, res)) return;
  const backup = req.body?.backup;
  const mode = req.body?.mode === 'overwrite' ? 'overwrite' : 'skip';
  const errMsg = validateBackup(backup);
  if (errMsg) throw httpError(422, 'INVALID_BACKUP', errMsg);
  const T = backup.tables;
  const stats = { inserted: {}, skipped: {}, replaced: {}, errors: [] };
  const bump = (kind, table, n = 1) => { stats[kind][table] = (stats[kind][table] || 0) + n; };

  try {
    tx(() => {
      // 用户：已有账号绝不覆盖（保护密码/角色），仅补充缺失账号
      for (const u of T.users || []) {
        const exists = get('SELECT id FROM users WHERE id = ? OR (owner_id IS NOT NULL AND owner_id = ?) OR (lower(name) = lower(?) AND role = ?)', [u.id, u.owner_id || null, u.name || '', u.role || '']);
        if (exists) { bump('skipped', 'users'); continue; }
        const clean = {};
        for (const k of USERS_COLS) if (u[k] !== undefined) clean[k] = u[k];
        if (!['sales', 'finance', 'admin'].includes(clean.role)) { bump('skipped', 'users'); continue; }
        if (insertCols('users', clean, { ignore: true })) bump('inserted', 'users'); else bump('skipped', 'users');
      }
      // 配置类表：仅补充不存在的记录，不覆盖当前模板/公司资料
      for (const table of ['templates', 'template_files', 'template_bindings', 'template_versions', 'company_profiles']) {
        for (const row of T[table] || []) {
          if (insertCols(table, row, { ignore: true })) bump('inserted', table); else bump('skipped', table);
        }
      }
      // 业务数据
      const existingBusinesses = new Set(all('SELECT id FROM businesses').map((r) => r.id));
      for (const b of T.businesses) {
        const owner = get("SELECT id FROM users WHERE owner_id = ? AND role = 'sales'", [b.owner_id]);
        const tpl = get('SELECT id FROM templates WHERE id = ?', [b.finance_template_id]);
        if (!owner || !tpl) { bump('skipped', 'businesses'); stats.errors.push(`业务 ${b.id} 缺少归属业务员或财务抬头模板，已跳过`); continue; }
        if (existingBusinesses.has(b.id)) {
          if (mode !== 'overwrite') { bump('skipped', 'businesses'); continue; }
          run('DELETE FROM businesses WHERE id = ?', [b.id]);
          existingBusinesses.delete(b.id);
          run('DELETE FROM audit_logs WHERE business_id = ? AND action = ?', [b.id, '_never_']);
          bump('replaced', 'businesses');
        } else bump('inserted', 'businesses');
        insertCols('businesses', b, { ignore: true });
        existingBusinesses.add(b.id);
        // 子表（业务已不存在冲突时按当前业务重建）
        for (const table of BUSINESS_CHILD_TABLES) {
          for (const row of T[table] || []) {
            if (row.business_id !== b.id) continue;
            const clean = { ...row };
            if (table === 'business_items') delete clean.id;
            if (table === 'documents') {
              clean.rendered_pdf_path = null; clean.rendered_meta = null; clean.rendered_dir = null; clean.rendered_template_file_id = null; clean.rendered_at = null;
            }
            if (insertCols(table, clean, { ignore: true })) bump(mode === 'overwrite' ? 'replaced' : 'inserted', table); else bump('skipped', table);
          }
        }
      }
      // 审计日志：只追加，不删除不覆盖；重复 ID 跳过
      for (const log of T.audit_logs || []) {
        if (insertCols('audit_logs', log, { ignore: true })) bump('inserted', 'audit_logs'); else bump('skipped', 'audit_logs');
      }
    });
  } catch (e) {
    throw httpError(422, 'IMPORT_FAILED', `恢复导入失败：${String(e.message || e).slice(0, 300)}`);
  }
  const summary = {
    mode, source_exported_at: backup.exported_at || null, source_exported_by: backup.exported_by || null,
    inserted: stats.inserted, skipped: stats.skipped, replaced: stats.replaced, errors: stats.errors,
  };
  audit(req, { action: 'backup_import', targetType: 'backup', detail: summary });
  res.json({ ok: true, summary, message: `恢复导入完成（${mode === 'overwrite' ? '覆盖冲突业务' : '跳过已存在业务'}）。` });
}));

export default router;
