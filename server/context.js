// 业务数据 -> 单证模板占位符上下文
// 说明：所有下拉模板/公司抬头/银行字段都从这里联动；文档级覆盖(doc_overrides[docType][token])在最后应用。

export const FIELD_LABELS = {
  contract_no: '合同号', bl_no: '提单号', invoice_no: '发票号',
  contract_date: '合同日期', invoice_date: '发票日期', bill_issue_date: '提单签发日期',
  shipment_date: '开船日期', issue_date: '出具日期', payment_date: '付款日期',
  contract_date_slash: '合同日期 (YYYY/MM/DD)', contract_date_dot: '合同日期 (YYYY.MM.DD)',
  invoice_date_slash: '发票日期 (YYYY/MM/DD)', bill_issue_date_dash: '提单签发日期 (YYYY-MM-DD)',
  payment_date_cn: '付款日期（中文）', payment_date_ymd_cn: '付款日期（中文年月日）', issue_date_cn: '出具日期（中文）',
  packing_date_slash: '装箱单日期', pol: '装运港', pod: '目的港', bl_final_destination: '提单最终目的地',
  packing_pol: '装箱单装运港', packing_pod_upper: '装箱单目的港', vessel_voyage: '船名航次', marks: '唛头',
  goods_description: '品名/货物描述', package_qty: '包装数量', gross_weight: '毛重', net_weight: '净重', volume: '体积',
  bl_package_qty: '提单件数', bl_gross_weight: '提单毛重', bl_volume: '提单体积',
  packing_package_qty: '装箱单件数', packing_gross_weight: '装箱单毛重 (G.W)', packing_net_weight: '装箱单净重 (N.W)', packing_volume: '装箱单体积',
  currency: '币种', freight_amount: '运费金额', business_amount: '业务金额', received_amount: '到账金额',
  contract_total: '合同总价', invoice_amount: '发票金额（数字）', received_currency_amount: '到账金额（含币种）',
  confirmation_invoice_amount: '确认书提及发票金额（含币种）',
  buyer_name: '买方名称', buyer_address: '买方地址', buyer_phone: '买方电话', buyer_contact: '买方联系人',
  responsible_person: '负责人/签字人', payer_name: '付款人', buyer_country_cn: '买方国家（中文）',
  buyer_country_en: '买方国家（英文）', country_cn: '目的国家（中文）', country_en: '目的国家（英文）',
  destination_label: '目的地代码', buyer_is_person: '买方为个人',
  sales_name: '业务员姓名', sales_name_en: '业务员英文名', sales_phone: '业务员电话', sales_id_no: '业务员身份证号',
  seller_name_en: '卖方英文名称', seller_name_cn: '卖方中文名称', seller_address: '卖方地址', seller_phone: '卖方电话',
  account_name: '合同账户名', contract_account_no: '合同收款账号', invoice_account_name: '发票账户名',
  invoice_account_no: '发票收款账号', invoice_swift: '发票 SWIFT', invoice_bank_name: '发票开户行',
  invoice_bank_address: '发票银行地址', bank_name: '开户行', bank_address: '银行地址', swift_code: 'SWIFT',
  cnaps: 'CNAPS', postcode: '邮编', final_receipt_account: '最终收款账号',
  confirm_recipient: '确认书收文对象', commitment_recipient: '承诺书收文对象',
  confirmation_counterparty: '确认书提及的合同相对方', check_yes: '确认书勾选项（一致）', check_no: '确认书勾选项（不一致）',
  confirmation_note: '确认书不一致说明',
};

export function fmtNum(n) {
  if (n === null || n === undefined || n === '') return '';
  const num = Number(n);
  if (!Number.isFinite(num)) return String(n);
  let s = String(Math.round(num * 1000000) / 1000000);
  if (s.includes('e')) s = num.toFixed(2);
  return s;
}
export function compact(s) { return String(s ?? '').replace(/\s+/g, ''); }
export function numFrom(value) {
  if (value === null || value === undefined) return NaN;
  if (typeof value === 'number') return value;
  const m = String(value).replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : NaN;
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
export function dateCn(value) {
  const p = dateParts(value);
  return p ? `${p.m}月${p.d}日` : String(value || '');
}
export function dateCnYmd(value) {
  const p = dateParts(value);
  return p ? `${p.y} 年 ${p.m} 月 ${p.d} 日` : String(value || '');
}
export function dateCnYmdTight(value) {
  const p = dateParts(value);
  return p ? `${p.y} 年${p.m} 月${p.d} 日` : String(value || '');
}

export function baseContext({ fields = {}, items = [], template, profile }) {
  const f = fields;
  const tpl = template || {};
  const prof = profile || {};
  const first = Array.isArray(items) && items.length ? items[0] : {};
  const desc = f.goods_description ?? first.description ?? '';
  const pkg = f.package_qty ?? first.package_qty ?? '';
  const gw = f.gross_weight ?? first.gross_weight ?? '';
  const nw = f.net_weight ?? first.net_weight ?? '';
  const vol = f.volume ?? first.volume ?? '';
  const currency = f.currency || 'USD';
  const fmtAmount = fmtNum(f.business_amount ?? f.freight_amount ?? '');
  const fmtReceived = fmtNum(f.received_amount ?? '');
  const finalAcc = String(f.final_receipt_account || '').trim();

  const sellerEn = prof.name_en || tpl.seller_name_en || '';
  const sellerCn = prof.name || tpl.seller_name_cn || '';
  const sellerAddress = prof.address || tpl.seller_address || '';
  const bankName = prof.bank_name || tpl.bank_name || '';
  const bankAddress = prof.bank_address || tpl.bank_address || '';
  const swift = prof.swift_code || tpl.swift_code || '';
  const cnaps = prof.cnaps || tpl.cnaps || '';
  const postcode = prof.postcode || tpl.postcode || '';
  const salesName = f.sales_name || '';
  const salesNameEn = f.sales_name_en || salesName;
  const checkYes = Number(f.confirm_check_yes ?? 1) !== 0;

  const ctx = {
    // 编号与日期
    contract_no: f.contract_no || '',
    bl_no: f.bl_no || f.contract_no || '',
    invoice_no: f.invoice_no || f.contract_no || '',
    contract_date: f.contract_date || '',
    invoice_date: f.invoice_date || '',
    bill_issue_date: f.bill_issue_date || '',
    shipment_date: f.shipment_date || '',
    issue_date: f.issue_date || '',
    payment_date: f.payment_date || '',
    contract_date_slash: dateSlash(f.contract_date),
    invoice_date_slash: dateSlash(f.invoice_date),
    bill_issue_date_dash: f.bill_issue_date || '',
    contract_date_dot: dateDot(f.contract_date),
    packing_date_slash: dateSlash(f.invoice_date),
    payment_date_cn: dateCn(f.payment_date),
    payment_date_ymd_cn: dateCnYmd(f.payment_date),
    issue_date_cn: dateCnYmdTight(f.issue_date),

    // 运输与货物
    pol: f.pol || '',
    pod: f.pod || '',
    vessel_voyage: f.vessel_voyage || '',
    marks: f.marks ?? first.marks ?? 'N/M',
    goods_description: desc,
    package_qty: pkg,
    gross_weight: gw,
    net_weight: nw,
    volume: vol,
    bl_package_qty: compact(pkg),
    bl_gross_weight: compact(gw),
    bl_volume: compact(vol),
    packing_package_qty: compact(pkg),
    packing_gross_weight: compact(gw),
    packing_net_weight: compact(nw),
    packing_volume: compact(vol),
    packing_pol: f.packing_pol || f.pol || '',
    packing_pod_upper: String(f.pod || '').toUpperCase(),
    bl_final_destination: f.pod || '',
    currency,
    freight_amount: fmtNum(f.freight_amount),
    business_amount: fmtAmount,
    received_amount: fmtReceived,
    contract_total: fmtAmount,
    invoice_amount: fmtAmount,
    received_currency_amount: `${currency}${fmtReceived}`,
    confirmation_invoice_amount: `${currency}${fmtAmount}`,

    // 买方 / 付款人
    buyer_name: f.buyer_name || '',
    buyer_address: f.buyer_address || '',
    buyer_phone: f.buyer_phone || '',
    buyer_contact: f.buyer_contact || '',
    responsible_person: f.responsible_person || f.buyer_contact || '',
    payer_name: f.payer_name || f.buyer_name || '',
    buyer_country_cn: f.country_cn || '',
    buyer_country_en: f.country_en || '',
    country_cn: f.country_cn || '',
    country_en: f.country_en || '',
    destination_label: f.destination_label || '',
    buyer_is_person: Number(f.buyer_is_person || 0) ? '个人' : '公司',

    // 业务员
    sales_name: salesName,
    sales_name_en: salesNameEn,
    sales_phone: f.sales_phone || '',
    sales_id_no: f.sales_id_no || '未填写',

    // 卖方 / 抬头 / 银行（由模板 + 公司资料联动）
    seller_name_en: sellerEn,
    seller_name_cn: sellerCn,
    seller_address: sellerAddress,
    seller_phone: prof.phone || f.sales_phone || '',
    account_name: sellerEn,
    contract_account_no: finalAcc || tpl.contract_account || '',
    invoice_account_name: sellerEn,
    invoice_account_no: finalAcc || tpl.invoice_account || '',
    invoice_swift: swift,
    invoice_bank_name: bankName,
    invoice_bank_address: bankAddress,
    bank_name: bankName,
    bank_address: bankAddress,
    swift_code: swift,
    cnaps,
    postcode,
    final_receipt_account: finalAcc,

    // 承诺书 / 确认书
    confirm_recipient: f.confirmation_recipient || tpl.confirmation_recipient || '交通银行湖南省分行',
    commitment_recipient: f.commitment_recipient || tpl.commitment_recipient || '交通银行长沙科大支行',
    confirmation_counterparty: f.confirmation_counterparty || f.buyer_name || '',
    check_yes: checkYes ? '☑' : '□',
    check_no: checkYes ? '□' : '☑',
    confirmation_note: f.confirmation_note || '',

    // 元数据
    template_code: tpl.code || f.finance_template || '',
    template_name: tpl.name || '',
  };
  return ctx;
}

export function buildDocContext({ fields, items, template, profile, docOverrides = {}, docType }) {
  const ctx = baseContext({ fields, items, template, profile });
  const ov = (docOverrides && docOverrides[docType]) || {};
  for (const [k, v] of Object.entries(ov)) {
    if (v === null || v === undefined) ctx[k] = '';
    else ctx[k] = String(v);
  }
  return ctx;
}

export function labelFor(token) {
  return FIELD_LABELS[token] || token;
}

// 生成某份单证可编辑字段清单（模板 activePlaceholders 决定）
export function editableFieldsForDoc(docType, placeholderMap, ctx) {
  const keys = Array.isArray(placeholderMap) && placeholderMap.length ? placeholderMap : Object.keys(FIELD_LABELS);
  return keys.map((key) => ({ token: key, label: labelFor(key), value: ctx[key] ?? '' }));
}
