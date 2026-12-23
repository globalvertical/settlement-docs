import { FIELD_BY_KEY, TEMPLATES, FAMILIES, COUNTRY_MAP, ORDER_SIGNAL_KEYS, resolveTemplate } from './schema.js';

export function cleanText(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/\r\n/g, '\n')
    .replace(/[\u00a0\u2007\u202f]/g, ' ')
    .trim();
}

export function compact(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function validYmd(y, m, d) {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return false;
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/**
 * Accepts formatted strings from Excel/WPS or Date objects (Node tests).
 * Returns YYYY-MM-DD; invalid input returns the original text plus an error.
 */
export function normalizeDate(value) {
  if (value === null || value === undefined || value === '') return { value: '', error: null };
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return { value: '', error: '日期无效' };
    // ExcelJS dates are UTC midnight; SheetJS in China mode also yields the
    // previous UTC day, so prefer the UTC date for Date instances here.
    const y = value.getUTCFullYear();
    const m = value.getUTCMonth() + 1;
    const d = value.getUTCDate();
    if (!validYmd(y, m, d)) return { value: '', error: '日期无效' };
    return { value: `${y}-${pad2(m)}-${pad2(d)}`, error: null };
  }
  let s = cleanText(value);
  if (/^\d{8}$/.test(s)) {
    const y = Number(s.slice(0, 4));
    const m = Number(s.slice(4, 6));
    const d = Number(s.slice(6, 8));
    return validYmd(y, m, d) ? { value: `${y}-${pad2(m)}-${pad2(d)}`, error: null } : { value: s, error: `日期“${s}”无法识别，请用 YYYY-MM-DD 格式` };
  }
  // Raw Excel serial date (e.g. General format typed date).
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    const serial = Number(s);
    if (serial > 20000 && serial < 80000) {
      const dt = new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86400000);
      const y = dt.getUTCFullYear();
      const m = dt.getUTCMonth() + 1;
      const d = dt.getUTCDate();
      return { value: `${y}-${pad2(m)}-${pad2(d)}`, error: null };
    }
  }
  s = s.replace(/年|月/g, '-').replace(/日/g, '').replace(/[./\\]/g, '-').replace(/\s+/g, ' ').trim();
  const m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T].*)?$/);
  if (m) {
    const y = Number(m[1]);
    const mm = Number(m[2]);
    const d = Number(m[3]);
    if (validYmd(y, mm, d)) return { value: `${y}-${pad2(mm)}-${pad2(d)}`, error: null };
  }
  return { value: cleanText(value), error: `日期“${cleanText(value)}”无法识别，请用 YYYY-MM-DD 格式` };
}

export function normalizeNumber(value) {
  if (value === null || value === undefined || value === '') return { value: '', error: null };
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return { value: '', error: '金额不是有效数字' };
    return { value, error: null };
  }
  const s = cleanText(value).replace(/[,\s，]/g, '').replace(/[¥￥$€£]|USD|CNY|RMB|GBP|EUR|AUD|HKD|NZD|CAD|SGD|JPY/gi, '');
  if (!/^-?\d+(\.\d+)?$/.test(s)) return { value: cleanText(value), error: `金额“${cleanText(value)}”不是纯数字，请去掉币种符号和文字` };
  const n = Number(s);
  if (!Number.isFinite(n)) return { value: '', error: '金额不是有效数字' };
  return { value: n, error: null };
}

export function normalizeBuyerType(value, fallbackTemplate) {
  const s = cleanText(value);
  if (!s) {
    if (!fallbackTemplate) return { value: '', error: null };
    return { value: fallbackTemplate.wording === 'personal' ? '个人' : '公司', error: null };
  }
  if (/个人|私人/.test(s)) return { value: '个人', error: null };
  if (/公司|企业/.test(s)) return { value: '公司', error: null };
  return { value: s, error: `客户类型“${s}”无法识别，请选择“公司”或“个人”` };
}

export function normalizeConfirmCheck(value) {
  const s = cleanText(value);
  if (!s) return { value: '一致', error: null };
  if (/不一致/.test(s)) return { value: '不一致', error: null };
  if (/一致/.test(s)) return { value: '一致', error: null };
  return { value: s, error: `确认书勾选“${s}”无法识别，请选择“一致”或“不一致”` };
}

/**
 * Turn one mapped spreadsheet row (formatted strings) into the flat order model.
 * `sheetTemplate` is the template inferred from the worksheet name, used when
 * the row's own 收款抬头 cell is empty.
 */
export function normalizeOrderRow(raw, { sheetName = '', sheetTemplate = null, rowNumber = 0, idPrefix = '', issues = [], warnings = [] } = {}) {
  const row = {};
  const fieldErrors = [];
  const templateRaw = cleanText(raw.finance_template);
  let tpl = templateRaw ? resolveTemplate(templateRaw) : null;
  if (!templateRaw) tpl = sheetTemplate || null;
  else if (!tpl) {
    fieldErrors.push({ key: 'finance_template', message: `收款抬头“${templateRaw}”不在系统四套模板中` });
    tpl = sheetTemplate || null;
  }
  const templateCode = tpl?.code || '';

  for (const [key, field] of Object.entries(FIELD_BY_KEY)) {
    if (key === 'finance_template') continue;
    if (key === 'buyer_is_person') continue;
    if (key === 'confirm_check') continue;
    const val = raw[key];
    if (field.type === 'date') {
      const r = normalizeDate(val);
      row[key] = r.value;
      if (r.error) fieldErrors.push({ key, message: r.error });
    } else if (field.type === 'number') {
      const r = normalizeNumber(val);
      row[key] = r.value;
      if (r.error) fieldErrors.push({ key, message: r.error });
    } else {
      row[key] = cleanText(val);
    }
  }

  const bt = normalizeBuyerType(raw.buyer_is_person, tpl);
  row.buyer_is_person = bt.value;
  if (bt.error) fieldErrors.push({ key: 'buyer_is_person', message: bt.error });
  const cc = normalizeConfirmCheck(raw.confirm_check);
  row.confirm_check = cc.value;
  if (cc.error) fieldErrors.push({ key: 'confirm_check', message: cc.error });

  row.finance_template = tpl?.name || templateRaw || '';
  row.templateCode = templateCode;

  // Deterministic defaults — filled in after parsing so the resulting record is
  // always complete and every generated document displays the same values.
  if (!row.invoice_no) row.invoice_no = row.contract_no || '';
  if (!row.bl_no) row.bl_no = row.contract_no || '';
  if (!row.sales_name_en) row.sales_name_en = row.sales_name || '';
  if (!row.buyer_contact) row.buyer_contact = row.buyer_name || '';
  if (!row.responsible_person) row.responsible_person = row.buyer_contact || row.buyer_name || '';
  if (!row.payer_name) row.payer_name = row.buyer_name || '';
  if (!row.bl_final_destination) row.bl_final_destination = row.pod || '';
  if (!row.marks) row.marks = 'N/M';
  if (!row.confirmation_counterparty) row.confirmation_counterparty = row.buyer_name || '';

  return {
    id: `${idPrefix}R${rowNumber}`,
    kind: 'order',
    source: { sheetName, sheetIndex: Number(idPrefix.replace(/\D/g, '')) || 0, rowNumber },
    sheetName,
    rowNumber,
    templateCode,
    ...row,
    version: 1,
    edited: false,
    verified: false,
    issues: [...issues, ...fieldErrors],
    warnings: [...warnings],
    originally: null,
    updatedAt: null,
  };
}

export function hasOrderSignal(raw) {
  return ORDER_SIGNAL_KEYS.some((key) => cleanText(raw[key]) !== '');
}

export function stripForOriginal(order) {
  const o = {};
  for (const key of Object.keys(FIELD_BY_KEY)) o[key] = order[key];
  o.templateCode = order.templateCode;
  return o;
}

/**
 * Re-apply the documented "留空自动" fallbacks after finance edits a field.
 * Returns a new object; it never touches the persisted order.
 */
export function applyOrderDefaults(input) {
  const row = { ...input };
  if (!row.invoice_no) row.invoice_no = row.contract_no || '';
  if (!row.bl_no) row.bl_no = row.contract_no || '';
  if (!row.sales_name_en) row.sales_name_en = row.sales_name || '';
  if (!row.buyer_contact) row.buyer_contact = row.buyer_name || '';
  if (!row.responsible_person) row.responsible_person = row.buyer_contact || row.buyer_name || '';
  if (!row.payer_name) row.payer_name = row.buyer_name || '';
  if (!row.bl_final_destination) row.bl_final_destination = row.pod || '';
  if (!row.marks) row.marks = 'N/M';
  if (!row.confirmation_counterparty) row.confirmation_counterparty = row.buyer_name || '';
  if (!row.confirm_check) row.confirm_check = '一致';
  return row;
}

function regionOf(text) {
  return String(text || '').replace(/\s+/g, '').toLowerCase();
}

/**
 * Validate one order against the schema and the four reference templates.
 * Returns the mutated order with fresh `issues` / `warnings`.
 */
export function validateOrder(order, allOrders = null) {
  const issues = [];
  const warnings = [];
  const tpl = TEMPLATES.find((t) => t.code === order.templateCode) || null;
  if (!tpl) {
    issues.push({ key: 'finance_template', message: '收款抬头未识别，无法确定我司卖方抬头与收款账号' });
  } else {
    const fam = FAMILIES[tpl.family];
    if (!fam || !fam.seller_name_en || !fam.contract_account || !fam.invoice_account) {
      issues.push({ key: 'finance_template', message: '模板配置不完整，无法确定卖方抬头与收款账号' });
    }
  }

  for (const field of Object.values(FIELD_BY_KEY)) {
    if (field.key === 'finance_template') continue;
    if (field.required) {
      const v = order[field.key];
      if (v === null || v === undefined || (typeof v === 'string' && v.trim() === '')) {
        issues.push({ key: field.key, message: `缺少必填项「${field.label.replace(/\*/g, '')}」` });
      }
    }
  }

  // Re-validate after edit: types may have been replaced by invalid strings.
  if (order.buyer_is_person !== '公司' && order.buyer_is_person !== '个人') {
    issues.push({ key: 'buyer_is_person', message: '客户类型必须为“公司”或“个人”' });
  }
  if (order.confirm_check !== '一致' && order.confirm_check !== '不一致') {
    issues.push({ key: 'confirm_check', message: '确认书勾选必须为“一致”或“不一致”' });
  }
  if (order.confirm_check === '不一致' && !String(order.confirmation_note || '').trim()) {
    issues.push({ key: 'confirmation_note', message: '确认书勾选为“不一致”时，必须填写不一致说明' });
  }
  if (typeof order.business_amount === 'number' && !(order.business_amount > 0)) {
    issues.push({ key: 'business_amount', message: '合同/发票金额必须大于 0' });
  }
  if (typeof order.received_amount === 'number' && !(order.received_amount > 0)) {
    issues.push({ key: 'received_amount', message: '实际到账金额必须大于 0' });
  }
  if (order.business_amount !== '' && typeof order.business_amount !== 'number') {
    issues.push({ key: 'business_amount', message: '合同/发票金额必须为数字' });
  }
  if (order.received_amount !== '' && typeof order.received_amount !== 'number') {
    issues.push({ key: 'received_amount', message: '实际到账金额必须为数字' });
  }
  if (order.sales_id_no && !/^\d{15}$|^\d{17}[\dXx]$/.test(String(order.sales_id_no).replace(/\s+/g, ''))) {
    warnings.push({ key: 'sales_id_no', message: '业务员身份证号不是常见的 18 位（或 15 位）格式，请核对' });
  }

  const dateKeys = ['contract_date', 'invoice_date', 'shipment_date', 'bill_issue_date', 'payment_date', 'issue_date'];
  for (const key of dateKeys) {
    if (order[key] && !/^\d{4}-\d{2}-\d{2}$/.test(String(order[key]))) {
      issues.push({ key, message: `日期“${order[key]}”格式不正确，请用 YYYY-MM-DD 格式` });
    }
  }
  const cmp = (a, b) => (a && b ? String(a).localeCompare(String(b)) : 0);
  if (order.contract_date && order.invoice_date && cmp(order.invoice_date, order.contract_date) < 0) {
    warnings.push({ key: 'invoice_date', message: '发票日期早于合同日期，请核对是否填反' });
  }
  if (order.shipment_date && order.bill_issue_date && cmp(order.bill_issue_date, order.shipment_date) < 0) {
    warnings.push({ key: 'bill_issue_date', message: '提单签发日期早于开船日期，请核对' });
  }
  if (order.payment_date && order.issue_date && cmp(order.issue_date, order.payment_date) < 0) {
    warnings.push({ key: 'issue_date', message: '出具日期早于付款日期，请核对' });
  }

  const map = COUNTRY_MAP.find((m) => m.cn === String(order.country_cn || '').trim());
  if (map) {
    if (order.country_en && regionOf(order.country_en) !== regionOf(map.en)) {
      warnings.push({ key: 'country_en', message: `客户国家（英文）“${order.country_en}”与“${order.country_cn}”的常用写法“${map.en}”不一致` });
    }
    if (order.destination_label && regionOf(order.destination_label) !== regionOf(map.code)) {
      warnings.push({ key: 'destination_label', message: `目的地代码“${order.destination_label}”与“${order.country_cn}”的常用代码“${map.code}”不一致` });
    }
  } else if (order.country_cn) {
    warnings.push({ key: 'country_cn', message: '客户国家不在模板对照表中，请确认中英文与国家代码是否对应' });
  }

  if (allOrders && order.contract_no) {
    const dup = allOrders.filter((x) => x !== order && x.contract_no === order.contract_no);
    if (dup.length) warnings.push({ key: 'contract_no', message: '本批次中出现了相同的合同号；导出时会自动编号文件夹以免覆盖' });
  }

  // Identity self-check against the built-in template.
  if (tpl) {
    const fam = FAMILIES[tpl.family];
    if (order.templateCode !== tpl.code) issues.push({ key: 'finance_template', message: '模板引用不一致' });
    // If a row was moved to a different receipt title than its worksheet's
    // default, the row title wins but the finance user must be told.
    if (order.sheetTemplateCode && order.sheetTemplateCode !== tpl.code) {
      const sheetTpl = TEMPLATES.find((x) => x.code === order.sheetTemplateCode);
      warnings.push({
        key: 'finance_template',
        code: 'title_override',
        message: `所在工作表默认抬头为“${sheetTpl?.name || order.sheetTemplateCode}”，本行收款抬头为“${tpl.name}”，已按行内抬头生成，请确认`,
      });
    }
    if (fam.seller_name_en && fam.contract_account && fam.invoice_account) {
      // no-op: identity is always resolved from config in context.js; this check
      // makes the self-check explicit for future template additions.
    }
  }

  order.issues = issues;
  order.warnings = warnings;
  return order;
}
