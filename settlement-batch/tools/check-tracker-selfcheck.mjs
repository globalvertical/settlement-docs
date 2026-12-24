import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseWorkbook } from '../src/domain/parser.js';

/**
 * Data-health self-check for the user's old 21-column tracker workbook.
 *
 * Usage:
 *   node tools/check-tracker-selfcheck.mjs ["E:\...\美金结汇资料推进（收款一组）.xlsx"]
 *
 * It only reads the file: it reports which rows the web parser recognizes and
 * which mandatory fields (required by the new 41-column template) are absent.
 * A non-zero exit means at least one row cannot generate compliant documents
 * as-is. It does not fabricate missing contract numbers/dates/IDs.
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const file = process.argv[2] || 'E:\\结汇资料\\参考数据\\美金结汇资料推进（收款一组）.xlsx';
if (!fs.existsSync(file)) {
  console.error('File not found:', file);
  process.exit(2);
}
const raw = fs.readFileSync(file);
const parsed = parseWorkbook(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength), path.basename(file));
const orders = parsed.orders;
const invalid = orders.filter((o) => o.issues.length);
const withContract = orders.filter((o) => String(o.contract_no || '').trim());
const issueCounts = {};
for (const o of orders) {
  for (const issue of o.issues) issueCounts[issue.key] = (issueCounts[issue.key] || 0) + 1;
}
const rows = orders.map((o) => ({
  row: o.source?.rowNumber || null,
  sales: o.sales_name || '',
  contractNo: o.contract_no || '',
  hasContractNo: Boolean(String(o.contract_no || '').trim()),
  issueCount: o.issues.length,
  issues: o.issues.map((i) => i.key),
}));
const report = {
  file,
  businessRows: orders.length,
  withContractNo: withContract.length,
  withoutContractNo: orders.length - withContract.length,
  invalidRows: invalid.length,
  readyRows: orders.length - invalid.length,
  sheets: parsed.sheetReports.map((s) => ({ sheet: s.sheetName, status: s.status, rows: s.orderCount })),
  missingFieldCounts: issueCounts,
  rows,
};
fs.mkdirSync(path.join(ROOT, 'qa-selfcheck'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'qa-selfcheck', 'tracker-check.json'), JSON.stringify(report, null, 2), 'utf8');
console.log(JSON.stringify({
  file,
  businessRows: report.businessRows,
  withContractNo: report.withContractNo,
  withoutContractNo: report.withoutContractNo,
  invalidRows: report.invalidRows,
  readyRows: report.readyRows,
  missingFieldCounts: report.missingFieldCounts,
}, null, 2));
if (report.invalidRows) {
  console.log('At least one row still lacks mandatory fields. Fill the new template columns or supply the missing source data before using this file as a full end-to-end test.');
  process.exit(1);
}
console.log('All rows have the mandatory columns and can be generated end-to-end.');
