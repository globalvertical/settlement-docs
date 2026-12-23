export class ApiError extends Error {
  constructor(message, { status = 0, code = 'ERROR', data = null, fields = null } = {}) {
    super(message);
    this.status = status; this.code = code; this.data = data; this.fields = fields;
  }
}

export async function api(path, { method = 'GET', body, formData, signal } = {}) {
  const opts = { method, credentials: 'same-origin', headers: {}, signal };
  if (formData) {
    opts.body = formData;
  } else if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  let resp;
  try {
    resp = await fetch(path, opts);
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    throw new ApiError('网络连接失败，请确认后端服务正在运行', { code: 'NETWORK_ERROR' });
  }
  const ct = resp.headers.get('content-type') || '';
  let data = null;
  if (ct.includes('application/json')) {
    try { data = await resp.json(); } catch { data = null; }
  } else {
    const text = await resp.text().catch(() => '');
    try { data = JSON.parse(text); } catch { data = text; }
  }
  if (!resp.ok) {
    const err = data?.error || {};
    throw new ApiError(err.message || `请求失败（${resp.status}）`, {
      status: resp.status, code: err.code || 'ERROR', data, fields: err.fields || null,
    });
  }
  return data;
}

function filenameFromDisposition(header, fallback) {
  if (!header) return fallback;
  const m = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (m) { try { return decodeURIComponent(m[1]); } catch { return fallback; } }
  const m2 = /filename="?([^";]+)"?/i.exec(header);
  return m2 ? m2[1] : fallback;
}

export async function downloadFile(path, { fallbackName = 'download.bin', method = 'GET', body } = {}) {
  const opts = { method, credentials: 'same-origin', headers: {} };
  if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  let resp;
  try { resp = await fetch(path, opts); } catch { throw new ApiError('下载失败：网络错误', { code: 'NETWORK_ERROR' }); }
  if (!resp.ok) {
    let msg = `下载失败（${resp.status}）`;
    let code = 'DOWNLOAD_FAILED'; let data = null;
    try { data = await resp.json(); msg = data?.error?.message || msg; code = data?.error?.code || code; } catch { /* ignore */ }
    throw new ApiError(msg, { status: resp.status, code, data });
  }
  const blob = await resp.blob();
  const name = filenameFromDisposition(resp.headers.get('content-disposition'), fallbackName);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1500);
  return { name, blob };
}

export async function downloadJson(path, { fallbackName = 'download.json' } = {}) {
  const resp = await fetch(path, { credentials: 'same-origin' });
  if (!resp.ok) {
    let msg = `下载失败（${resp.status}）`;
    try { const j = await resp.json(); msg = j?.error?.message || msg; } catch { /* ignore */ }
    throw new ApiError(msg);
  }
  const blob = await resp.blob();
  const name = filenameFromDisposition(resp.headers.get('content-disposition'), fallbackName);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1500);
  return { name, blob };
}

export function jsonToBlobDownload(obj, fileName) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = fileName; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1500);
}

export function todayStr() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
export function fmtMoney(v, currency = 'USD') {
  const n = Number(v);
  if (!Number.isFinite(n)) return v ? String(v) : '—';
  const s = Math.abs(n) >= 1000 ? n.toLocaleString('en-US', { maximumFractionDigits: 2 }) : String(n);
  return `${currency} ${s}`;
}
export function fmtDateTime(s) {
  if (!s) return '—';
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return String(s);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
export function fmtDate(s) {
  if (!s) return '—';
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return String(s).slice(0, 10);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
export function normMoney(v) {
  const n = Number(String(v ?? '').replace(/,/g, '').replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) ? n : NaN;
}
export const ROLE_LABEL = { sales: '业务员', finance: '财务', admin: '管理员' };
export const STATUS_LABEL = { draft: '草稿', pending_review: '待财务审核', returned: '财务已打回', approved: '审核通过', voided: '已作废' };
export const DOC_META = {
  invoice: { label: '形式发票 PI', short: 'PI', icon: 'FileText' },
  contract: { label: '销售合同', short: '合同', icon: 'FileSignature' },
  commitment: { label: '承诺书', short: '承诺书', icon: 'BadgeCheck' },
  confirmation: { label: '款项性质确认书', short: '确认书', icon: 'ClipboardCheck' },
  bill_of_lading: { label: '提单', short: '提单', icon: 'Ship' },
  packing_list: { label: '装箱单', short: '装箱单', icon: 'Package' },
};
export const DOC_ORDER = ['invoice', 'contract', 'commitment', 'confirmation', 'bill_of_lading', 'packing_list'];
