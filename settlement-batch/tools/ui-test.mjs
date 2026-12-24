import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import JSZip from 'jszip';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const URL = process.env.APP_URL || 'http://127.0.0.1:5180/';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const SHOTS = path.join(ROOT, 'qa-ui');
fs.mkdirSync(SHOTS, { recursive: true });

function assert(cond, msg) { if (!cond) throw new Error('ASSERT FAILED: ' + msg); }

const browser = await chromium.launch({ executablePath: EDGE, headless: true });
const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1500, height: 1040 }, locale: 'zh-CN' });
const page = await ctx.newPage();
const consoleErrors = [];
page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
page.on('pageerror', (err) => consoleErrors.push('PAGEERROR: ' + err.message));

await page.goto(URL, { waitUntil: 'networkidle' });
await page.screenshot({ path: path.join(SHOTS, '01-landing.png') });
await page.screenshot({ path: path.join(SHOTS, '01-landing-full.png'), fullPage: true });
assert(await page.getByRole('heading', { name: /一张 Excel/ }).isVisible(), 'landing headline');
console.log('landing OK');

await page.locator('input[type=file]').setInputFiles(path.join(ROOT, 'public/example.xlsx'));
await page.waitForSelector('.orders-table tbody tr');
await page.waitForTimeout(500);
const rowCount = await page.locator('.orders-table tbody tr').count();
assert(rowCount === 4, 'expected 4 example rows, got ' + rowCount);
await page.screenshot({ path: path.join(SHOTS, '02-workspace.png') });
await page.screenshot({ path: path.join(SHOTS, '02-workspace-full.png'), fullPage: true });
console.log('workspace OK, rows=', rowCount);

// open first order
await page.locator('.orders-table tbody tr').first().click();
await page.waitForSelector('.order-modal');
await page.waitForTimeout(500);
assert(await page.locator('.order-modal .doc-tab').count() === 6, 'six doc tabs');
await page.screenshot({ path: path.join(SHOTS, '03-order-invoice.png') });
console.log('order modal OK');

// cycle each doc preview
for (const label of ['合同', '承诺书', '确认书', '提单', '装箱单']) {
  await page.locator('.order-modal .doc-tab', { hasText: label }).first().click();
  await page.waitForTimeout(120);
  assert(await page.locator('.order-modal .paper').isVisible(), 'paper visible for ' + label);
}
await page.screenshot({ path: path.join(SHOTS, '04-order-packing.png') });
await page.locator('.order-modal .doc-tab', { hasText: '承诺书' }).first().click();
await page.screenshot({ path: path.join(SHOTS, '05-order-commitment.png') });

// edit one field and save
const contactInput = page.locator('#edit-responsible_person');
assert(await contactInput.inputValue() === 'Rowen', 'initial responsible person / invoice ATTN');
await contactInput.fill('QA Contact');
await page.waitForTimeout(300);
assert(await page.locator('.dirty-chip').isVisible(), 'dirty chip after edit');
await page.getByRole('button', { name: /保存修改/ }).click();
await page.waitForTimeout(700);
assert(await page.locator('.version-chip').innerText() === 'v2', 'version bumped to v2');
assert(await contactInput.inputValue() === 'QA Contact', 'form keeps edited contact after save');
await page.locator('.order-modal .doc-tab', { hasText: '发票' }).first().click();
await page.waitForTimeout(200);
assert(await page.locator('.order-modal').innerText().then((t) => t.includes('QA Contact')), 'invoice preview reflects edit');
await page.screenshot({ path: path.join(SHOTS, '06-order-edited.png') });
console.log('edit + save OK');

// verification
await page.getByRole('button', { name: /标记已核对/ }).click();
await page.waitForTimeout(350);
assert(await page.locator('.order-modal .status-pill.is-verified').count() > 0, 'verified pill in modal');
await page.locator('.order-modal .icon-btn[aria-label="关闭"]').click();
await page.waitForTimeout(300);
assert(await page.locator('.order-modal').count() === 0, 'modal closed');

// reload persists state
await page.reload({ waitUntil: 'networkidle' });
await page.waitForSelector('.orders-table tbody tr');
assert(await page.locator('.orders-table tbody tr').first().innerText().then((t) => t.includes('已核对')), 'verified persisted after reload');
await page.locator('.orders-table tbody tr').first().click();
await page.waitForSelector('.order-modal');
assert(await page.locator('#edit-responsible_person').inputValue() === 'QA Contact', 'edit persisted after reload');
assert(await page.locator('.version-chip').innerText() === 'v2', 'version persisted');
await page.locator('.order-modal .icon-btn[aria-label="关闭"]').click();
console.log('persistence OK');

// salesperson batch export dialog + download
await page.getByRole('button', { name: /按业务员批量导出/ }).click();
await page.waitForSelector('.sales-modal');
await page.screenshot({ path: path.join(SHOTS, '07-sales-export.png') });
const [download] = await Promise.all([
  page.waitForEvent('download', { timeout: 30000 }),
  page.getByRole('button', { name: /导出该业务员 ZIP/ }).first().click(),
]);
const dlPath = path.join(SHOTS, 'single-sales-export.zip');
await download.saveAs(dlPath);
const zip = await JSZip.loadAsync(fs.readFileSync(dlPath));
const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
console.log('sales export downloaded:', download.suggestedFilename(), 'entries=', names.length);
assert(names.filter((n) => n !== '导出清单.txt').every((n) => n.startsWith('李思/')), 'sales zip only contains 李思 folder');
assert(names.filter((n) => n.endsWith('.docx') || n.endsWith('.xlsx')).length === 6, '6 office docs');
assert(names.includes('导出清单.txt'), 'manifest included');
await page.waitForTimeout(500);

// mobile screenshots
await page.setViewportSize({ width: 390, height: 844 });
await page.reload({ waitUntil: 'networkidle' });
await page.waitForSelector('.orders-table tbody tr');
await page.screenshot({ path: path.join(SHOTS, '08-mobile-workspace.png'), fullPage: true });
await page.locator('.orders-table tbody tr').first().click();
await page.waitForSelector('.order-modal');
await page.waitForTimeout(500);
await page.screenshot({ path: path.join(SHOTS, '09-mobile-order.png'), fullPage: true });
await page.locator('.order-modal .icon-btn[aria-label="关闭"]').click();

console.log('console errors:', consoleErrors.length ? consoleErrors : 'none');
assert(consoleErrors.length === 0, 'no console errors');
await browser.close();
console.log('UI TEST PASSED');
