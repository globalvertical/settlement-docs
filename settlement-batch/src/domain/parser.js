import * as XLSX from 'xlsx';
import {
  cleanText, hasOrderSignal, normalizeOrderRow, stripForOriginal, validateOrder,
  recalcPaymentFields, normalizeDate, normalizeNumber, normalizePayments,
} from './normalize.js';
import {
  HEADER_LOOKUP, normHeader, templateForSheet, TEMPLATES, PAYMENT_SHEET,
} from './schema.js';

const SKIP_SHEETS = new Set(['使用说明', '填写选项', '示例', '说明']);

function mapHeaderRow(row) {
  const map = {};
  let mapped = 0;
  row.forEach((cell, col) => {
    const key = HEADER_LOOKUP.get(normHeader(cell));
    if (key && map[key] === undefined) {
      map[key] = col;
      mapped++;
    }
  });
  return { map, mapped };
}

function findHeaderRow(rows) {
  const limit = Math.min(rows.length, 40);
  for (let r = 0; r < limit; r++) {
    const { map, mapped } = mapHeaderRow(rows[r] || []);
    if (map.contract_no !== undefined && (map.finance_template !== undefined || map.buyer_name !== undefined) && mapped >= 8) {
      return { rowIndex: r, map, mapped };
    }
  }
  return null;
}

function findPaymentHeaderRow(rows) {
  const limit = Math.min(rows.length, 30);
  for (let r = 0; r < limit; r++) {
    const { map } = mapHeaderRow(rows[r] || []);
    if (map.contract_no !== undefined && map.payment_date !== undefined && map.received_amount !== undefined) {
      return { rowIndex: r, map };
    }
  }
  return null;
}

function formatArrayRow(cell) {
  if (cell === null || cell === undefined) return '';
  if (typeof cell === 'string') return cell;
  if (typeof cell === 'number') return String(cell);
  if (typeof cell === 'boolean') return cell ? 'TRUE' : 'FALSE';
  if (cell instanceof Date) return cell.toISOString();
  return String(cell);
}

function readRows(ws) {
  return XLSX.utils.sheet_to_json(ws, {
    header: 1,
    raw: false,
    defval: '',
    blankrows: true,
    range: ws['!ref'],
  });
}

/**
 * Parse the uploaded workbook and return a deterministic order list.
 *
 * Layout support:
 *  - New tracker layout (reference columns A:U + supplemental V:AP) on the four
 *    template sheets; first receipt in H/J.
 *  - Older layout (header in row 13, 40/41 columns) remains readable.
 *  - Optional 《收款明细》 sheet: extra receipts (2nd onward) per contract.
 */
export function parseWorkbook(arrayBuffer, fileName = '') {
  const data = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);
  const wb = XLSX.read(data, { type: 'array', cellDates: false, cellNF: true, cellText: true });
  const orders = [];
  const sheetReports = [];
  const parseWarnings = [];
  let paymentSheetInfo = null;

  // First pass: order sheets and the location of the payment-detail sheet.
  wb.SheetNames.forEach((sheetName, sheetIndex) => {
    const ws = wb.Sheets[sheetName];
    if (!ws || !ws['!ref']) {
      sheetReports.push({ sheetName, status: 'empty', orderCount: 0 });
      return;
    }
    const rows = readRows(ws);

    if (sheetName === (PAYMENT_SHEET.name || '收款明细')) {
      const ph = findPaymentHeaderRow(rows);
      if (ph) paymentSheetInfo = { sheetName, rows, headerInfo: ph };
      else {
        sheetReports.push({ sheetName, status: 'payments-no-header', orderCount: 0 });
        parseWarnings.push({
          sheetName,
          rowNumber: 1,
          message: `《${sheetName}》未找到表头（合同订单号 / 第2笔及以后收款日期 / 金额），第 2 笔及以后收款不会被合并；请使用本页模板并保留表头第 2 行`,
        });
      }
      return;
    }
    if (SKIP_SHEETS.has(sheetName)) return;

    const headerInfo = findHeaderRow(rows);
    if (!headerInfo) {
      sheetReports.push({ sheetName, status: 'no-header', orderCount: 0 });
      return;
    }
    const sheetTemplate = templateForSheet(sheetName);
    const report = {
      sheetName,
      status: 'parsed',
      sheetTemplateCode: sheetTemplate?.code || null,
      sheetTemplateName: sheetTemplate?.name || null,
      headerRow: headerInfo.rowIndex + 1,
      mappedColumns: headerInfo.mapped,
      orderCount: 0,
      emptyRows: 0,
    };
    for (let r = headerInfo.rowIndex + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      const raw = {};
      for (const [key, col] of Object.entries(headerInfo.map)) {
        raw[key] = formatArrayRow(row[col]);
      }
      if (!hasOrderSignal(raw)) {
        report.emptyRows++;
        continue;
      }
      const order = normalizeOrderRow(raw, {
        sheetName,
        sheetTemplate,
        rowNumber: r + 1,
        idPrefix: `S${sheetIndex}`,
      });
      order.sheetTemplateCode = sheetTemplate?.code || null;
      validateOrder(order);
      orders.push(order);
      report.orderCount++;
    }
    sheetReports.push(report);
  });

  // Second pass: extra receipts from 《收款明细》 (2nd receipt onward).
  const touched = new Set();
  let detailRows = 0;
  let detailAdded = 0;
  if (paymentSheetInfo) {
    const { sheetName, rows, headerInfo } = paymentSheetInfo;
    for (let r = headerInfo.rowIndex + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      const raw = {};
      for (const [key, col] of Object.entries(headerInfo.map)) raw[key] = formatArrayRow(row[col]);
      const contractNo = cleanText(raw.contract_no);
      const dateText = cleanText(raw.payment_date);
      const amountText = cleanText(raw.received_amount);
      if (!contractNo && !dateText && !amountText) continue;
      detailRows++;
      if (!contractNo) {
        parseWarnings.push({ sheetName, rowNumber: r + 1, message: `收款明细第 ${r + 1} 行缺少合同订单号，已忽略` });
        continue;
      }
      if (!dateText || !amountText) {
        parseWarnings.push({ sheetName, rowNumber: r + 1, message: `合同 ${contractNo} 的收款明细第 ${r + 1} 行缺少收款日期或金额，已忽略` });
        continue;
      }
      const d = normalizeDate(raw.payment_date);
      const n = normalizeNumber(raw.received_amount);
      if (d.error) {
        parseWarnings.push({ sheetName, rowNumber: r + 1, message: `合同 ${contractNo} 的收款明细第 ${r + 1} 行日期无效：${d.error}` });
        continue;
      }
      if (n.error || !(Number(n.value) > 0)) {
        parseWarnings.push({ sheetName, rowNumber: r + 1, message: `合同 ${contractNo} 的收款明细第 ${r + 1} 行金额无效：${n.error || '必须大于 0'}` });
        continue;
      }
      let fee = 0;
      const feeRaw = cleanText(raw.first_payment_fee);
      if (feeRaw) {
        const f = normalizeNumber(feeRaw);
        if (f.error || !(Number(f.value) >= 0)) {
          parseWarnings.push({ sheetName, rowNumber: r + 1, message: `合同 ${contractNo} 的收款明细第 ${r + 1} 行手续费无效：${f.error || '必须不小于 0'}` });
          continue;
        }
        fee = f.value;
      }
      const hits = orders.filter((o) => o.contract_no === contractNo);
      if (!hits.length) {
        parseWarnings.push({ sheetName, rowNumber: r + 1, message: `收款明细第 ${r + 1} 行的合同订单号「${contractNo}」在主表中找不到，已忽略` });
        continue;
      }
      if (hits.length > 1) {
        parseWarnings.push({ sheetName, rowNumber: r + 1, message: `合同订单号「${contractNo}」在主表中重复，收款明细第 ${r + 1} 行无法判断归属，已忽略` });
        continue;
      }
      const o = hits[0];
      if (!Array.isArray(o.payments)) o.payments = [];
      o.payments.push({ date: d.value, amount: n.value, fee });
      recalcPaymentFields(o);
      touched.add(o.id);
      detailAdded++;
    }
    sheetReports.push({
      sheetName,
      status: 'payments',
      headerRow: headerInfo.rowIndex + 1,
      rowCount: detailRows,
      addedCount: detailAdded,
      orderCount: 0,
    });
  }

  // Recompute derived totals/messages after extras have been attached.
  for (const o of orders) {
    if (!Array.isArray(o.payments)) o.payments = normalizePayments([]);
    recalcPaymentFields(o);
  }
  orders.forEach((o) => validateOrder(o, orders));
  orders.forEach((o) => { o.originally = stripForOriginal(o); });

  return {
    fileName,
    parsedAt: new Date().toISOString(),
    orders,
    sheetReports,
    parseWarnings,
    stats: {
      orderCount: orders.length,
      paymentCount: orders.reduce((s, o) => s + (o.payments?.length || 0), 0),
      invalidCount: orders.filter((o) => o.issues.length > 0).length,
      warningCount: orders.filter((o) => o.warnings.length > 0).length,
      salesNames: [...new Set(orders.map((o) => o.sales_name).filter(Boolean))],
      templateCounts: Object.fromEntries(
        TEMPLATES.map((t) => [t.code, orders.filter((o) => o.templateCode === t.code).length]).filter(([, n]) => n > 0),
      ),
    },
  };
}
