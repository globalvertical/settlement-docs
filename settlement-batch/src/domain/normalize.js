import {
  FIELD_BY_KEY, TEMPLATES, FAMILIES, COUNTRY_MAP, ORDER_SIGNAL_KEYS, resolveTemplate,
  CNY_CONFIG, normalizeCurrency, resolveCountry,
} from './schema.js';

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
  // Display-text dates from older workbooks (Excel US locale): 1/19/26 or 1/19/2026.
  const us = cleanText(value).match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2}|\d{4})(?:\s+.*)?$/);
  if (us) {
    const yRaw = Number(us[3]);
    const y = yRaw < 100 ? 2000 + yRaw : yRaw;
    const m = Number(us[1]);
    const d = Number(us[2]);
    if (validYmd(y, m, d)) return { value: `${y}-${pad2(m)}-${pad2(d)}`, error: null };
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

/** Normalize one payment list. Amounts become numbers, dates stay YYYY-MM-DD. */
export function normalizePayments(payments) {
  if (!Array.isArray(payments)) return [];
  return payments
    .filter((p) => p && (cleanText(p.date) !== '' || p.amount !== '' && p.amount !== null && p.amount !== undefined))
    .map((p) => {
      const d = normalizeDate(p.date);
      let amount = p.amount;
      if (typeof amount !== 'number') {
        if (amount === '' || amount === null || amount === undefined) amount = '';
        else {
          const n = normalizeNumber(amount);
          amount = n.error ? amount : n.value;
        }
      }
      let fee = p.fee;
      if (fee === '' || fee === null || fee === undefined) fee = 0;
      else if (typeof fee !== 'number') {
        const f = normalizeNumber(fee);
        fee = f.error ? fee : f.value;
      }
      return { date: d.value, amount, fee, ...(p.note ? { note: cleanText(p.note) } : {}) };
    });
}

/**
 * Keep derived scalars in sync:
 *  - payment_date / first_payment_fee: first receipt
 *  - received_amount: sum of net received amounts (WITHOUT fees)
 * Contract/commitment use received + fees; invoice/confirmation use received.
 */
export function recalcPaymentFields(order) {
  const ps = Array.isArray(order.payments) ? order.payments : [];
  const first = ps[0];
  order.payment_date = first?.date || '';
  order.first_payment_fee = ps.length ? (first.fee === '' || first.fee === undefined ? 0 : first.fee) : '';
  let total = 0;
  for (const p of ps) {
    const n = typeof p.amount === 'number' ? p.amount : Number(p.amount);
    if (Number.isFinite(n)) total += n;
  }
  order.received_amount = ps.length ? Math.round(total * 1_000_000) / 1_000_000 : '';
  return order;
}

/** Sheet columns say 毛重（kg）/体积（CBM） while the documents prefer unit suffixes. */
export function addUnitIfNumeric(value, unit) {
  const s = cleanText(value);
  if (!s) return '';
  if (/^-?\d+(\.\d+)?$/.test(s)) return `${s} ${unit}`;
  return s;
}

/** Normalize weight/volume units to KGS / CBM (handles 358kg, 3.3cbm, numeric...). */
export function normalizeUnitText(value, unit) {
  let s = cleanText(value);
  if (!s) return '';
  s = s.replace(/(?:kgs?|千克|公斤)$/i, unit === 'KGS' ? ' KGS' : '');
  s = s.replace(/(?:cbm|m³|m3|立方米)$/i, unit === 'CBM' ? ' CBM' : '');
  if (/^-?\d+(\.\d+)?$/.test(s)) return `${s} ${unit}`;
  return s.replace(/\s+/g, ' ').trim();
}

export function hasChinese(value) {
  return /[\u3400-\u9fff]/.test(String(value ?? ''));
}

export function resolveCountryValue(value) {
  const s = cleanText(value);
  if (!s) return { value: '', error: null };
  const hit = resolveCountry(s);
  if (!hit) return { value: s, error: `国家“${s}”无法识别，请选择常用国家（可填中文名、英文名、ISO 代码）` };
  return { value: hit.cn, error: null };
}

/**
 * Turn one mapped spreadsheet row (formatted strings) into the flat order model.
 * `sheetTemplate` is the template inferred from the worksheet name, used when
 * the row's own 收款抬头 cell is empty.
 */
export function normalizeOrderRow(raw, { sheetName = '', sheetTemplate = null, rowNumber = 0, idPrefix = '', issues = [], warnings = [] } = {}) {
  const row = {};
  const fieldErrors = [];
  // A missing column means an old workbook (allow the sea default); a blank
  // cell in the new template must be filled explicitly by the business.
  const transportWasMissing = raw.transport_mode === undefined;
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
      if (r.error && !['payment_date', 'received_amount'].includes(key)) fieldErrors.push({ key, message: r.error });
    } else if (field.type === 'number') {
      const r = normalizeNumber(val);
      row[key] = r.value;
      if (r.error && !['payment_date', 'received_amount'].includes(key)) fieldErrors.push({ key, message: r.error });
    } else {
      row[key] = cleanText(val);
      if (key === 'currency') row[key] = normalizeCurrency(row[key]);
      if (key === 'country') {
        const c = resolveCountryValue(row[key]);
        row[key] = c.value;
        if (c.error) fieldErrors.push({ key: 'country', message: c.error });
      }
    }
  }
  // Q/R columns are numeric kg / CBM in the tracker; documents want unit suffixes.
  row.gross_weight = normalizeUnitText(row.gross_weight, 'KGS');
  row.volume = normalizeUnitText(row.volume, 'CBM');

  const bt = normalizeBuyerType(raw.buyer_is_person, tpl);
  row.buyer_is_person = bt.value;
  if (bt.error) fieldErrors.push({ key: 'buyer_is_person', message: bt.error });
  const cc = normalizeConfirmCheck(raw.confirm_check);
  row.confirm_check = cc.value;
  if (cc.error) fieldErrors.push({ key: 'confirm_check', message: cc.error });

  row.finance_template = tpl?.name || templateRaw || '';
  row.templateCode = templateCode;
  // Old workbooks without a 运输方式 column default to 海运. In the current
  // template the column exists, so a blank cell stays blank and is validated.
  {
    const tm = cleanText(row.transport_mode);
    if (transportWasMissing && !tm) row.transport_mode = CNY_CONFIG.default_transport_mode || '海运';
    else if (/海运|sea/i.test(tm)) row.transport_mode = '海运';
    else if (/空运|air/i.test(tm)) row.transport_mode = '空运';
    else row.transport_mode = tm;
  }

  // H/J on the main sheet are the FIRST receipt; further receipts come from
  // the separate 收款明细 sheet. H/J are the net bank-slip amount (excluding fees);
  // a per-receipt fee is carried alongside. Keep canonical payments + totals.
  row.payments = normalizePayments([
    row.payment_date || row.received_amount !== ''
      ? { date: row.payment_date || '', amount: row.received_amount, fee: row.first_payment_fee === '' ? 0 : row.first_payment_fee }
      : null,
  ].filter(Boolean));
  recalcPaymentFields(row);

  // Deterministic defaults — filled in after parsing so the resulting record is
  // always complete and every generated document displays the same values.
  if (!row.invoice_no) row.invoice_no = row.contract_no || '';
  if (!row.bl_no) row.bl_no = row.contract_no || '';
  if (!row.sales_name_en) row.sales_name_en = row.sales_name || '';
  if (!row.responsible_person) row.responsible_person = row.buyer_name || '';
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
  if (Array.isArray(order.payments)) o.payments = order.payments.map((p) => ({ ...p }));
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
  // K 负责人 is now the single source for invoice ATTN and commitment 负责人.
  // (buyer_contact is kept only for reading old saved batches.)
  if (!row.responsible_person) row.responsible_person = row.buyer_contact || row.buyer_name || '';
  if (!row.payer_name) row.payer_name = row.buyer_name || '';
  if (!row.bl_final_destination) row.bl_final_destination = row.pod || '';
  if (!row.marks) row.marks = 'N/M';
  if (!row.confirmation_counterparty) row.confirmation_counterparty = row.buyer_name || '';
  if (!row.confirm_check) row.confirm_check = '一致';
  if (row.currency) row.currency = normalizeCurrency(row.currency);
  row.gross_weight = normalizeUnitText(row.gross_weight, 'KGS');
  row.volume = normalizeUnitText(row.volume, 'CBM');
  if (Array.isArray(row.payments)) {
    row.payments = normalizePayments(row.payments);
    recalcPaymentFields(row);
  }
  return row;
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
    if (field.hidden || field.key === 'payment_date' || field.key === 'received_amount' || field.key === 'first_payment_fee') continue; // derived from payments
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
  const transportOptions = FIELD_BY_KEY.transport_mode?.options || ['海运', '空运'];
  if (!transportOptions.includes(order.transport_mode)) {
    issues.push({ key: 'transport_mode', message: '运输方式必须为“海运”或“空运”' });
  }
  if (order.confirm_check !== '一致' && order.confirm_check !== '不一致') {
    issues.push({ key: 'confirm_check', message: '确认书勾选必须为“一致”或“不一致”' });
  }
  if (order.confirm_check === '不一致' && !String(order.confirmation_note || '').trim()) {
    issues.push({ key: 'confirmation_note', message: '确认书勾选为“不一致”时，必须填写不一致说明' });
  }

  // ── 收款明细（支持同一客户多笔款） ───────────────────────────────────
  // amount = 不含手续费（银行水单实际入账）；fee = 手续费；合同/承诺书用 amount+fee。
  const payments = Array.isArray(order.payments) ? order.payments : [];
  if (!payments.length) {
    issues.push({ key: 'payments', message: '至少填写一笔收款：第 1 笔填在主表 H/J 列，更多笔填在《收款明细》' });
  }
  payments.forEach((p, i) => {
    const n = i + 1;
    const date = cleanText(p.date);
    const amount = p.amount;
    if (!date) issues.push({ key: 'payments', message: `第 ${n} 笔收款缺少收款日期` });
    else if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) issues.push({ key: 'payments', message: `第 ${n} 笔收款日期“${date}”格式不正确，请用 YYYY-MM-DD` });
    const amt = typeof amount === 'number' ? amount : Number(cleanText(amount));
    if (amount === '' || amount === null || amount === undefined) issues.push({ key: 'payments', message: `第 ${n} 笔收款缺少收款金额` });
    else if (!Number.isFinite(amt) || !(amt > 0)) issues.push({ key: 'payments', message: `第 ${n} 笔收款金额必须大于 0 的数字` });
    const fee = p.fee === '' || p.fee === null || p.fee === undefined ? 0 : p.fee;
    if (typeof fee !== 'number' || !Number.isFinite(fee) || fee < 0) {
      issues.push({ key: 'payments', message: `第 ${n} 笔手续费必须为不小于 0 的数字（没有手续费可留空）` });
    }
  });

  // English names are required in the English contract/invoice. The
  // supplemental English goods name is used when the base name contains Chinese.
  const goods = cleanText(order.goods_description);
  const goodsEn = cleanText(order.goods_description_en);
  if (goodsEn && /[\u3400-\u9fff]/.test(goodsEn)) {
    issues.push({ key: 'goods_description_en', message: '英文品名不能含中文；合同明细、发票、提单、装箱单必须使用英文品名' });
  } else if (!goodsEn && /[\u3400-\u9fff]/.test(goods)) {
    issues.push({ key: 'goods_description_en', message: '“货品名称”含中文，请补充英文品名（合同明细/发票/提单/装箱单使用英文）' });
  }

  if (order.sales_id_no && !/^\d{15}$|^\d{17}[\dXx]$/.test(String(order.sales_id_no).replace(/\s+/g, ''))) {
    warnings.push({ key: 'sales_id_no', message: '业务员身份证号不是常见的 18 位（或 15 位）格式，请核对' });
  }

  const dateKeys = ['register_date', 'contract_date', 'invoice_date', 'shipment_date', 'bill_issue_date', 'issue_date'];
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

  if (order.country) {
    const map = COUNTRY_MAP.find((m) => m.cn === String(order.country).trim());
    if (!map) {
      issues.push({ key: 'country', message: `国家“${order.country}”无法识别，请从下拉列表选择` });
    }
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
