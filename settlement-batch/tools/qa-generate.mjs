import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import { parseWorkbook } from '../src/domain/parser.js';
import { generateAllDocuments, docInfoText } from '../src/domain/documents.js';
import { buildZip } from '../src/domain/export.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const loader = async (rel) => new Uint8Array(fs.readFileSync(path.join(ROOT, 'public', rel)));

async function runBatch(workbookRel, outRel, { perSales = false } = {}) {
  const raw = fs.readFileSync(path.join(ROOT, workbookRel));
  const ab = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
  const parsed = parseWorkbook(ab, path.basename(workbookRel));
  const invalid = parsed.orders.filter((o) => o.issues.length);
  if (invalid.length) throw new Error('invalid rows in ' + workbookRel + ': ' + JSON.stringify(invalid[0].issues));
  const out = path.join(ROOT, outRel);
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  for (const order of parsed.orders) {
    const docs = await generateAllDocuments(order, { loader });
    const folder = perSales
      ? path.join(out, order.sales_name, `${order.contract_no}_${order.buyer_name}`)
      : path.join(out, order.templateCode);
    fs.mkdirSync(folder, { recursive: true });
    for (const d of docs) fs.writeFileSync(path.join(folder, d.fileName), d.buffer);
    fs.writeFileSync(path.join(folder, `单证信息.txt`), '\uFEFF' + docInfoText(order));
  }
  return parsed.orders;
}

const four = await runBatch('public/example.xlsx', 'qa-output', { perSales: false });
const cny = await runBatch('public/example-cny.xlsx', 'qa-cny-out', { perSales: false });
const nine = await runBatch('qa-input/batch-9.xlsx', 'qa-batch-out', { perSales: true });
const singles = [...new Set(nine.map((o) => o.sales_name))];
for (const sales of singles) {
  const orders = nine.filter((o) => o.sales_name === sales);
  const z = await buildZip(orders, { loader, mode: 'batch' });
  fs.writeFileSync(path.join(ROOT, 'qa-batch-out', `ZIP_${sales}_${orders.length}单.zip`), z.data);
  console.log('sales ZIP', sales, orders.length, z.zipName, z.data.length);
}
const all = await buildZip(nine, { loader, mode: 'batch' });
fs.writeFileSync(path.join(ROOT, 'qa-batch-out', `ZIP_全部_${nine.length}单.zip`), all.data);
console.log('four orders:', four.length, 'CNY orders:', cny.length, 'nine orders:', nine.length, 'all ZIP bytes:', all.data.length);

const referenceOut = path.join(ROOT, 'qa-output', 'four-orders.zip');
const z4 = await buildZip(four, { loader, mode: 'batch' });
fs.writeFileSync(referenceOut, z4.data);
console.log('wrote', referenceOut);
