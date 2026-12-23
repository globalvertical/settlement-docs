// 首次启动自动初始化：四个财务抬头模板、公司资料、四名业务员、财务固定账号、管理员白名单、四笔演示业务
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import {
  ROOT, DATA_DIR, SEED_FILE, TEMPLATE_DIR, SLIP_DIR, UPLOAD_DIR, FINANCE_INITIAL_PASSWORD, DEMO_USER_PASSWORD,
  FINANCE_USERNAME, ADMIN_GITHUB_WHITELIST, FINANCE_FORCE_CHANGE, DOC_TYPES,
} from './config.js';
import { get, all, run, db, tx, parseJson, nowIso } from './db.js';
import { hashPassword, newOwnerId } from './auth.js';
import { initDocumentsForBusiness, getActiveBinding, getTemplateByCode, contextForDoc, getBusinessBundle, uid } from './template-engine.js';

function readSeed() { return JSON.parse(fs.readFileSync(SEED_FILE, 'utf8')); }

function resetDatabase() {
  db.exec('PRAGMA foreign_keys = OFF;');
  const tables = ['exports', 'notifications', 'audit_logs', 'attachments', 'payments', 'document_versions', 'documents', 'business_items', 'businesses', 'template_versions', 'template_bindings', 'template_files', 'finance_settings', 'company_profiles', 'templates', 'oauth_states', 'sessions', 'users'];
  for (const t of tables) { try { db.exec(`DELETE FROM ${t}`); } catch { /* ignore */ } }
  db.exec("DELETE FROM sqlite_sequence WHERE name IN ('template_bindings','business_items');");
  db.exec('PRAGMA foreign_keys = ON;');
}

function seedTemplatesAndProfiles(seed, now) {
  const meta = seed.meta.templates;
  const entityProfiles = {};
  for (const t of meta) {
    const id = `tpl_${t.code}`;
    run(`INSERT INTO templates (id, code, name, color, glyph, wording, collection_entity, is_reserved, reserved_note, seller_name_en, seller_name_cn, seller_address,
         contract_account, invoice_account, bank_name, bank_address, swift_code, cnaps, postcode, confirmation_recipient, commitment_recipient, config, is_active, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, [
      id, t.code, t.name, t.color, t.glyph, t.wording, t.collection_entity, t.is_reserved || 0, t.reserved_note || '',
      t.seller_name_en, t.seller_name_cn, t.seller_address, t.contract_account, t.invoice_account, t.bank_name, t.bank_address,
      t.swift_code, t.cnaps, t.postcode, t.confirmation_recipient, t.commitment_recipient,
      JSON.stringify({ wording: t.wording, reserved: Boolean(t.is_reserved), glyph: t.glyph }), 1, now, now,
    ]);
    if (!entityProfiles[t.collection_entity]) {
      entityProfiles[t.collection_entity] = {
        id: `cp_${t.collection_entity}`, entity: t.collection_entity, name: t.seller_name_cn, name_en: t.seller_name_en,
        address: t.seller_address, phone: process.env.COMPANY_PHONE || '', default_salesperson: '',
        bank_name: t.bank_name, bank_address: t.bank_address, swift_code: t.swift_code, cnaps: t.cnaps, postcode: t.postcode,
      };
    }
  }
  // LOGO 一并复制到上传目录，作为对象存储路径的可移植示例
  const logoSrc = path.join(ROOT, 'web', 'public', 'logo.png');
  const logoDst = path.join(UPLOAD_DIR, 'logo.png');
  if (fs.existsSync(logoSrc)) {
    fs.copyFileSync(logoSrc, logoDst);
    try { fs.chmodSync(logoDst, 0o644); } catch { /* ignore */ }
  }
  for (const p of Object.values(entityProfiles)) {
    run(`INSERT INTO company_profiles (id, entity, name, name_en, address, phone, default_salesperson, bank_name, bank_address, swift_code, cnaps, postcode, logo_path, logo_updated_at, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, [
      p.id, p.entity, p.name, p.name_en, p.address, p.phone, p.default_salesperson, p.bank_name, p.bank_address, p.swift_code, p.cnaps, p.postcode,
      'data/uploads/logo.png', now, now, now,
    ]);
  }
}

function seedTemplateFiles(now) {
  const manifestPath = path.join(TEMPLATE_DIR, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    throw new Error('缺少 data/templates/manifest.json，请先运行 npm run build:templates（或使用仓库自带的模板文件）');
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  for (const m of manifest) {
    const tpl = getTemplateByCode(m.finance_template);
    if (!tpl) continue;
    const fileAbs = path.join(ROOT, m.file);
    if (!fs.existsSync(fileAbs)) throw new Error(`模板文件缺失: ${m.file}，请运行 npm run build:templates`);
    const id = `tf_${m.finance_template}_${m.doc_type}_v1`;
    run(`INSERT INTO template_files (id, finance_template_id, doc_type, source_file_name, source_file_path, file_path, format, layout_version, placeholder_map, is_active, is_reserved, is_inherited, sha256, uploaded_by, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, [
      id, tpl.id, m.doc_type, m.source_file_name, m.source_file_path || null, m.file, m.format, m.layout_version,
      JSON.stringify(m.placeholder_map || []), 1, m.is_reserved || 0, m.is_inherited || 0, m.sha256 || null, 'seed', now,
    ]);
    run(`INSERT INTO template_bindings (finance_template_id, doc_type, template_file_id, is_active, updated_at) VALUES (?,?,?,?,?)`, [tpl.id, m.doc_type, id, 1, now]);
    run(`INSERT INTO template_versions (id, template_file_id, finance_template_id, doc_type, layout_version, file_path, source_file_name, placeholder_map, snapshot_meta, change_type, created_by, created_by_name, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, [uid('tv'), id, tpl.id, m.doc_type, m.layout_version, m.file, m.source_file_name, JSON.stringify(m.placeholder_map || []), JSON.stringify({ sha256: m.sha256 || null, source_file_path: m.source_file_path || null }), 'seed', 'system', '系统初始化', now]);
  }
}

function seedUsers(seed, now) {
  if (!DEMO_USER_PASSWORD || !/^\d{6}$/.test(DEMO_USER_PASSWORD)) {
    throw new Error('缺少合法的 DEMO_USER_PASSWORD（必须为 6 位纯数字），请在 .env 中配置后重新初始化种子数据');
  }
  if (!FINANCE_INITIAL_PASSWORD || FINANCE_INITIAL_PASSWORD.length < 10) {
    throw new Error('缺少合法的 FINANCE_INITIAL_PASSWORD（至少 10 位，包含大小写/数字/符号），请在 .env 中配置');
  }
  const salesMap = {};
  seed.users.forEach((u, idx) => {
    const id = `usr_${u.key}`;
    const ownerId = `own_${u.key}_${crypto.randomBytes(4).toString('hex')}`;
    run(`INSERT INTO users (id, role, name, phone, email, password_hash, owner_id, is_active, must_change_password, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)`, [id, 'sales', u.name, u.phone, u.email, hashPassword(DEMO_USER_PASSWORD), ownerId, 1, 0, now, now]);
    salesMap[u.key] = { id, ownerId, name: u.name, phone: u.phone, email: u.email };
  });
  const financeId = 'usr_finance';
  run(`INSERT INTO users (id, role, name, phone, email, password_hash, finance_username, is_active, must_change_password, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`, [financeId, 'finance', FINANCE_USERNAME, null, null, hashPassword(FINANCE_INITIAL_PASSWORD), FINANCE_USERNAME, 1, FINANCE_FORCE_CHANGE ? 1 : 0, now, now]);
  run(`INSERT INTO finance_settings (id, finance_user_id, username, force_change_initial, force_change, updated_at) VALUES (1,?,?,?,?,?)`, [
    financeId, FINANCE_USERNAME, FINANCE_FORCE_CHANGE ? 1 : 0, FINANCE_FORCE_CHANGE ? 1 : 0, now,
  ]);
  // 管理员：仅通过 GitHub 用户名白名单在 users 表授予 admin 角色；无密码哈希，只能走 GitHub OAuth
  for (const gh of ADMIN_GITHUB_WHITELIST) {
    const id = `usr_admin_${gh}`;
    const exists = get("SELECT id FROM users WHERE role='admin' AND lower(github_username)=lower(?)", [gh]);
    if (!exists) {
      run(`INSERT INTO users (id, role, name, password_hash, github_username, is_active, must_change_password, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)`, [
        id, 'admin', gh, null, gh, 1, 0, now, now,
      ]);
    }
  }
  return { salesMap, financeId, financeName: FINANCE_USERNAME };
}

function seedBusinesses(seed, users, now) {
  for (let i = 0; i < seed.businesses.length; i += 1) {
    const sb = seed.businesses[i];
    const owner = users.salesMap[sb.owner_key];
    if (!owner) continue;
    const tpl = getTemplateByCode(sb.fields.finance_template);
    if (!tpl) throw new Error(`种子抬头模板不存在: ${sb.fields.finance_template}`);
    const bizId = `biz_${sb.key}`;
    const businessNo = `SJ-${String(2026)}-${String(i + 1).padStart(4, '0')}`;
    const submittedAt = sb.submitted_at || now;
    run(`INSERT INTO businesses (id, business_no, owner_id, status, finance_template_id, fields, doc_overrides, submitted_at, review_checklist, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)`, [
      bizId, businessNo, owner.ownerId, 'pending_review', tpl.id, JSON.stringify(sb.fields), JSON.stringify(sb.doc_overrides || {}), submittedAt, '{}', submittedAt, submittedAt,
    ]);
    sb.items.forEach((it, idx) => {
      run(`INSERT INTO business_items (business_id, line_no, marks, description, package_qty, gross_weight, net_weight, volume, quantity, unit, unit_price, created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, [
        bizId, it.line_no || idx + 1, it.marks || '', it.description || '', it.package_qty || '', it.gross_weight || '', it.net_weight || '', it.volume || '',
        it.quantity ?? null, it.unit || '', it.unit_price ?? null, submittedAt,
      ]);
    });
    for (const p of sb.payments || []) {
      run(`INSERT INTO payments (id, business_id, owner_id, amount, currency, payment_date, payer_name, method, reference, note, created_by, created_at, updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, [
        `pay_${sb.key}`, bizId, owner.ownerId, p.amount, p.currency || 'USD', p.payment_date, p.payer_name, p.method || 'T/T', p.reference || '', p.note || '', owner.id, submittedAt, submittedAt,
      ]);
    }
    // 六份单证 + v1 版本快照
    initDocumentsForBusiness(bizId, { id: owner.id, name: owner.name, role: 'sales' });
    // 水单附件
    if (sb.slip && sb.slip.filename) {
      const src = path.join(ROOT, 'seeds', 'slips', sb.slip.filename);
      if (fs.existsSync(src)) {
        const attId = uid('att');
        const targetName = `${sb.key}_${sb.slip.filename}`;
        const rel = `data/uploads/slips/${targetName}`;
        fs.copyFileSync(src, path.join(SLIP_DIR, targetName));
        run(`INSERT INTO attachments (id, business_id, owner_id, kind, file_name, storage_path, mime_type, size_bytes, meta, uploaded_by, uploaded_by_name, created_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, [
          attId, bizId, owner.ownerId, 'payment_slip', '银行水单_' + sb.fields.contract_no + '.png', rel, 'image/png', fs.statSync(src).size,
          JSON.stringify({ ocr: { amount: sb.slip.amount, date: sb.slip.date, payer: sb.slip.payer, simulated: true } }), owner.id, owner.name, submittedAt,
        ]);
      }
    }
    // 业务提交审计
    run(`INSERT INTO audit_logs (id, owner_id, business_id, actor_id, actor_name, actor_role, action, target_type, target_id, detail, after_json, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, [
      uid('aud'), owner.ownerId, bizId, owner.id, owner.name, 'sales', 'business_submit', 'business', bizId,
      JSON.stringify({ source: 'seed', contract_no: sb.fields.contract_no, template: tpl.name, amount: sb.fields.business_amount, currency: sb.fields.currency }),
      JSON.stringify({ status: 'pending_review' }), submittedAt,
    ]);
    // 财务待审核通知
    run(`INSERT INTO notifications (id, user_id, business_id, type, title, message, is_read, created_at) VALUES (?,?,?,?,?,?,0,?)`, [
      uid('ntf'), users.financeId, bizId, 'business_submitted', '新提交的结汇业务待审核',
      `${owner.name} 提交了 ${sb.fields.contract_no}（${sb.fields.buyer_name}，${sb.fields.currency} ${sb.fields.business_amount}），请进入财务审核台。`, now,
    ]);
  }
}

export function seedAll({ force = false, quiet = false } = {}) {
  const existing = get('SELECT COUNT(*) AS n FROM users');
  if (existing.n > 0 && !force) return { seeded: false, reason: 'already_seeded' };
  const now = nowIso();
  const seed = readSeed();
  let result;
  tx(() => {
    if (force) resetDatabase();
    seedTemplatesAndProfiles(seed, now);
    seedTemplateFiles(now);
    const users = seedUsers(seed, now);
    seedBusinesses(seed, users, now);
    result = { seeded: true, users, businesses: seed.businesses.length };
  });
  if (!quiet) {
    console.log(`[seed] 已初始化 ${seed.businesses.length} 笔演示业务、4 名业务员、财务账号与管理员白名单`);
  }
  return result;
}

export function ensureSeeded() {
  const users = get('SELECT COUNT(*) AS n FROM users');
  if (users.n > 0) return { seeded: false };
  try {
    return seedAll({ force: false });
  } catch (err) {
    console.error('[seed] 自动初始化失败:', err.message);
    throw err;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const force = process.argv.includes('--force');
  try {
    const r = seedAll({ force });
    console.log(JSON.stringify(r, null, 2));
    process.exit(0);
  } catch (err) {
    console.error('种子初始化失败:', err.message);
    process.exit(1);
  }
}
