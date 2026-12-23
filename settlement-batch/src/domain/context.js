import { FAMILIES, TEMPLATE_BY_CODE } from './schema.js';

export function fmtNum(value) {
  if (value === null || value === undefined || value === '') return '';
  const num = Number(value);
  if (!Number.isFinite(num)) return String(value);
  let s = String(Math.round(num * 1_000_000) / 1_000_000);
  if (s.includes('e')) s = num.toFixed(2);
  return s;
}

export function compactText(value) {
  return String(value ?? '').replace(/\s+/g, '');
}

export function dateParts(value) {
  const m = String(value || '').match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (!m) return null;
  return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
}

export function dateSlash(value) {
  const p = dateParts(value);
  return p ? `${p.y}/${p.m}/${p.d}` : String(value || '');
}

export function dateDot(value) {
  const p = dateParts(value);
  return p ? `${p.y}.${p.m}.${p.d}` : String(value || '');
}

export function dateCnShort(value) {
  const p = dateParts(value);
  return p ? `${p.m}月${p.d}日` : String(value || '');
}

export function dateCnYmd(value) {
  const p = dateParts(value);
  return p ? `${p.y}年${p.m}月${p.d}日` : String(value || '');
}

export function dateCnYmdSpaced(value) {
  const p = dateParts(value);
  return p ? `${p.y} 年 ${p.m} 月 ${p.d} 日` : String(value || '');
}

export function dateCnSignature(value) {
  const p = dateParts(value);
  return p ? `${p.y} 年${p.m} 月${p.d} 日` : String(value || '');
}

/**
 * Build the full {{token}} context for one order.
 * Seller / bank / account values are ALWAYS derived from the built-in template
 * selected by the row's 收款抬头 — never from free-text spreadsheet cells.
 */
export function buildContext(row) {
  const tpl = TEMPLATE_BY_CODE[row.templateCode];
  if (!tpl) return null;
  const fam = FAMILIES[tpl.family];
  const buyerName = row.buyer_name || '';
  const buyerContact = row.buyer_contact || buyerName;
  const responsible = row.responsible_person || buyerContact || buyerName;
  const payer = row.payer_name || buyerName;
  const counterparty = row.confirmation_counterparty || buyerName;
  const amount = fmtNum(row.business_amount);
  const received = fmtNum(row.received_amount);
  const currency = row.currency || 'USD';
  const isConsistent = row.confirm_check !== '不一致';
  const finalDestination = row.bl_final_destination || row.pod || '';

  return {
    // Reference / metadata
    template_code: tpl.code,
    template_name: tpl.name,
    template_short: tpl.short,
    template_family: tpl.family,
    template_wording: tpl.wording,
    buyer_is_person_text: row.buyer_is_person === '个人' ? '个人' : '公司',

    // Document numbers & dates
    contract_no: row.contract_no || '',
    invoice_no: row.invoice_no || row.contract_no || '',
    bl_no: row.bl_no || row.contract_no || '',
    contract_date: row.contract_date || '',
    invoice_date: row.invoice_date || '',
    shipment_date: row.shipment_date || '',
    bill_issue_date: row.bill_issue_date || '',
    payment_date: row.payment_date || '',
    issue_date: row.issue_date || '',
    contract_date_slash: dateSlash(row.contract_date),
    contract_date_dot: dateDot(row.contract_date),
    invoice_date_slash: dateSlash(row.invoice_date),
    bill_issue_date_dash: row.bill_issue_date || '',
    packing_date_slash: dateSlash(row.invoice_date),
    payment_date_cn: dateCnShort(row.payment_date),
    payment_date_ymd_cn: dateCnYmd(row.payment_date),
    payment_date_ymd_spaced_cn: dateCnYmdSpaced(row.payment_date),
    issue_date_cn: dateCnSignature(row.issue_date),
    issue_date_plain_cn: dateCnYmd(row.issue_date),

    // Cargo & transport
    pol: row.pol || '',
    pod: row.pod || '',
    bl_final_destination: finalDestination,
    vessel_voyage: row.vessel_voyage || '',
    marks: row.marks || 'N/M',
    goods_description: row.goods_description || '',
    package_qty: row.package_qty || '',
    gross_weight: row.gross_weight || '',
    net_weight: row.net_weight || '',
    volume: row.volume || '',
    compact_package_qty: compactText(row.package_qty),
    compact_gross_weight: compactText(row.gross_weight),
    compact_net_weight: compactText(row.net_weight),
    compact_volume: compactText(row.volume),
    bl_package_qty: compactText(row.package_qty),
    bl_gross_weight: compactText(row.gross_weight),
    bl_volume: compactText(row.volume),
    packing_package_qty: compactText(row.package_qty),
    packing_gross_weight: compactText(row.gross_weight),
    packing_net_weight: compactText(row.net_weight),
    packing_volume: compactText(row.volume),
    packing_pol: row.pol || '',
    packing_pod_upper: String(row.pod || '').toUpperCase(),

    // Amounts
    currency,
    business_amount: amount,
    freight_amount: amount,
    received_amount: received,
    contract_total: amount,
    invoice_amount: amount,
    received_currency_amount: `${currency}${received}`,
    confirmation_invoice_amount: `${currency}${amount}`,

    // Customer
    buyer_name: buyerName,
    buyer_address: row.buyer_address || '',
    buyer_phone: row.buyer_phone || '',
    buyer_contact: buyerContact,
    responsible_person: responsible,
    payer_name: payer,
    buyer_country_cn: row.country_cn || '',
    buyer_country_en: row.country_en || '',
    country_cn: row.country_cn || '',
    country_en: row.country_en || '',
    destination_label: row.destination_label || '',

    // Salesperson
    sales_name: row.sales_name || '',
    sales_name_en: row.sales_name_en || row.sales_name || '',
    sales_phone: row.sales_phone || '',
    sales_id_no: row.sales_id_no || '',

    // Seller / bank — exclusively from the resolved template
    seller_name_en: fam.seller_name_en,
    seller_name_cn: fam.seller_name_cn,
    seller_address: fam.seller_address,
    seller_phone: row.sales_phone || '',
    account_name: fam.seller_name_en,
    contract_account_no: fam.contract_account,
    invoice_account_name: fam.seller_name_en, // reference typo corrected on purpose
    invoice_account_no: fam.invoice_account,
    invoice_swift: fam.swift_code,
    invoice_bank_name: fam.bank_name,
    invoice_bank_address: fam.bank_address,
    bank_name: fam.bank_name,
    bank_address: fam.bank_address,
    swift_code: fam.swift_code,
    cnaps: fam.cnaps,
    postcode: fam.postcode,

    // Confirmation / commitment
    confirm_recipient: fam.confirmation_recipient,
    commitment_recipient: fam.commitment_recipient,
    confirmation_counterparty: counterparty,
    check_yes: isConsistent ? '☑' : '□',
    check_no: isConsistent ? '□' : '☑',
    confirmation_note: row.confirmation_note || '',
    confirm_consistent: isConsistent,
  };
}

export function validateContextIdentity(ctx) {
  if (!ctx) return ['无法解析收款抬头模板'];
  const tpl = TEMPLATE_BY_CODE[ctx.template_code];
  const fam = FAMILIES[tpl.family];
  const issues = [];
  if (ctx.seller_name_en !== fam.seller_name_en) issues.push('卖方英文抬头与模板不一致');
  if (ctx.seller_name_cn !== fam.seller_name_cn) issues.push('卖方中文抬头与模板不一致');
  if (ctx.contract_account_no !== fam.contract_account) issues.push('合同收款账号与模板不一致');
  if (ctx.invoice_account_no !== fam.invoice_account) issues.push('发票收款账号与模板不一致');
  if (ctx.invoice_account_name !== fam.seller_name_en) issues.push('发票账户名与卖方抬头不一致');
  if (ctx.account_name !== fam.seller_name_en) issues.push('合同账户名与卖方抬头不一致');
  return issues;
}
