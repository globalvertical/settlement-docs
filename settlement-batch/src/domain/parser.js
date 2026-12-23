import * as XLSX from 'xlsx';
import { cleanText, hasOrderSignal, normalizeOrderRow, stripForOriginal, validateOrder } from './normalize.js';
import { HEADER_LOOKUP, normHeader, resolveTemplate, templateForSheet, TEMPLATES } from './schema.js';

const TEMPLATE_SHEETS = new Set(['使用说明', '填写选项', '示例', '说明']);

function findHeaderRow(rows) {
  const limit = Math.min(rows.length, 40);
  for (let r = 0; r < limit; r++) {
    const row = rows[r] || [];
    const map = {};
    let mapped = 0;
    row.forEach((cell, col) => {
      const key = HEADER_LOOKUP.get(normHeader(cell));
      if (key && map[key] === undefined) {
        map[key] = col;
        mapped++;
      }
    });
    if (map.contract_no !== undefined && (map.finance_template !== undefined || map.buyer_name !== undefined) && mapped >= 8) {
      return { rowIndex: r, map, mapped };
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

/**
 * Parse the uploaded workbook and return a deterministic order list.
 * The implementation deliberately uses displayed cell text (raw:false) so that
 * date cells formatted in Excel/WPS come through exactly as the user sees them
 * and are never shifted by a timezone round-trip.
 */
export function parseWorkbook(arrayBuffer, fileName = '') {
  const data = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);
  const wb = XLSX.read(data, { type: 'array', cellDates: false, cellNF: true, cellText: true });
  const orders = [];
  const sheetReports = [];

  wb.SheetNames.forEach((sheetName, sheetIndex) => {
    const ws = wb.Sheets[sheetName];
    if (!ws || !ws['!ref']) {
      sheetReports.push({ sheetName, status: 'empty', orderCount: 0 });
      return;
    }
    const rows = XLSX.utils.sheet_to_json(ws, {
      header: 1,
      raw: false,
      defval: '',
      blankrows: true,
      range: ws['!ref'],
    });
    const headerInfo = findHeaderRow(rows);
    if (!headerInfo) {
      if (!TEMPLATE_SHEETS.has(sheetName)) {
        sheetReports.push({ sheetName, status: 'no-header', orderCount: 0 });
      }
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
      // Detect a duplicated header alias / unknown template early.
      validateOrder(order);
      order.originally = stripForOriginal(order);
      orders.push(order);
      report.orderCount++;
    }
    sheetReports.push(report);
  });

  // Duplicate-contract warnings need the complete batch.
  orders.forEach((o) => validateOrder(o, orders));

  return {
    fileName,
    parsedAt: new Date().toISOString(),
    orders,
    sheetReports,
    stats: {
      orderCount: orders.length,
      invalidCount: orders.filter((o) => o.issues.length > 0).length,
      warningCount: orders.filter((o) => o.warnings.length > 0).length,
      salesNames: [...new Set(orders.map((o) => o.sales_name).filter(Boolean))],
      templateCounts: Object.fromEntries(
        TEMPLATES.map((t) => [t.code, orders.filter((o) => o.templateCode === t.code).length]).filter(([, n]) => n > 0),
      ),
    },
  };
}
