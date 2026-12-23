import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { LOGO_DIR, DOC_TYPES, DOC_LABELS } from '../config.js';
import { get, all, run, nowIso } from '../db.js';
import { requireAuth, audit } from '../auth.js';
import { relPath, absPath, getActiveBinding } from '../template-engine.js';
import { asyncH, httpError, sendErr } from './helpers.js';

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 6 * 1024 * 1024, files: 1 } });
router.use(requireAuth);

router.get('/templates', (req, res) => {
  const order = { zaoyi_company: 1, zaoyi_personal: 2, global_personal: 3, global_company: 4 };
  const rows = all('SELECT * FROM templates WHERE is_active = 1');
  rows.sort((a, b) => (order[a.code] || 9) - (order[b.code] || 9));
  const out = rows.map((t) => {
    const files = all('SELECT * FROM template_files WHERE finance_template_id = ?', [t.id]);
    let activeCount = 0; let inheritedCount = 0;
    for (const dt of DOC_TYPES) {
      const { file } = getActiveBinding(t.id, dt);
      if (file) { activeCount += 1; if (file.is_inherited) inheritedCount += 1; }
    }
    return {
      id: t.id, code: t.code, name: t.name, color: t.color, glyph: t.glyph, wording: t.wording,
      collection_entity: t.collection_entity, is_reserved: Boolean(t.is_reserved), reserved_note: t.reserved_note,
      seller_name_en: t.seller_name_en, seller_name_cn: t.seller_name_cn, seller_address: t.seller_address,
      contract_account: t.contract_account, invoice_account: t.invoice_account, bank_name: t.bank_name, bank_address: t.bank_address,
      swift_code: t.swift_code, cnaps: t.cnaps, postcode: t.postcode,
      confirmation_recipient: t.confirmation_recipient, commitment_recipient: t.commitment_recipient,
      files_ready: activeCount, files_total: DOC_TYPES.length, inherited_count: inheritedCount,
    };
  });
  res.json({ templates: out });
});

function serializeProfile(p) {
  const version = p.logo_updated_at ? encodeURIComponent(p.logo_updated_at) : '0';
  return { ...p, logo_url: `/api/company-profiles/${p.entity}/logo?v=${version}` };
}

router.get('/company-profiles', (req, res) => {
  const profiles = all('SELECT * FROM company_profiles ORDER BY entity');
  res.json({ profiles: profiles.map(serializeProfile) });
});

router.patch('/company-profiles/:entity', asyncH(async (req, res) => {
  const p = get('SELECT * FROM company_profiles WHERE entity = ?', [req.params.entity]);
  if (!p) throw httpError(404, 'NOT_FOUND', '公司资料不存在');
  const allowed = ['name', 'name_en', 'address', 'phone', 'default_salesperson', 'bank_name', 'bank_address', 'swift_code', 'cnaps', 'postcode'];
  const next = { ...p };
  const before = {}; const after = {};
  for (const k of allowed) {
    if (req.body?.[k] === undefined) continue;
    const v = String(req.body[k] ?? '').trim().slice(0, 500);
    if (k === 'name' || k === 'name_en' || k === 'address') {
      if (!v && k !== 'phone') throw httpError(422, 'VALIDATION_ERROR', '公司名称与地址不能为空');
    }
    next[k] = v;
    if (String(p[k] || '') !== v) { before[k] = p[k] || ''; after[k] = v; }
  }
  if (Object.keys(after).length) {
    const now = nowIso();
    run(`UPDATE company_profiles SET name=?, name_en=?, address=?, phone=?, default_salesperson=?, bank_name=?, bank_address=?, swift_code=?, cnaps=?, postcode=?, updated_at=? WHERE entity=?`, [
      next.name, next.name_en, next.address, next.phone, next.default_salesperson, next.bank_name, next.bank_address, next.swift_code, next.cnaps, next.postcode, now, p.entity,
    ]);
    // 资料变化后，该抬头实体下的单证预览/导出缓存作废，下次打开时按最新资料重渲染
    run(`UPDATE documents SET rendered_pdf_path = NULL, rendered_meta = NULL, rendered_dir = NULL, rendered_template_file_id = NULL, rendered_at = NULL
         WHERE business_id IN (SELECT b.id FROM businesses b JOIN templates t ON t.id = b.finance_template_id WHERE t.collection_entity = ?)`, [p.entity]);
    audit(req, { action: 'company_profile_update', targetType: 'company_profile', targetId: p.id, detail: { entity: p.entity, changed: Object.keys(after) }, before, after });
  }
  res.json({ profile: serializeProfile(get('SELECT * FROM company_profiles WHERE entity = ?', [p.entity])), message: '公司资料已保存，所有相关单证将使用最新抬头信息' });
}));

router.post('/company-profiles/:entity/logo', upload.single('file'), asyncH(async (req, res) => {
  const p = get('SELECT * FROM company_profiles WHERE entity = ?', [req.params.entity]);
  if (!p) throw httpError(404, 'NOT_FOUND', '公司资料不存在');
  if (!req.file) throw httpError(422, 'FILE_REQUIRED', '请选择 LOGO 图片');
  const allowedMimes = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'];
  if (!allowedMimes.includes(req.file.mimetype)) throw httpError(422, 'FILE_TYPE', 'LOGO 仅支持 PNG/JPG/WEBP/SVG 图片');
  const ext = req.file.mimetype === 'image/png' ? '.png' : req.file.mimetype === 'image/jpeg' ? '.jpg' : req.file.mimetype === 'image/webp' ? '.webp' : '.svg';
  const fname = `logo_${p.entity}_${Date.now()}${ext}`;
  const abs = path.join(LOGO_DIR, fname);
  fs.writeFileSync(abs, req.file.buffer);
  const now = nowIso();
  run('UPDATE company_profiles SET logo_path = ?, logo_updated_at = ?, updated_at = ? WHERE entity = ?', [relPath(abs), now, now, p.entity]);
  run(`UPDATE documents SET rendered_pdf_path = NULL, rendered_meta = NULL, rendered_dir = NULL, rendered_template_file_id = NULL, rendered_at = NULL
       WHERE business_id IN (SELECT b.id FROM businesses b JOIN templates t ON t.id = b.finance_template_id WHERE t.collection_entity = ?)`, [p.entity]);
  audit(req, { action: 'company_logo_update', targetType: 'company_profile', targetId: p.id, detail: { entity: p.entity, file_name: req.file.originalname, size_bytes: req.file.size, mime: req.file.mimetype } });
  res.json({ profile: serializeProfile(get('SELECT * FROM company_profiles WHERE entity = ?', [p.entity])), message: 'LOGO 已更新，所有单证页眉将自动使用新 LOGO' });
}));

router.get('/company-profiles/:entity/logo', (req, res) => {
  const p = get('SELECT * FROM company_profiles WHERE entity = ?', [req.params.entity]);
  const rel = p?.logo_path;
  let abs = rel ? absPath(rel) : null;
  if (!abs || !fs.existsSync(abs)) abs = path.join(process.cwd(), 'web', 'public', 'logo.png');
  if (!fs.existsSync(abs)) return sendErr(res, 404, 'NOT_FOUND', 'LOGO 不存在');
  res.setHeader('Cache-Control', 'private, max-age=60');
  res.sendFile(abs);
});

export default router;
