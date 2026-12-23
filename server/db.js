import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import { DB_PATH } from './config.js';

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

export function all(sql, params = []) {
  return db.prepare(sql).all(...params);
}
export function get(sql, params = []) {
  return db.prepare(sql).get(...params);
}
export function run(sql, params = []) {
  return db.prepare(sql).run(...params);
}
export function exec(sql) {
  db.exec(sql);
}
export function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw err;
  }
}
export function parseJson(value, fallback = null) {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value === 'object') return value;
  try { return JSON.parse(value); } catch { return fallback; }
}
export function nowIso() { return new Date().toISOString(); }
export function normalizePhone(p) { return String(p || '').replace(/[^\d+]/g, ''); }
export function safeJsonStringify(obj) { return JSON.stringify(obj ?? null); }
export function columnExists(table, column) {
  return all(`PRAGMA table_info(${table})`).some((c) => c.name === column);
}
export function tableExists(table) {
  return Boolean(get(`SELECT name FROM sqlite_master WHERE type='table' AND name=?`, [table]));
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK(role IN ('sales','finance','admin')),
  name TEXT NOT NULL COLLATE NOCASE UNIQUE,
  phone TEXT UNIQUE,
  email TEXT COLLATE NOCASE UNIQUE,
  password_hash TEXT,
  owner_id TEXT UNIQUE,
  finance_username TEXT UNIQUE,
  github_username TEXT COLLATE NOCASE UNIQUE,
  github_id TEXT,
  avatar_url TEXT,
  github_nickname TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  failed_login_count INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  last_login_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  ip TEXT,
  user_agent TEXT,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS oauth_states (
  state TEXT PRIMARY KEY,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS finance_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  finance_user_id TEXT REFERENCES users(id),
  username TEXT NOT NULL,
  force_change_initial INTEGER NOT NULL DEFAULT 1,
  force_change INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS company_profiles (
  id TEXT PRIMARY KEY,
  entity TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  name_en TEXT NOT NULL,
  address TEXT NOT NULL,
  phone TEXT,
  default_salesperson TEXT,
  bank_name TEXT,
  bank_address TEXT,
  swift_code TEXT,
  cnaps TEXT,
  postcode TEXT,
  logo_path TEXT,
  logo_updated_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS templates (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  color TEXT NOT NULL,
  glyph TEXT,
  wording TEXT NOT NULL CHECK(wording IN ('company','personal')),
  collection_entity TEXT NOT NULL,
  is_reserved INTEGER NOT NULL DEFAULT 0,
  reserved_note TEXT,
  seller_name_en TEXT NOT NULL,
  seller_name_cn TEXT NOT NULL,
  seller_address TEXT NOT NULL,
  contract_account TEXT NOT NULL,
  invoice_account TEXT NOT NULL,
  bank_name TEXT,
  bank_address TEXT,
  swift_code TEXT,
  cnaps TEXT,
  postcode TEXT,
  confirmation_recipient TEXT,
  commitment_recipient TEXT,
  config TEXT NOT NULL DEFAULT '{}',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS template_files (
  id TEXT PRIMARY KEY,
  finance_template_id TEXT NOT NULL REFERENCES templates(id) ON DELETE CASCADE,
  doc_type TEXT NOT NULL,
  source_file_name TEXT NOT NULL,
  source_file_path TEXT,
  file_path TEXT NOT NULL,
  format TEXT NOT NULL,
  layout_version TEXT NOT NULL,
  placeholder_map TEXT NOT NULL DEFAULT '[]',
  is_active INTEGER NOT NULL DEFAULT 1,
  is_reserved INTEGER NOT NULL DEFAULT 0,
  is_inherited INTEGER NOT NULL DEFAULT 0,
  sha256 TEXT,
  uploaded_by TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tfiles_tpl_doc ON template_files(finance_template_id, doc_type);

CREATE TABLE IF NOT EXISTS template_bindings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  finance_template_id TEXT NOT NULL REFERENCES templates(id) ON DELETE CASCADE,
  doc_type TEXT NOT NULL,
  template_file_id TEXT NOT NULL REFERENCES template_files(id) ON DELETE CASCADE,
  is_active INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  UNIQUE(finance_template_id, doc_type)
);

CREATE TABLE IF NOT EXISTS template_versions (
  id TEXT PRIMARY KEY,
  template_file_id TEXT,
  finance_template_id TEXT NOT NULL,
  doc_type TEXT NOT NULL,
  layout_version TEXT,
  file_path TEXT,
  source_file_name TEXT,
  placeholder_map TEXT,
  snapshot_meta TEXT,
  change_type TEXT NOT NULL,
  created_by TEXT,
  created_by_name TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS businesses (
  id TEXT PRIMARY KEY,
  business_no TEXT NOT NULL UNIQUE,
  owner_id TEXT NOT NULL REFERENCES users(owner_id),
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','pending_review','returned','approved','voided')),
  finance_template_id TEXT NOT NULL REFERENCES templates(id),
  fields TEXT NOT NULL DEFAULT '{}',
  doc_overrides TEXT NOT NULL DEFAULT '{}',
  submitted_at TEXT,
  reviewed_at TEXT,
  reviewer_id TEXT,
  review_checklist TEXT NOT NULL DEFAULT '{}',
  return_reason TEXT,
  returned_at TEXT,
  returned_by TEXT,
  return_docs TEXT NOT NULL DEFAULT '[]',
  return_count INTEGER NOT NULL DEFAULT 0,
  void_reason TEXT,
  voided_at TEXT,
  voided_by TEXT,
  deleted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_biz_owner ON businesses(owner_id, status);
CREATE INDEX IF NOT EXISTS idx_biz_status ON businesses(status, submitted_at);

CREATE TABLE IF NOT EXISTS business_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  line_no INTEGER NOT NULL DEFAULT 1,
  marks TEXT,
  description TEXT,
  package_qty TEXT,
  gross_weight TEXT,
  net_weight TEXT,
  volume TEXT,
  quantity REAL,
  unit TEXT,
  unit_price REAL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_items_biz ON business_items(business_id);

CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  doc_type TEXT NOT NULL,
  current_version INTEGER NOT NULL DEFAULT 1,
  template_file_id TEXT,
  field_values TEXT NOT NULL DEFAULT '{}',
  snapshot_json TEXT NOT NULL DEFAULT '{}',
  rendered_pdf_path TEXT,
  rendered_meta TEXT,
  rendered_dir TEXT,
  rendered_template_file_id TEXT,
  rendered_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(business_id, doc_type)
);
CREATE INDEX IF NOT EXISTS idx_docs_biz ON documents(business_id);

CREATE TABLE IF NOT EXISTS document_versions (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL,
  doc_type TEXT NOT NULL,
  version_no INTEGER NOT NULL,
  field_values TEXT NOT NULL DEFAULT '{}',
  snapshot_json TEXT NOT NULL DEFAULT '{}',
  changed_fields TEXT NOT NULL DEFAULT '[]',
  change_type TEXT NOT NULL DEFAULT 'finance_edit',
  created_by TEXT,
  created_by_name TEXT,
  created_by_role TEXT,
  comment TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(document_id, version_no)
);
CREATE INDEX IF NOT EXISTS idx_versions_doc ON document_versions(document_id, version_no DESC);
CREATE INDEX IF NOT EXISTS idx_versions_biz ON document_versions(business_id);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL,
  amount REAL,
  currency TEXT,
  payment_date TEXT,
  payer_name TEXT,
  method TEXT,
  reference TEXT,
  note TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_payments_biz ON payments(business_id);

CREATE TABLE IF NOT EXISTS attachments (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'payment_slip',
  file_name TEXT NOT NULL,
  storage_path TEXT NOT NULL,
  mime_type TEXT,
  size_bytes INTEGER,
  meta TEXT NOT NULL DEFAULT '{}',
  uploaded_by TEXT,
  uploaded_by_name TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_attach_biz ON attachments(business_id);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  owner_id TEXT,
  business_id TEXT,
  actor_id TEXT,
  actor_name TEXT,
  actor_role TEXT,
  action TEXT NOT NULL,
  target_type TEXT,
  target_id TEXT,
  detail TEXT NOT NULL DEFAULT '{}',
  before_json TEXT,
  after_json TEXT,
  ip TEXT,
  user_agent TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_owner ON audit_logs(owner_id, created_at);
CREATE INDEX IF NOT EXISTS idx_audit_biz ON audit_logs(business_id, created_at);
CREATE INDEX IF NOT EXISTS idx_audit_action ON audit_logs(action, created_at);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  business_id TEXT,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_id, is_read, created_at);

CREATE TABLE IF NOT EXISTS exports (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'full_zip',
  file_name TEXT NOT NULL,
  file_path TEXT NOT NULL,
  sha256 TEXT,
  size_bytes INTEGER,
  version_map TEXT NOT NULL DEFAULT '{}',
  exported_by TEXT,
  exported_by_name TEXT,
  exported_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_exports_biz ON exports(business_id, exported_at DESC);
`;

let initialized = false;
export function ensureSchema() {
  if (initialized) return;
  db.exec(SCHEMA);
  initialized = true;
}
ensureSchema();

export function migrate() {
  // 兼容旧库的轻量迁移
  const cols = [
    ['businesses', 'review_checklist', "TEXT NOT NULL DEFAULT '{}'"],
    ['businesses', 'deleted_at', 'TEXT'],
    ['businesses', 'return_reason', 'TEXT'],
    ['businesses', 'returned_at', 'TEXT'],
    ['businesses', 'returned_by', 'TEXT'],
    ['businesses', 'return_docs', "TEXT NOT NULL DEFAULT '[]'"],
    ['businesses', 'return_count', 'INTEGER NOT NULL DEFAULT 0'],
    ['documents', 'rendered_template_file_id', 'TEXT'],
  ];
  for (const [table, col, def] of cols) {
    if (tableExists(table) && !columnExists(table, col)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
    }
  }
  // 旧库的 businesses.status CHECK 约束不含 returned；SQLite 不支持修改 CHECK，
  // 因此对旧表做一次保持数据/外键关联的重建。新库直接带 returned，无需重建。
  if (tableExists('businesses')) {
    const row = get("SELECT sql FROM sqlite_master WHERE type='table' AND name='businesses'");
    if (row?.sql && !row.sql.includes("'returned'")) rebuildBusinessesForReturned();
  }
}

function rebuildBusinessesForReturned() {
  db.exec('PRAGMA foreign_keys = OFF');
  try {
    db.exec('BEGIN IMMEDIATE');
    db.exec(`
      CREATE TABLE businesses_new (
        id TEXT PRIMARY KEY,
        business_no TEXT NOT NULL UNIQUE,
        owner_id TEXT NOT NULL REFERENCES users(owner_id),
        status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','pending_review','returned','approved','voided')),
        finance_template_id TEXT NOT NULL REFERENCES templates(id),
        fields TEXT NOT NULL DEFAULT '{}',
        doc_overrides TEXT NOT NULL DEFAULT '{}',
        submitted_at TEXT,
        reviewed_at TEXT,
        reviewer_id TEXT,
        review_checklist TEXT NOT NULL DEFAULT '{}',
        return_reason TEXT,
        returned_at TEXT,
        returned_by TEXT,
        return_docs TEXT NOT NULL DEFAULT '[]',
        return_count INTEGER NOT NULL DEFAULT 0,
        void_reason TEXT,
        voided_at TEXT,
        voided_by TEXT,
        deleted_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
    const oldCols = all('PRAGMA table_info(businesses)').map((c) => c.name);
    const newCols = [
      'id', 'business_no', 'owner_id', 'status', 'finance_template_id', 'fields', 'doc_overrides', 'submitted_at',
      'reviewed_at', 'reviewer_id', 'review_checklist', 'return_reason', 'returned_at', 'returned_by', 'return_docs',
      'return_count', 'void_reason', 'voided_at', 'voided_by', 'deleted_at', 'created_at', 'updated_at',
    ].filter((c) => oldCols.includes(c));
    const list = newCols.map((c) => `"${c}"`).join(', ');
    db.exec(`INSERT INTO businesses_new (${list}) SELECT ${list} FROM businesses`);
    db.exec('DROP TABLE businesses');
    db.exec('ALTER TABLE businesses_new RENAME TO businesses');
    db.exec('CREATE INDEX IF NOT EXISTS idx_biz_owner ON businesses(owner_id, status)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_biz_status ON businesses(status, submitted_at)');
    db.exec('COMMIT');
    const fkErrors = all('PRAGMA foreign_key_check');
    if (fkErrors.length) console.warn('[migrate] businesses rebuild foreign_key_check:', fkErrors.length);
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw e;
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
}
migrate();
