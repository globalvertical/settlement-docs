import {
  FAMILIES, TEMPLATE_BY_CODE, CNY_CONFIG, normalizeCurrency, isCnyCurrency, cnyBopCodeForMode,
  resolveCountry,
} from './schema.js';
import { invoiceAttnName } from './english.js';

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

export function fmtMoney2(value) {
  if (value === null || value === undefined || value === '') return '';
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value);
  return n.toFixed(2);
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

/** Today's local calendar date in YYYY-MM-DD (used for the commitment date). */
export function localISODate(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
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
  // Invoice ATTN and the commitment letter MUST use the same person (K 负责人).
  const responsible = invoiceAttnName(row.responsible_person || row.buyer_contact || buyerName);
  const payer = row.payer_name || buyerName;
  const counterparty = row.confirmation_counterparty || buyerName;
  // Chinese yuan receipts follow the user's own documents, which write RMB.
  const normalizedCurrency = normalizeCurrency(row.currency || 'USD');
  const currency = isCnyCurrency(normalizedCurrency) ? 'RMB' : normalizedCurrency;
  const isConsistent = row.confirm_check !== '不一致';
  const finalDestination = row.bl_final_destination || row.pod || '';
  const transportMode = row.transport_mode === '空运'
    ? '空运'
    : (row.transport_mode === '海运' ? '海运' : (CNY_CONFIG.default_transport_mode || '海运'));
  // Chinese goods names are never allowed on the English contract/invoice:
  // the supplemental English description wins when supplied.
  const goodsDescription = row.goods_description_en || row.goods_description || '';
  // The commitment date is the upload/processing date (not the confirmation
  // issue date); a stored process_date keeps it stable for a saved batch.
  const processDate = row.process_date || localISODate();
  const leadingNumber = (value) => {
    const m = String(value ?? '').replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
    return m ? m[0] : '';
  };
  const airPieces = leadingNumber(row.package_qty) || String(row.package_qty || '');
  const airGross = leadingNumber(row.gross_weight) || String(row.gross_weight || '');
  const airDeparture = String(row.pol || '').split(',')[0].trim();
  const airNature = compactText(row.volume);

  // A country can be supplied as 中文/English/ISO code/alias; all three
  // document-level country tokens are then derived consistently.
  const countryEntry = resolveCountry(row.country || row.country_cn || row.destination_label || row.country_en);
  const countryCn = countryEntry?.cn || row.country_cn || row.country || '';
  const countryEn = countryEntry?.en || row.country_en || '';
  const destinationLabel = countryEntry?.code || row.destination_label || '';
  const airRouting = destinationLabel ? `CN-${destinationLabel}` : '';

  // Canonical receipts: a single text field in older data is treated as one payment.
  // `amount` is the net bank-slip amount (fees excluded); `fee` is the handling
  // fee that makes the contract/commitment amount:
  //   不含手续费 = amount, 含手续费 = amount + fee.
  let payments = Array.isArray(row.payments) ? row.payments : [];
  if (!payments.length && (row.payment_date || (row.received_amount !== '' && row.received_amount !== null && row.received_amount !== undefined))) {
    payments = [{ date: row.payment_date || '', amount: row.received_amount ?? '', fee: row.first_payment_fee || 0 }];
  }
  payments = payments
    .filter((p) => p && (String(p.date || '').trim() !== '' || (p.amount !== '' && p.amount !== null && p.amount !== undefined)))
    .map((p) => ({
      date: String(p.date || ''),
      amount: Number.isFinite(Number(p.amount)) ? Number(p.amount) : 0,
      fee: Number.isFinite(Number(p.fee)) ? Number(p.fee) : 0,
    }));
  const netTotalNumber = Math.round(payments.reduce((s, p) => s + (Number(p.amount) || 0), 0) * 1_000_000) / 1_000_000;
  const feeTotalNumber = Math.round(payments.reduce((s, p) => s + (Number(p.fee) || 0), 0) * 1_000_000) / 1_000_000;
  const grossTotalNumber = Math.round((netTotalNumber + feeTotalNumber) * 1_000_000) / 1_000_000;
  const received = fmtNum(netTotalNumber);
  const receivedGross = fmtNum(grossTotalNumber);
  const feeText = fmtNum(feeTotalNumber);
  const firstPaymentDate = payments[0]?.date || row.payment_date || '';
  const paymentEntries = payments.map((p) => {
    const gross = Math.round((Number(p.amount) + Number(p.fee)) * 1_000_000) / 1_000_000;
    return {
      date: p.date,
      amount: p.amount,
      fee: p.fee,
      gross,
      date_cn: dateCnShort(p.date),
      date_cn_ymd: dateCnYmd(p.date),
      amount_text: `${currency}${fmtNum(p.amount)}`,
      net_text: `${currency}${fmtNum(p.amount)}`,
      gross_text: `${currency}${fmtNum(gross)}`,
      fee_text: `${currency}${fmtNum(p.fee)}`,
    };
  });
  const paymentDetailText = paymentEntries
    .map((p) => `${p.date_cn_ymd} ${p.amount_text}`)
    .join('；');
  const paymentDetailGrossText = paymentEntries
    .map((p) => `${p.date_cn_ymd} ${p.gross_text}`)
    .join('；');
  const paymentCount = paymentEntries.length;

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
    payment_date: firstPaymentDate,
    issue_date: row.issue_date || '',
    contract_date_slash: dateSlash(row.contract_date),
    contract_date_dot: dateDot(row.contract_date),
    invoice_date_slash: dateSlash(row.invoice_date),
    bill_issue_date_dash: row.bill_issue_date || '',
    packing_date_slash: dateSlash(row.invoice_date),
    payment_date_cn: dateCnShort(firstPaymentDate),
    payment_date_ymd_cn: dateCnYmd(firstPaymentDate),
    payment_date_ymd_spaced_cn: dateCnYmdSpaced(firstPaymentDate),
    issue_date_cn: dateCnSignature(row.issue_date),
    issue_date_plain_cn: dateCnYmd(row.issue_date),
    // Commitment signature date = upload / processing day, not 出具日期.
    commitment_date: processDate,
    commitment_date_cn: dateCnSignature(processDate),
    commitment_date_plain_cn: dateCnYmd(processDate),

    // Receipts (same customer may pay several times for one order)
    payment_entries: paymentEntries,
    payment_count: paymentCount,
    payment_total: netTotalNumber,
    payment_net_total: netTotalNumber,
    payment_fee_total: feeTotalNumber,
    payment_gross_total: grossTotalNumber,
    payment_total_text: `${currency}${received}`,
    payment_net_text: `${currency}${received}`,
    payment_fee_text: `${currency}${feeText}`,
    payment_gross_text: `${currency}${receivedGross}`,
    payment_detail_text: paymentDetailText,
    payment_detail_gross_text: paymentDetailGrossText,

    // Air Waybill mapping (reference 51USD 空运提单.xls)
    air_agent_city: 'CHANGSHA',
    air_departure: airDeparture,
    air_routing: airRouting,
    air_destination: row.pod || '',
    air_pieces: airPieces,
    air_gross_weight: airGross,
    air_weight_unit: 'K',
    air_rate_class: 'Q',
    air_chargeable_weight: airGross,
    // The reference air waybill's Rate/Charge equals the order amount (e.g.
    // "51USD" for a 51USD settlement), so derive it from the received total
    // instead of a separate internal channel-freight estimate.
    air_rate_charge: received !== '' ? `${received}${currency}` : '',
    air_nature: airNature,

    // Cargo & transport
    transport_mode: transportMode,
    pol: row.pol || '',
    pod: row.pod || '',
    bl_final_destination: finalDestination,
    vessel_voyage: row.vessel_voyage || '',
    marks: row.marks || 'N/M',
    goods_description: goodsDescription,
    goods_description_original: row.goods_description || '',
    package_qty: row.package_qty || '',
    gross_weight: row.gross_weight || '',
    // N.W is intentionally left blank on the packing list per user instruction.
    net_weight: '',
    volume: row.volume || '',
    compact_package_qty: compactText(row.package_qty),
    compact_gross_weight: compactText(row.gross_weight),
    compact_net_weight: '',
    compact_volume: compactText(row.volume),
    bl_package_qty: compactText(row.package_qty),
    bl_gross_weight: compactText(row.gross_weight),
    bl_volume: compactText(row.volume),
    packing_package_qty: compactText(row.package_qty),
    packing_gross_weight: compactText(row.gross_weight),
    packing_net_weight: '',
    packing_volume: compactText(row.volume),
    packing_pol: row.pol || '',
    packing_pod_upper: String(row.pod || '').toUpperCase(),

    // Amounts: contract/commitment include fees, invoice/confirmation exclude fees.
    currency,
    business_amount: received,
    freight_amount: received,
    received_amount: received,
    contract_total: receivedGross,
    invoice_amount: received,
    received_currency_amount: `${currency}${received}`,
    gross_currency_amount: `${currency}${receivedGross}`,
    net_currency_amount: `${currency}${received}`,
    fee_currency_amount: `${currency}${feeText}`,
    confirmation_invoice_amount: `${currency}${received}`,

    // Customer
    buyer_name: buyerName,
    buyer_address: row.buyer_address || '',
    buyer_phone: row.buyer_phone || '',
    // Invoice ATTN and commitment 负责人 are the same value (K 负责人).
    buyer_contact: responsible,
    responsible_person: responsible,
    payer_name: payer,
    buyer_country_cn: countryCn,
    buyer_country_en: countryEn,
    country_cn: countryCn,
    country_en: countryEn,
    destination_label: destinationLabel,

    // Salesperson
    sales_name: row.sales_name || '',
    // The invoice is an English document: if no English alias was supplied,
    // transliterate the Chinese salesperson name instead of printing 中文.
    sales_name_en: invoiceAttnName(row.sales_name_en || row.sales_name || ''),
    sales_phone: row.sales_phone || '',
    sales_id_no: row.sales_id_no || '',

    // Seller / bank — exclusively from the resolved template
    seller_name_en: fam.seller_name_en,
    seller_name_cn: fam.seller_name_cn,
    seller_credit_code: fam.unified_social_credit_code || '',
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

    // CNY-only patch: 《跨境业务人民币结算收款说明》
    // Codings follow the user's instruction: sea 222011, air 222021.
    cny_bop_code: cnyBopCodeForMode(transportMode),
    payment_date_cny_form: dateCnYmd(firstPaymentDate),
    // CNY form uses the net (bank-slip) total, consistent with invoice/confirmation.
    received_amount_cny_form: fmtMoney2(netTotalNumber),
    cny_remark: paymentCount > 1
      ? `分笔收款：${paymentDetailText}；合计 ${currency}${received}`
      : '',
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
  if (isCnyCurrency(ctx.currency)) {
    if (!ctx.seller_credit_code) issues.push('人民币收款说明缺少收款人统一社会信用代码');
    else if (!/^[0-9A-Z]{15,18}$/.test(String(ctx.seller_credit_code).trim())) issues.push('收款人统一社会信用代码格式不正确');
    if (!ctx.cny_bop_code) issues.push('人民币收款说明缺少国际收支编码');
  }
  return issues;
}
