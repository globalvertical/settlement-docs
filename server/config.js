import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
export const ROOT = path.resolve(path.dirname(__filename), '..');
dotenv.config({ path: path.join(ROOT, '.env') });

export const NODE_ENV = process.env.NODE_ENV || 'development';
export const IS_PROD = NODE_ENV === 'production';
export const PORT = Number(process.env.PORT || 4173);
export const HOST = process.env.HOST || '127.0.0.1';
export const APP_ORIGIN = (process.env.APP_ORIGIN || `http://127.0.0.1:${PORT}`).replace(/\/$/, '');
export const COOKIE_SECURE = String(process.env.COOKIE_SECURE || '').toLowerCase() === 'true' || (process.env.COOKIE_SECURE === 'auto' && APP_ORIGIN.startsWith('https://'));

export const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));
export const DB_PATH = path.join(DATA_DIR, 'settlement.sqlite');
export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
export const SLIP_DIR = path.join(UPLOAD_DIR, 'slips');
export const LOGO_DIR = path.join(UPLOAD_DIR, 'logos');
export const ATTACHMENT_DIR = path.join(UPLOAD_DIR, 'attachments');
export const TEMPLATE_DIR = path.join(DATA_DIR, 'templates');
export const TEMPLATE_UPLOAD_DIR = path.join(TEMPLATE_DIR, 'custom');
export const EXPORT_DIR = path.join(DATA_DIR, 'exports');
export const WORK_DIR = path.join(DATA_DIR, 'work');
export const PREVIEW_DIR = path.join(DATA_DIR, 'previews');
export const SCRIPT_DIR = path.join(ROOT, 'server', 'scripts');
export const WEB_DIST = path.join(ROOT, 'web', 'dist');
export const SEED_FILE = path.join(ROOT, 'seeds', 'businesses.json');

for (const dir of [DATA_DIR, UPLOAD_DIR, SLIP_DIR, LOGO_DIR, ATTACHMENT_DIR, TEMPLATE_DIR, TEMPLATE_UPLOAD_DIR, EXPORT_DIR, WORK_DIR, PREVIEW_DIR]) {
  fs.mkdirSync(dir, { recursive: true });
}

export const PYTHON_BIN = process.env.PYTHON_BIN || (process.platform === 'win32' ? 'python' : 'python3');
export const POWERSHELL_BIN = process.env.POWERSHELL_BIN || (process.platform === 'win32' ? 'powershell.exe' : 'pwsh');
export const FINANCE_USERNAME = 'Finance Department';
export const ADMIN_GITHUB_WHITELIST = (process.env.ADMIN_GITHUB_USERNAMES || 'globalvertical')
  .split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
export const FINANCE_FORCE_CHANGE = String(process.env.FINANCE_FORCE_CHANGE_ON_FIRST_LOGIN || 'true').toLowerCase() !== 'false';
export const GITHUB_CLIENT_ID = process.env.GITHUB_CLIENT_ID || '';
export const GITHUB_CLIENT_SECRET = process.env.GITHUB_CLIENT_SECRET || '';
export const GITHUB_CALLBACK_URL = process.env.GITHUB_CALLBACK_URL || `${APP_ORIGIN}/api/auth/github/callback`;
export const GITHUB_OAUTH_CONFIGURED = Boolean(GITHUB_CLIENT_ID && GITHUB_CLIENT_SECRET);
export const DEMO_USER_PASSWORD = process.env.DEMO_USER_PASSWORD || '';
export const FINANCE_INITIAL_PASSWORD = process.env.FINANCE_INITIAL_PASSWORD || '';

export const DOC_TYPES = ['invoice', 'contract', 'commitment', 'confirmation', 'bill_of_lading', 'packing_list'];
export const DOC_LABELS = {
  invoice: '形式发票 PI',
  contract: '销售合同',
  commitment: '承诺书',
  confirmation: '款项性质确认书',
  bill_of_lading: '提单',
  packing_list: '装箱单',
  pi: '形式发票 PI',
  bl: '提单',
  pl: '装箱单',
};
export const DOC_FILE_LABELS = {
  invoice: '形式发票PI',
  contract: '销售合同',
  commitment: '承诺书',
  confirmation: '款项性质确认书',
  bill_of_lading: '提单',
  packing_list: '装箱单',
};
export const DOC_SHORT = {
  invoice: 'PI', contract: '合同', commitment: '承诺书', confirmation: '确认书', bill_of_lading: '提单', packing_list: '装箱单',
};
export const TEMPLATE_CODES = ['zaoyi_company', 'zaoyi_personal', 'global_personal', 'global_company'];
export const CURRENCY_SYMBOL = { USD: 'USD', EUR: 'EUR', CNY: 'CNY', AUD: 'AUD', GBP: 'GBP', HKD: 'HKD' };
export const SESSION_TTL_MS = 7 * 24 * 3600 * 1000;
export const MAX_LOGIN_FAILURES = 5;
export const LOCK_MINUTES = 15;
