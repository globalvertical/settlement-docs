import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const URL = process.env.APP_URL || 'http://127.0.0.1:5180/';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const browser = await chromium.launch({ executablePath: EDGE, headless: true });
const ctx = await browser.newContext({ viewport: { width: 1500, height: 1000 }, locale: 'zh-CN' });
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));
function assert(c, m) { if (!c) throw new Error('ASSERT FAILED: ' + m); }

await page.goto(URL, { waitUntil: 'networkidle' });
await page.locator('input[type=file]').setInputFiles(path.join(ROOT, 'qa-input/batch-9-invalid.xlsx'));
await page.waitForSelector('.orders-table tbody tr');
await page.waitForTimeout(400);
assert(await page.locator('.orders-table tbody tr').count() === 9, '9 rows loaded even with invalid row');
const invalidRow = page.locator('.orders-table tbody tr.row-invalid');
assert(await invalidRow.count() === 1, 'one invalid row');
await invalidRow.click();
await page.waitForSelector('.order-modal');
await page.waitForTimeout(400);
assert(await page.locator('.edit-pane .fix-chip').innerText().then((t) => t.includes('需修正')), 'fix chip visible');
assert(await page.locator('.issue-banner.error').count() > 0, 'issue banner visible');
assert(await page.getByRole('button', { name: /保存修改/ }).isDisabled(), 'save disabled while invalid');
await page.screenshot({ path: path.join(ROOT, 'qa-ui/14-invalid-order.png') });
await page.locator('.order-modal .icon-btn[aria-label="关闭"]').click();
await page.waitForTimeout(250);
// The invalid row is not selectable; sales export for 李思 must be blocked.
const checkbox = invalidRow.locator('input[type=checkbox]');
assert(await checkbox.isDisabled(), 'invalid row checkbox disabled');
await page.getByRole('button', { name: /按业务员批量导出/ }).click();
await page.waitForSelector('.sales-modal');
const liRow = page.locator('.sales-row', { hasText: '李思' });
assert(await liRow.getByRole('button', { name: /导出该业务员 ZIP/ }).isDisabled(), '李思 export disabled');
assert(await liRow.locator('.text-link.danger').isVisible(), 'issue link visible');
await page.screenshot({ path: path.join(ROOT, 'qa-ui/15-invalid-sales-modal.png') });
console.log('invalid row UI behavior OK');
console.log('console errors:', errors.length ? errors : 'none');
assert(errors.length === 0, 'no console errors');
await browser.close();
