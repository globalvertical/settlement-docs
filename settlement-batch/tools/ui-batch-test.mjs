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
const browser = await chromium.launch({ executablePath: EDGE, headless: true });
const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1500, height: 1040 }, locale: 'zh-CN' });
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));
function assert(c, m) { if (!c) throw new Error('ASSERT FAILED: ' + m); }

await page.goto(URL, { waitUntil: 'networkidle' });
await page.screenshot({ path: path.join(SHOTS, '10-landing-logo.png') });
await page.locator('input[type=file]').setInputFiles(path.join(ROOT, 'qa-input/batch-9.xlsx'));
await page.waitForSelector('.orders-table tbody tr');
await page.waitForTimeout(600);
assert(await page.locator('.orders-table tbody tr').count() === 9, '9 rows');
await page.screenshot({ path: path.join(SHOTS, '11-workspace-9.png') });
console.log('9-row workspace OK');

await page.getByRole('button', { name: /按业务员批量导出/ }).click();
await page.waitForSelector('.sales-modal');
await page.waitForTimeout(450);
await page.screenshot({ path: path.join(SHOTS, '12-sales-modal.png') });
const liRow = page.locator('.sales-row', { hasText: '李思' });
assert((await liRow.locator('button.btn-primary').count()) === 1, '李思 export button');
const [dl] = await Promise.all([
  page.waitForEvent('download', { timeout: 40000 }),
  liRow.locator('button.btn-primary').click(),
]);
const zipPath = path.join(SHOTS, 'li-si-batch.zip');
await dl.saveAs(zipPath);
const zip = await JSZip.loadAsync(fs.readFileSync(zipPath));
const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
const folders = [...new Set(names.filter((n) => n.includes('/')).map((n) => n.split('/').slice(0, 2).join('/')))];
console.log('李思 ZIP:', dl.suggestedFilename(), 'files', names.length, 'folders', folders);
assert(names.filter((n) => n !== '导出清单.txt').every((n) => n.startsWith('李思/')), 'only 李思');
assert(folders.length === 2, 'two order folders for 李思');
assert(folders.some((f) => f.includes('WKLEILA261211')), 'first contract folder');
assert(folders.some((f) => f.includes('WKLEILA270102')), 'second contract folder');
assert(names.filter((n) => n.endsWith('.docx') || n.endsWith('.xlsx')).length === 12, '12 office docs');
assert(names.some((n) => n.includes('WKLEILA270102') && n.endsWith('单证信息.txt')), 'per-order info');
console.log('multi-order salesperson export OK');

// verify inside zip that second order's docs carry the right title and customer
const info2 = await zip.file(names.find((n) => n.includes('WKLEILA270102') && n.endsWith('单证信息.txt'))).async('string');
assert(info2.includes('GOLDEN HARBOR LLC'), 'info includes second customer');
assert(info2.includes('造谊收款-公司模板'), 'info includes template');
assert(info2.includes('431302888143000011292'), 'info includes account');

// select all valid and export combined ZIP
await page.waitForTimeout(500);
await page.locator('.orders-table thead input[type=checkbox]').check();
const [dl2] = await Promise.all([
  page.waitForEvent('download', { timeout: 60000 }),
  page.getByRole('button', { name: /导出所选/ }).click(),
]);
const combinedPath = path.join(SHOTS, 'all-9-selected.zip');
await dl2.saveAs(combinedPath);
const zip2 = await JSZip.loadAsync(fs.readFileSync(combinedPath));
const names2 = Object.keys(zip2.files).filter((n) => !zip2.files[n].dir);
const salesFolders = [...new Set(names2.filter((n) => n !== '导出清单.txt').map((n) => n.split('/')[0]))];
console.log('combined ZIP:', dl2.suggestedFilename(), 'files', names2.length, 'sales folders', salesFolders);
assert(salesFolders.length === 5, 'combined ZIP has 5 salesperson folders');
assert(names2.filter((n) => n.endsWith('.docx') || n.endsWith('.xlsx')).length === 54, '54 office docs for 9 orders');
console.log('combined export OK');

console.log('console errors:', errors.length ? errors : 'none');
assert(errors.length === 0, 'no console errors');
await browser.close();
console.log('BATCH UI TEST PASSED');
