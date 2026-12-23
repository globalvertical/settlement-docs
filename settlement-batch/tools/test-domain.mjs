import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import { parseWorkbook } from '../src/domain/parser.js';
import { buildContext, validateContextIdentity } from '../src/domain/context.js';
import { generateAllDocuments, generateDocument, docInfoText } from '../src/domain/documents.js';
import { buildZip } from '../src/domain/export.js';
import { TEMPLATE_BY_CODE, DOCUMENTS, SAMPLES } from '../src/domain/schema.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const loader = async (rel) => new Uint8Array(fs.readFileSync(path.join(ROOT, 'public', rel)));
const toArrayBuffer = (buf) => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);

function assert(cond, msg) {
  if (!cond) throw new Error('ASSERT FAILED: ' + msg);
}

function bufferOf(blobOrBuffer) {
  if (blobOrBuffer instanceof Uint8Array) return blobOrBuffer;
  if (blobOrBuffer instanceof ArrayBuffer) return new Uint8Array(blobOrBuffer);
  return new Uint8Array(blobOrBuffer);
}

const example = fs.readFileSync(path.join(ROOT, 'public/example.xlsx'));
const parsed = parseWorkbook(toArrayBuffer(example), 'example.xlsx');
console.log('sheets:', parsed.sheetReports.map((r) => `${r.sheetName}:${r.status}:${r.orderCount}`).join(' | '));
console.log('orders:', parsed.orders.length, parsed.orders.map((o) => `${o.templateCode}:${o.contract_no}:${o.buyer_is_person}:${o.contract_date}`).join(' | '));
assert(parsed.orders.length === 4, 'example should contain 4 orders');
assert(parsed.orders.every((o) => o.issues.length === 0), 'example rows should have no blocking issues: ' + JSON.stringify(parsed.orders.flatMap((o) => o.issues)));
assert(parsed.orders.every((o) => o.contract_date !== '2026-11-07'), 'dates must not shift by timezone');
assert(parsed.orders[0].contract_date === '2026-11-08', 'first date ' + parsed.orders[0].contract_date);

for (const o of parsed.orders) {
  const ctx = buildContext(o);
  assert(ctx, 'context for ' + o.contract_no);
  const idIssues = validateContextIdentity(ctx);
  assert(idIssues.length === 0, 'identity check ' + o.contract_no + ': ' + idIssues);
  if (o.templateCode.startsWith('zaoyi')) {
    assert(ctx.seller_name_en === 'CHANGSHA ZAOYI IMPORTING EXPORTING CO.LTD.', 'zaoyi seller');
    assert(ctx.contract_account_no === '431302888143000011292', 'zaoyi contract account');
    assert(ctx.invoice_account_no === '431302888143000011292', 'zaoyi invoice account');
  } else {
    assert(ctx.seller_name_en === 'Changsha Global Walker Supply Chain Management Co., Ltd', 'global seller');
    assert(ctx.contract_account_no === '431302888013002600913', 'global contract account');
    assert(ctx.invoice_account_no === '431899991010004221226', 'global invoice account');
    assert(ctx.invoice_account_name === ctx.seller_name_en, 'global invoice account name corrected');
  }
  console.log('context OK', o.contract_no, o.finance_template, ctx.seller_name_cn, ctx.contract_account_no, ctx.invoice_account_no);
}

// blank template should parse to zero orders
const blank = fs.readFileSync(path.join(ROOT, 'public/template.xlsx'));
const parsedBlank = parseWorkbook(toArrayBuffer(blank), 'template.xlsx');
console.log('blank orders:', parsedBlank.orders.length, 'sheet reports:', parsedBlank.sheetReports.map((r) => `${r.sheetName}:${r.status}`).join('|'));
assert(parsedBlank.orders.length === 0, 'blank template must contain no orders');

const outDir = path.join(ROOT, 'qa-output');
fs.mkdirSync(outDir, { recursive: true });

for (const o of parsed.orders) {
  const docs = await generateAllDocuments(o, { loader });
  assert(docs.length === 6, 'six docs');
  const one = path.join(outDir, o.templateCode);
  fs.mkdirSync(one, { recursive: true });
  for (const d of docs) {
    const buf = bufferOf(d.buffer);
    fs.writeFileSync(path.join(one, d.fileName), buf);
    assert(buf.length > 1000, `doc too small ${d.fileName}`);
    console.log('doc', o.templateCode, d.fileName, buf.length);
  }
  fs.writeFileSync(path.join(one, '单证信息.txt'), '\uFEFF' + docInfoText(o));
}

// batch ZIP structure check
for (const mode of ['single', 'batch']) {
  const orders = mode === 'single' ? [parsed.orders[0]] : parsed.orders;
  const z = await buildZip(orders, { loader, mode });
  fs.writeFileSync(path.join(outDir, z.zipName), z.data);
  const zip = await JSZip.loadAsync(z.data);
  const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
  console.log('ZIP', mode, z.zipName, 'files', names.length);
  if (mode === 'single') {
    assert(names.length === 7, 'single zip should contain 6 docs + txt');
  } else {
    assert(names.length === 4 * 7 + 1, 'batch zip should contain per-order docs + manifest');
    for (const o of parsed.orders) {
      assert(names.some((n) => n.startsWith(`${o.sales_name}/`)), 'sales folder ' + o.sales_name);
    }
  }
}

// Batch export of one salesperson produces all of that person's contracts.
const sales = parsed.orders[0].sales_name;
const oneSales = await buildZip(parsed.orders.filter((o) => o.sales_name === sales), { loader, mode: 'batch' });
const z2 = await JSZip.loadAsync(oneSales.data);
const names2 = Object.keys(z2.files).filter((n) => !z2.files[n].dir);
assert(names2.filter((n) => n !== '导出清单.txt').every((n) => n.startsWith(`${sales}/`)), 'one-sales zip only that salesperson');
console.log('ONE SALES ZIP', oneSales.zipName, names2.length);
console.log('ALL DOMAIN TESTS PASSED');
