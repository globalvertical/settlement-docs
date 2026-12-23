import { get, all, run, parseJson, nowIso } from '../db.js';
import { validateBusiness } from '../validators.js';
import { DOC_TYPES, DOC_LABELS, getTemplateById, documentSummaries, DOC_FILE_LABELS } from '../template-engine.js';
import { fmtNum } from '../context.js';

export const BASE_FIELD_DEFAULTS = {
  finance_template: '', contract_no: '', bl_no: '', invoice_no: '', contract_date: '', invoice_date: '',
  bill_issue_date: '', shipment_date: '', issue_date: '', payment_date: '', pol: '', pod: '', vessel_voyage: '',
  marks: 'N/M', goods_description: '', package_qty: '', gross_weight: '', net_weight: '', volume: '',
  currency: 'USD', freight_amount: '', business_amount: '', received_amount: '',
  buyer_name: '', buyer_address: '', buyer_phone: '', buyer_contact: '', responsible_person: '', buyer_is_person: 0,
  payer_name: '', country_cn: '澳大利亚', country_en: 'Australia', destination_label: 'AUS',
  sales_name: '', sales_name_en: '', sales_phone: '', sales_id_no: '', confirmation_counterparty: '',
  confirmation_recipient: '', commitment_recipient: '', final_receipt_account: '', confirm_check_yes: 1, confirmation_note: '',
};

const STRING_FIELDS = Object.keys(BASE_FIELD_DEFAULTS).filter((k) => !['buyer_is_person', 'confirm_check_yes', 'freight_amount', 'business_amount', 'received_amount'].includes(k));
const NUMBER_FIELDS = ['freight_amount', 'business_amount', 'received_amount'];

export function httpError(status, code, message, extra = {}) {
  const err = new Error(message);
  err.status = status; err.code = code; err.extra = extra;
  return err;
}
export function asyncH(fn) {
  return (req, res, next) => { Promise.resolve(fn(req, res, next)).catch(next); };
}
export function sendErr(res, status, code, message, extra = {}) {
  return res.status(status).json({ error: { code, message, ...extra } });
}

export function cleanFields(input, template, ownerUser) {
  const f = { ...BASE_FIELD_DEFAULTS };
  const src = input && typeof input === 'object' ? input : {};
  for (const k of STRING_FIELDS) {
    if (src[k] !== undefined) f[k] = src[k] === null ? '' : String(src[k]).trim();
  }
  for (const k of NUMBER_FIELDS) {
    if (src[k] !== undefined) {
      if (src[k] === '' || src[k] === null) f[k] = '';
      else {
        const n = Number(String(src[k]).replace(/,/g, ''));
        f[k] = Number.isFinite(n) ? n : '';
      }
    }
  }
  f.buyer_is_person = Number(src.buyer_is_person !== undefined ? src.buyer_is_person : f.buyer_is_person) ? 1 : 0;
  f.confirm_check_yes = String(src.confirm_check_yes !== undefined ? src.confirm_check_yes : f.confirm_check_yes) === '0' || src.confirm_check_yes === false ? 0 : 1;
  if (template) {
    f.finance_template = template.code;
    if (!f.confirmation_recipient) f.confirmation_recipient = template.confirmation_recipient || '';
    if (!f.commitment_recipient) f.commitment_recipient = template.commitment_recipient || '';
  }
  if (ownerUser) {
    if (!f.sales_name) f.sales_name = ownerUser.name || '';
    if (!f.sales_name_en) f.sales_name_en = ownerUser.name || '';
    if (!f.sales_phone) f.sales_phone = ownerUser.phone || '';
    if (!f.sales_id_no) f.sales_id_no = ownerUser.sales_id_no || '';
  } else {
    if (!f.sales_name_en) f.sales_name_en = f.sales_name;
  }
  if (!f.payer_name) f.payer_name = f.buyer_name;
  if (!f.responsible_person) f.responsible_person = f.buyer_contact;
  if (!f.bl_no) f.bl_no = f.contract_no;
  if (!f.invoice_no) f.invoice_no = f.contract_no;
  if (!f.confirmation_recipient && template) f.confirmation_recipient = template.confirmation_recipient || '';
  if (!f.commitment_recipient && template) f.commitment_recipient = template.commitment_recipient || '';
  return f;
}

export function cleanItems(input) {
  const arr = Array.isArray(input) && input.length ? input : [{ line_no: 1 }];
  return arr.slice(0, 100).map((it, idx) => ({
    line_no: idx + 1,
    marks: String(it?.marks ?? '').slice(0, 120),
    description: String(it?.description ?? '').slice(0, 500),
    package_qty: String(it?.package_qty ?? '').slice(0, 80),
    gross_weight: String(it?.gross_weight ?? '').slice(0, 80),
    net_weight: String(it?.net_weight ?? '').slice(0, 80),
    volume: String(it?.volume ?? '').slice(0, 80),
    quantity: it?.quantity === '' || it?.quantity === null || it?.quantity === undefined || !Number.isFinite(Number(it.quantity)) ? null : Number(it.quantity),
    unit: String(it?.unit ?? '').slice(0, 30),
    unit_price: it?.unit_price === '' || it?.unit_price === null || it?.unit_price === undefined || !Number.isFinite(Number(it.unit_price)) ? null : Number(it.unit_price),
  }));
}

export function replaceItems(businessId, items, now) {
  run('DELETE FROM business_items WHERE business_id = ?', [businessId]);
  for (const it of items) {
    run(`INSERT INTO business_items (business_id, line_no, marks, description, package_qty, gross_weight, net_weight, volume, quantity, unit, unit_price, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, [businessId, it.line_no, it.marks, it.description, it.package_qty, it.gross_weight, it.net_weight, it.volume, it.quantity, it.unit, it.unit_price, now]);
  }
}

export function upsertPaymentFromFields(businessId, ownerId, fields, actor) {
  const existing = get('SELECT * FROM payments WHERE business_id = ? ORDER BY created_at LIMIT 1', [businessId]);
  const amount = fields.received_amount === '' ? null : Number(fields.received_amount);
  const now = nowIso();
  const vals = [amount, fields.currency || 'USD', fields.payment_date || null, fields.payer_name || fields.buyer_name || '', 'T/T', existing?.reference || '', existing?.note || ''];
  if (existing) {
    run('UPDATE payments SET amount=?, currency=?, payment_date=?, payer_name=?, method=?, reference=?, note=?, updated_at=? WHERE id=?', [...vals, now, existing.id]);
  } else if (amount !== null && amount !== undefined && fields.payment_date) {
    run(`INSERT INTO payments (id, business_id, owner_id, amount, currency, payment_date, payer_name, method, reference, note, created_by, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, [`pay_${businessId.slice(-8)}_${Math.random().toString(16).slice(2, 8)}`, businessId, ownerId, amount, fields.currency || 'USD', fields.payment_date || null, fields.payer_name || fields.buyer_name || '', 'T/T', '', '', actor?.id || null, now, now]);
  }
}

export function businessOwner(business) {
  return get("SELECT * FROM users WHERE owner_id = ? AND role = 'sales'", [business.owner_id]);
}

export function latestExport(businessId) {
  return get("SELECT * FROM exports WHERE business_id = ? AND kind = 'full_zip' ORDER BY exported_at DESC LIMIT 1", [businessId]);
}

export function statusLabel(status) {
  return { draft: '草稿', pending_review: '待财务审核', returned: '财务已打回', approved: '审核通过', voided: '已作废' }[status] || status;
}

export function versionTotal(businessId) {
  return get('SELECT COALESCE(SUM(current_version),0) AS n FROM documents WHERE business_id = ?', [businessId]).n;
}

export function businessSummary(b, { withValidation = true } = {}) {
  const f = parseJson(b.fields, {});
  const tpl = getTemplateById(b.finance_template_id) || {};
  const owner = businessOwner(b);
  const exp = latestExport(b.id);
  const summary = {
    id: b.id, business_no: b.business_no, status: b.status, status_label: statusLabel(b.status),
    contract_no: f.contract_no || '', invoice_no: f.invoice_no || '', bl_no: f.bl_no || '',
    buyer_name: f.buyer_name || '', buyer_phone: f.buyer_phone || '', buyer_address: f.buyer_address || '',
    amount: f.business_amount, currency: f.currency || 'USD', received_amount: f.received_amount,
    payment_date: f.payment_date || '', payer_name: f.payer_name || '',
    finance_template: tpl.code || f.finance_template || '', template_name: tpl.name || '', template_color: tpl.color || '#334155',
    template_wording: tpl.wording || '', template_glyph: tpl.glyph || '', is_reserved: Boolean(tpl.is_reserved),
    doc_count: 6,
    owner_id: b.owner_id, owner_name: owner?.name || '', owner_phone: owner?.phone || '', owner_email: owner?.email || '',
    submitted_at: b.submitted_at, reviewed_at: b.reviewed_at, created_at: b.created_at, updated_at: b.updated_at,
    return_reason: b.return_reason || '', returned_at: b.returned_at || '',
    returned_by: b.returned_by || '', returned_by_name: b.returned_by ? (get('SELECT name FROM users WHERE id = ?', [b.returned_by])?.name || '') : '',
    return_docs: parseJson(b.return_docs, []), return_count: b.return_count || 0,
    void_reason: b.void_reason || '', voided_at: b.voided_at || '', business_no_display: b.business_no,
    export_file_name: exp?.file_name || null, export_at: exp?.exported_at || null,
    versions: versionTotal(b.id),
    checklist: parseJson(b.review_checklist, {}),
  };
  if (withValidation) {
    try {
      const r = validateBusiness(b.id);
      summary.blockers = r.blockers; summary.warnings = r.warnings; summary.issues = r.issues;
    } catch (e) { summary.blockers = 0; summary.warnings = 0; summary.issues = []; }
  }
  return summary;
}

export function businessDetail(b) {
  const f = parseJson(b.fields, {});
  const items = all('SELECT * FROM business_items WHERE business_id = ? ORDER BY line_no, id', [b.id]);
  const payments = all('SELECT * FROM payments WHERE business_id = ? ORDER BY created_at', [b.id]);
  const attachments = all('SELECT id, kind, file_name, mime_type, size_bytes, meta, uploaded_by_name, created_at FROM attachments WHERE business_id = ? ORDER BY created_at', [b.id]);
  const owner = businessOwner(b);
  const tpl = getTemplateById(b.finance_template_id);
  const exp = latestExport(b.id);
  const base = businessSummary(b);
  return {
    ...base,
    fields: f,
    doc_overrides: parseJson(b.doc_overrides, {}),
    items,
    payments,
    attachments: attachments.map((a) => ({ ...a, meta: parseJson(a.meta, {}), url: `/api/attachments/${a.id}/file` })),
    documents: documentSummaries(b.id),
    latest_export: exp ? { ...exp, version_map: parseJson(exp.version_map, {}), url: `/api/exports/${exp.id}/file` } : null,
    template: tpl,
    owner: owner ? { name: owner.name, phone: owner.phone, email: owner.email } : null,
  };
}

export function docFileBaseName(business, template, docType, version) {
  const f = parseJson(business.fields, {});
  const contractNo = String(f.contract_no || business.business_no || 'NO').replace(/[\\/:*?"<>|\s]+/g, '_');
  const amount = `${fmtNum(f.business_amount ?? '')}${f.currency || 'USD'}`;
  return `${contractNo}_${DOC_FILE_LABELS[docType] || DOC_LABELS[docType] || docType}_${amount}_v${version}`;
}

export function zipBaseName(business, template) {
  const f = parseJson(business.fields, {});
  const owner = businessOwner(business);
  const clean = (s) => String(s || '').replace(/[\\/:*?"<>|\s]+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
  const date = (f.issue_date || new Date().toISOString().slice(0, 10)).replace(/-/g, '');
  return `结汇单证_${clean(owner?.name || '业务员')}_${clean(f.buyer_name || '客户')}_${clean(f.contract_no || business.business_no)}_${date}.zip`;
}
