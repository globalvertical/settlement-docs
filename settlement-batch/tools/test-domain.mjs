import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import { parseWorkbook } from '../src/domain/parser.js';
import { buildContext, validateContextIdentity, dateCnSignature, localISODate } from '../src/domain/context.js';
import { generateAllDocuments, docInfoText } from '../src/domain/documents.js';
import { buildZip } from '../src/domain/export.js';
import { TEMPLATE_BY_CODE, FIELDS, EXCEL_COLUMNS } from '../src/domain/schema.js';
import { validateOrder, applyOrderDefaults, resolveCountryValue, normalizeDate } from '../src/domain/normalize.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const loader = async (rel) => new Uint8Array(fs.readFileSync(path.join(ROOT, 'public', rel)));
const toArrayBuffer = (buf) => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
const clone = (v) => JSON.parse(JSON.stringify(v));
let assertions = 0;

function assert(cond, msg) {
  assertions++;
  if (!cond) throw new Error('ASSERT FAILED: ' + msg);
}

function u8(blobOrBuffer) {
  if (blobOrBuffer instanceof Uint8Array) return blobOrBuffer;
  if (blobOrBuffer instanceof ArrayBuffer) return new Uint8Array(blobOrBuffer);
  return new Uint8Array(blobOrBuffer);
}

function hasAttn(text, name) {
  const escaped = String(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp('ATTN:\\s*' + escaped).test(text);
}

function decodeXml(s) {
  return s
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

function xmlText(xml) {
  return decodeXml(xml
    .replace(/<\/w:p>/g, '\n')
    .replace(/<w:tab\/>/g, '\t')
    .replace(/<w:br\/>/g, '\n')
    .replace(/<[^>]+>/g, ''));
}

async function readZip(buf) {
  return JSZip.loadAsync(u8(buf));
}

async function docxText(buf) {
  const zip = await readZip(buf);
  const parts = Object.keys(zip.files).filter((n) => /^word\/(document|header\d+|footer\d+)\.xml$/.test(n));
  let text = '';
  for (const name of parts) text += xmlText(await zip.file(name).async('string')) + '\n';
  return text;
}

async function docxXml(buf, name = 'word/document.xml') {
  const zip = await readZip(buf);
  return (await zip.file(name).async('string')) || '';
}

async function xlsxText(buf) {
  const wb = XLSX.read(buf, { type: 'array' });
  const out = [];
  for (const name of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: false, defval: '' });
    for (const r of rows) for (const c of r) if (String(c ?? '').trim()) out.push(String(c));
  }
  return out.join(' ');
}

async function assertNoLogoOrHeaderArtifacts(doc) {
  const zip = await readZip(doc.buffer);
  for (const name of Object.keys(zip.files)) {
    assert(!/(^|\/)media\//.test(name), `${doc.fileName} contains embedded media: ${name}`);
    if (/^word\/header\d+\.xml$/.test(name)) {
      const xml = await zip.file(name).async('string');
      assert(!/w:drawing|w:pict/.test(xml), `${doc.fileName} has a drawing in ${name}`);
      assert(!/logo|Global\s*vertical|Global Vertical/i.test(decodeXml(xml)), `${doc.fileName} has branding in header`);
    }
  }
}

const exampleBuf = fs.readFileSync(path.join(ROOT, 'public/example.xlsx'));
const example = parseWorkbook(toArrayBuffer(exampleBuf), 'example.xlsx');
assert(example.orders.length === 4, 'example should contain 4 orders');
assert(example.orders.every((o) => o.issues.length === 0), 'example rows must be issue-free: ' + JSON.stringify(example.orders.flatMap((o) => o.issues)));
assert(example.orders.every((o) => o.contract_date !== '2026-11-07'), 'dates must not shift by timezone');
assert(example.orders[0].contract_date === '2026-11-08', 'first date ' + example.orders[0].contract_date);
assert(example.orders.every((o) => Array.isArray(o.payments) && o.payments.length === 1), 'every example has one receipt');

// 手续费：银行水单实际入账 2892 + 手续费 8 = 合同/承诺书 2900；发票/确认书 2892。
const feeOrder = example.orders.find((o) => o.contract_no === 'WKJEAN261204101');
assert(feeOrder, 'fee sample exists');
assert(feeOrder.payments[0].amount === 2892 && feeOrder.payments[0].fee === 8, 'fee sample amounts');
assert(feeOrder.received_amount === 2892, 'derived net received_amount');
assert(feeOrder.first_payment_fee === 8, 'derived first_payment_fee');
let feeCtx = buildContext(feeOrder);
assert(feeCtx.invoice_amount === '2892', 'invoice amount net');
assert(feeCtx.contract_total === '2900', 'contract amount gross');
assert(feeCtx.payment_fee_total === 8, 'fee total');
assert(feeCtx.invoice_account_no === '431899991010004221226', 'global invoice account');
assert(feeCtx.invoice_account_name === feeCtx.seller_name_en, 'global invoice account name corrected');

// 各抬头卖方/账号自查
for (const o of example.orders) {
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
    assert(ctx.payment_fee_total !== undefined, 'global fee context');
  }
}

const blankFile = path.join(ROOT, 'public/template.xlsx');
const blank = parseWorkbook(toArrayBuffer(fs.readFileSync(blankFile)), 'template.xlsx');
assert(blank.orders.length === 0, 'blank template must contain no orders');
const blankWb = XLSX.read(fs.readFileSync(blankFile), { type: 'buffer' });
const blankWs = blankWb.Sheets['造谊-公司'];
assert(String(blankWs['L2']?.v || '').includes('海运/空运'), 'transport header present in new template');
assert(String(blankWs['L3']?.v ?? '').trim() === '', 'transport mode is deliberately not prefilled');
assert(normalizeDate('1/19/26').value === '2026-01-19', 'US display date parsing');
const noTransport = clone(example.orders[0]);
noTransport.transport_mode = '';
const normalizedNoTransport = applyOrderDefaults(noTransport);
validateOrder(normalizedNoTransport);
assert(normalizedNoTransport.transport_mode === '' && normalizedNoTransport.issues.some((i) => i.key === 'transport_mode'), 'blank transport mode must block, not default');
assert(FIELDS.length === 40, 'field count after removing optional channel-freight field');
assert(EXCEL_COLUMNS.length === 40, 'Excel column count after removing optional channel-freight field');
assert(!FIELDS.some((f) => f.key === 'channel_freight_estimate'), 'channel-freight estimate field removed');
assert(EXCEL_COLUMNS.filter((c) => c.section === 'reference').length === 20, 'reference block is A:T');
const blankHeaders = XLSX.utils.sheet_to_json(blankWs, { header: 1, range: 1 })[0].filter((w) => String(w ?? '').trim());
assert(blankHeaders.length === 40, 'template header has 40 labels');
assert(!blankHeaders.some((h) => String(h).includes('渠道发生运费')), 'template has no channel-freight column');
assert(String(blankHeaders[13]) === '货品名称*', 'goods now starts at column N');
assert(FIELDS.some((f) => f.key === 'goods_description_en'), 'english goods field');
assert(FIELDS.some((f) => f.key === 'first_payment_fee'), 'fee field');

// USD example: six docs per order, no CNY statement, no PDF.
const outDir = path.join(ROOT, 'qa-output');
fs.mkdirSync(outDir, { recursive: true });
for (const o of example.orders) {
  const docs = await generateAllDocuments(o, { loader });
  assert(docs.length === 6, 'six docs for USD order');
  assert(docs.every((d) => d.ext !== 'pdf'), 'never generate PDF');
  assert(docs.every((d) => !d.fileName.includes('跨境业务人民币结算收款说明')), 'no CNY statement for USD');
  for (const d of docs) {
    const buf = u8(d.buffer);
    assert(buf.length > 1000, `doc too small ${d.fileName}`);
    await assertNoLogoOrHeaderArtifacts(d);
  }
  const contract = docs.find((d) => d.docType === 'contract');
  const invoice = docs.find((d) => d.docType === 'invoice');
  const commitment = docs.find((d) => d.docType === 'commitment');
  const confirmation = docs.find((d) => d.docType === 'confirmation');
  if (o.contract_no === 'WKJEAN261204101') {
    assert(contract.fileName.includes('_2900USD_'), 'contract name uses gross amount');
    assert(commitment.fileName.includes('_2900USD_'), 'commitment name uses gross amount');
    assert(invoice.fileName.includes('_2892USD_'), 'invoice name uses net amount');
    assert(confirmation.fileName.includes('_2892USD_'), 'confirmation name uses net amount');
    const contractText = await docxText(contract.buffer);
    assert(contractText.includes('2900') && !contractText.includes('2892'), 'contract uses gross amount');
    assert((await docxText(commitment.buffer)).includes('USD2900'), 'commitment uses gross amount');
    assert((await xlsxText(invoice.buffer)).includes('2892'), 'invoice uses net amount');
    assert((await docxText(confirmation.buffer)).includes('USD2892'), 'confirmation uses net amount');
  }
  const em = path.join(outDir, o.templateCode);
  fs.mkdirSync(em, { recursive: true });
  for (const d of docs) fs.writeFileSync(path.join(em, d.fileName), u8(d.buffer));
  fs.writeFileSync(path.join(em, '单证信息.txt'), '\uFEFF' + docInfoText(o));
}

// Commitment: single paragraph, generic "付款公司没有公章", upload date, same person as invoice ATTN.
const cnyBuf = fs.readFileSync(path.join(ROOT, 'public/example-cny.xlsx'));
const cny = parseWorkbook(toArrayBuffer(cnyBuf), 'example-cny.xlsx');
assert(cny.orders.length === 2, 'two CNY orders');
assert(cny.orders.every((o) => o.issues.length === 0), 'CNY example issue-free');
const multiOrder = cny.orders.find((o) => o.contract_no === 'WKCNY26122401');
const airOrder = cny.orders.find((o) => o.contract_no === 'WKCNY26122402');
assert(multiOrder.payments.length === 2, 'two receipts merged from 收款明细');
assert(multiOrder.payments[0].date === '2026-12-18' && multiOrder.payments[0].amount === 19219, 'first receipt');
assert(multiOrder.payments[1].date === '2026-12-18' && multiOrder.payments[1].amount === 49935, 'second receipt');
assert(multiOrder.payment_date === '2026-12-18' && multiOrder.received_amount === 69154, 'derived multi totals');
const multiCtx = buildContext(multiOrder);
assert(multiCtx.cny_bop_code === '222011', 'sea BOP 222011');
assert(multiCtx.country_cn === '中国香港', 'country alias resolution');
const airCtx = buildContext(airOrder);
assert(airCtx.cny_bop_code === '222021', 'air BOP 222021');
assert(airCtx.country_cn === '澳大利亚' && airCtx.destination_label === 'AUS', 'country code mapping');

const cnyDocs = await generateAllDocuments(multiOrder, { loader });
assert(cnyDocs.length === 7, 'CNY order gets seventh document');
assert(cnyDocs.some((d) => d.docType === 'cny_statement' && d.ext === 'docx'), 'CNY statement docx');
assert(cnyDocs.every((d) => d.ext !== 'pdf'), 'no PDF');
const cnyStatement = cnyDocs.find((d) => d.docType === 'cny_statement');
const statementText = await docxText(cnyStatement.buffer);
assert(statementText.includes('222011'), 'CNY statement BOP code');
assert(statementText.includes('91430105MA4L18LP9E'), 'CNY statement seller code');
assert(statementText.includes('69154.00'), 'CNY statement total');
assert(statementText.includes('2026年12月18日'), 'CNY statement first receipt date');
assert(statementText.includes('RMB19219') && statementText.includes('RMB49935'), 'CNY statement lists each receipt');
assert(statementText.includes('分笔收款'), 'CNY statement multi-receipt remark');

const airDocs = await generateAllDocuments(airOrder, { loader });
const airStatement = airDocs.find((d) => d.docType === 'cny_statement');
const airText = await docxText(airStatement.buffer);
assert(airText.includes('222021'), 'air BOP code in statement');
assert(airText.includes('91430105MADBD6TW45'), 'global seller code');
const airBl = airDocs.find((d) => d.docType === 'bill_of_lading');
assert(airBl, 'air order has a bill_of_lading document');
assert(airBl.label.includes('Air Waybill'), 'air B/L label is Air Waybill');
assert(airBl.fileName.includes('_空运提单_') && airBl.ext === 'xlsx', 'air B/L file label/extension');
assert(!airDocs.some((d) => d.fileName.includes('_提单_') && d.ext === 'xlsx'), 'air order must not use the sea B/L label');
assert(airCtx.air_departure === 'SHENZHEN', 'air departure airport');
assert(airCtx.air_routing === 'CN-AUS', 'air routing CN-AUS');
assert(airCtx.air_destination === 'MELBOURNE,AUSTRALIA', 'air destination');
assert(airCtx.air_pieces === '18', 'air pieces');
assert(airCtx.air_gross_weight === '210' && airCtx.air_chargeable_weight === '210', 'air weights');
assert(airCtx.air_rate_class === 'Q' && airCtx.air_weight_unit === 'K', 'air rate class/unit');
assert(airCtx.air_rate_charge === '23500RMB', 'air rate/charge equals received/invoice amount');
assert(airCtx.air_nature === '2.8CBM', 'air nature/volume');
const airZip = await readZip(airBl.buffer);
assert(airZip.file('xl/drawings/drawing1.xml'), 'air waybill drawing/shape layer preserved');
assert(!(await airZip.file('xl/sharedStrings.xml').async('string')).includes('{{'), 'no unrendered air tokens');
const airCellsText = await xlsxText(airBl.buffer);
assert(airCellsText.includes('Air Waybill'), 'air waybill title');
assert(airCellsText.includes('Company name:Changsha Global Walker'), 'air shipper name');
assert(airCellsText.includes('SKYBRIDGE PTY LTD') && airCellsText.includes('Attn: Liam Chen'), 'air consignee/attn');
assert(airCellsText.includes('SHENZHEN') && airCellsText.includes('MELBOURNE,AUSTRALIA'), 'air airport fields');
assert(airCellsText.includes('23500RMB') && airCellsText.includes('2.8CBM'), 'air charge/volume');
const seaBl = cnyDocs.find((d) => d.docType === 'bill_of_lading');
assert(seaBl.label === '提单' && seaBl.fileName.includes('_提单_'), 'sea order keeps the sea B/L name');
assert((await xlsxText(seaBl.buffer)).includes('BILL OF LADING'), 'sea order uses the sea B/L form');

for (const o of cny.orders) {
  const docs = await generateAllDocuments(o, { loader });
  for (const d of docs) await assertNoLogoOrHeaderArtifacts(d);
  const commitment = docs.find((d) => d.docType === 'commitment');
  const confirmation = docs.find((d) => d.docType === 'confirmation');
  const invoice = docs.find((d) => d.docType === 'invoice');
  const packing = docs.find((d) => d.docType === 'packing_list');
  const cText = await docxText(commitment.buffer);
  const confText = await docxText(confirmation.buffer);
  const invText = await xlsxText(invoice.buffer);

  // single paragraph: the sentence containing 共同承担 also contains the receipt sentence and no-seal clause
  const xml = await docxXml(commitment.buffer);
  const paragraphs = xml.split('</w:p>').map(xmlText);
  const bodyParagraphs = paragraphs.filter((p) => p.includes('共同承担'));
  assert(bodyParagraphs.length === 1, 'commitment body should be one paragraph');
  assert(bodyParagraphs[0].includes('收到') && bodyParagraphs[0].includes('没有公章'), 'commitment body not split');
  assert(cText.includes('因付款公司没有公章'), 'generic no-seal wording');
  assert(!cText.includes(`因${o.buyer_name}没有公章`), 'no specific payer company in no-seal clause');
  // date = upload day, not issue_date
  const originalProcess = o.process_date;
  o.process_date = '2026-12-23';
  const ctx23 = buildContext(o);
  assert(ctx23.commitment_date_cn === dateCnSignature('2026-12-23'), 'commitment date formatting');
  const docs23 = await generateAllDocuments(o, { loader });
  const ct23 = await docxText(docs23.find((d) => d.docType === 'commitment').buffer);
  assert(ct23.includes(dateCnSignature('2026-12-23')), 'commitment date is process day');
  assert(!ct23.includes(dateCnSignature('2026-12-24')), 'commitment date is not arbitrary issue date');
  o.process_date = originalProcess;

  // Invoice ATTN === commitment 负责人 and the invoice is English-only.
  const oCtx = buildContext(o);
  assert(cText.includes(`负责人${oCtx.responsible_person}签字`), 'commitment uses invoice ATTN person');
  assert(hasAttn(invText, oCtx.sales_name_en), 'invoice shipper ATTN from English name');
  assert(hasAttn(invText, oCtx.responsible_person), 'invoice consignee ATTN equals commitment responsible');
  assert(!/[\u3400-\u9fff]/.test(invText), 'invoice has no Chinese text');

  // Confirmation payer is the bank-slip payer, not the invoice ATTN.
  if (o.contract_no === 'WKCNY26122401') {
    assert(confText.includes('汇款人：HARBOR TRADING CO'), 'confirmation payer from bank slip');
    assert(!confText.includes('汇款人：Mia Chan'), 'confirmation payer must not be invoice ATTN');
    assert(confText.includes('RMB19219') && confText.includes('RMB49935'), 'confirmation lists each payment');
    assert(confText.includes('合计 RMB69154'), 'confirmation multi total');
  }

  // Packing list: N.W blank; units on G.W/Meas.
  const pCtx = buildContext(o);
  assert(pCtx.packing_net_weight === '', 'packing list N.W is blank');
  assert(pCtx.packing_gross_weight.includes('KGS'), 'packing list weight unit');
  assert(pCtx.packing_volume.includes('CBM'), 'packing list volume unit');
}

// N.W / units / English goods / pinyin fallback / fee math (synthetic edits)
const synthBase = clone(multiOrder);
synthBase.process_date = '2026-12-23';
synthBase.sales_name = '余海龙';
synthBase.sales_name_en = '';
synthBase.responsible_person = '余海龙';
synthBase.goods_description = '栅栏';
synthBase.goods_description_en = '';
synthBase.gross_weight = '358kg';
synthBase.volume = '3.3cbm';
synthBase.net_weight = '315 KGS'; // old data column; must be ignored and N.W left blank
synthBase.payments = [
  { date: '2026-12-18', amount: 1000, fee: 8 },
  { date: '2026-12-19', amount: 2000, fee: 12 },
];
const synth = applyOrderDefaults(synthBase);
validateOrder(synth);
assert(synth.issues.some((i) => i.key === 'goods_description_en'), 'Chinese goods without English name must be blocked');
assert(synth.gross_weight === '358 KGS' && synth.volume === '3.3 CBM', 'unit normalization');
synth.goods_description_en = 'Fence';
validateOrder(synth);
assert(!synth.issues.some((i) => i.key === 'goods_description_en'), 'English goods clears validation');
const synthCtx = buildContext(synth);
assert(synthCtx.goods_description === 'Fence', 'English product name used');
assert(synthCtx.sales_name_en === 'Yu Hai Long', 'pinyin fallback for sales ATTN');
assert(synthCtx.responsible_person === 'Yu Hai Long', 'pinyin fallback for invoice ATTN and commitment');
assert(synthCtx.invoice_amount === '3000' && synthCtx.contract_total === '3020', 'gross/net fee math');
assert(synthCtx.packing_net_weight === '', 'N.W left blank');
assert(!synth.issues.length, 'synthetic order issue-free after correction');
const sDocs = await generateAllDocuments(synth, { loader });
const sInvText = await xlsxText(sDocs.find((d) => d.docType === 'invoice').buffer);
const sContractText = await docxText(sDocs.find((d) => d.docType === 'contract').buffer);
assert(hasAttn(sInvText, 'Yu Hai Long'), 'invoice ATTN pinyin fallback');
assert(sInvText.includes('Fence') && !sInvText.includes('栅栏'), 'invoice uses English product name');
assert(sContractText.includes('Fence') && !sContractText.includes('栅栏'), 'contract uses English product name');

// ZIPs: no PDFs anywhere; CNY adds the statement; manifest shows fees.
const oneCny = await buildZip([multiOrder], { loader, mode: 'single' });
const oneCnyZip = await JSZip.loadAsync(oneCny.data);
const oneNames = Object.keys(oneCnyZip.files).filter((n) => !oneCnyZip.files[n].dir);
assert(oneNames.length === 8, 'CNY single zip = 7 docs + info');
assert(oneNames.some((n) => n.endsWith('.docx') && n.includes('跨境业务人民币结算收款说明')), 'CNY statement in zip');
assert(oneNames.every((n) => !n.endsWith('.pdf')), 'no PDF in zip');

const fullCny = await buildZip(cny.orders, { loader, mode: 'batch' });
const fullCnyZip = await JSZip.loadAsync(fullCny.data);
const fullCnyNames = Object.keys(fullCnyZip.files).filter((n) => !fullCnyZip.files[n].dir);
assert(fullCnyNames.length === 2 * 8 + 1, 'CNY batch zip contains 2 orders + manifest');
assert(fullCnyNames.some((n) => n.includes('WKCNY26122402_空运提单_') && n.endsWith('.xlsx')), 'air order exports under 空运提单 in batch ZIP');
assert(fullCnyNames.every((n) => !n.endsWith('.pdf')), 'batch ZIP no PDF');

const fullUsd = await buildZip(example.orders, { loader, mode: 'batch' });
const fullUsdZip = await JSZip.loadAsync(fullUsd.data);
const manifest = await fullUsdZip.file('导出清单.txt').async('string');
assert(manifest.includes('不含手续费') && manifest.includes('含手续费'), 'manifest shows fee amounts');
assert(manifest.includes('2900') && manifest.includes('2892'), 'manifest shows gross and net for fee order');
const usdNames = Object.keys(fullUsdZip.files).filter((n) => !fullUsdZip.files[n].dir);
assert(usdNames.length === 4 * 7 + 1, 'USD batch zip size');

// Old batch compatibility: no payments array, legacy country/contact fields.
const legacy = clone(example.orders[0]);
delete legacy.payments;
legacy.payment_date = '2026-12-14';
legacy.received_amount = 2054;
legacy.country = '';
legacy.country_cn = '美国';
legacy.country = resolveCountryValue(legacy.country_cn).value;
legacy.buyer_contact = 'Legacy Contact';
legacy.responsible_person = '';
legacy.payments = [{ date: '2026-12-14', amount: 2054, fee: 0 }];
const migrated = applyOrderDefaults(legacy);
validateOrder(migrated);
assert(migrated.payments.length === 1 && migrated.country === '美国', 'legacy migration keeps payment and country');
assert(migrated.responsible_person === 'Legacy Contact', 'legacy contact migration');

console.log(`ALL DOMAIN TESTS PASSED (${assertions} assertions)`);
