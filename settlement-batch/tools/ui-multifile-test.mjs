import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import JSZip from 'jszip';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const URL = process.env.APP_URL || 'http://127.0.0.1:5180/';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const browser = await chromium.launch({ executablePath: EDGE, headless: true });
const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1500, height: 1000 }, locale: 'zh-CN' });
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));
function assert(c, m) { if (!c) throw new Error('ASSERT FAILED: ' + m); }

await page.goto(URL, { waitUntil: 'networkidle' });
await page.locator('input[type=file]').setInputFiles([
  path.join(ROOT, 'qa-input/multi-a.xlsx'),
  path.join(ROOT, 'qa-input/multi-b.xlsx'),
]);
await page.waitForSelector('.orders-table tbody tr');
await page.waitForTimeout(500);
assert(await page.locator('.orders-table tbody tr').count() === 9, 'merged rows should be 9');
assert(await page.locator('.workspace-head h1').innerText() === '2 个 Excel 文件', 'batch title shows 2 files');
await page.locator('.orders-table tbody tr').first().click();
await page.waitForSelector('.order-modal');
assert(await page.locator('.order-modal .order-head-main .eyebrow').innerText().then((t) => t.includes('multi-a.xlsx')), 'source file name shown');
await page.screenshot({ path: path.join(ROOT, 'qa-ui/16-multifile-order.png') });
await page.locator('.order-modal .icon-btn[aria-label="关闭"]').click();
await page.waitForTimeout(250);
await page.getByRole('button', { name: /按业务员批量导出/ }).click();
await page.waitForSelector('.sales-modal');
const liRow = page.locator('.sales-row', { hasText: '李思' });
const [dl] = await Promise.all([
  page.waitForEvent('download', { timeout: 40000 }),
  liRow.locator('button.btn-primary').click(),
]);
const zipPath = path.join(ROOT, 'qa-ui/multifile-li-si.zip');
await dl.saveAs(zipPath);
const zip = await JSZip.loadAsync(fs.readFileSync(zipPath));
const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir && n !== '导出清单.txt');
assert(names.every((n) => n.startsWith('李思/')), 'only 李思');
assert(names.filter((n) => n.endsWith('.docx') || n.endsWith('.xlsx')).length === 12, '2 orders x 6 docs');
console.log('multi-file merge + salesperson export OK', dl.suggestedFilename());
assert(errors.length === 0, 'no console errors: ' + errors.join(' | '));
await browser.close();
console.log('MULTIFILE UI TEST PASSED');
