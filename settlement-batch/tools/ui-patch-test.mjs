import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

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
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));

await page.goto(URL, { waitUntil: 'networkidle' });
await page.locator('input[type=file]').setInputFiles(path.join(ROOT, 'public/example-cny.xlsx'));
await page.waitForSelector('.orders-table tbody tr');
await page.waitForTimeout(500);
assert(await page.locator('.orders-table tbody tr').count() === 2, 'two CNY example rows');

// Open the multi-receipt CNY order.
const multiRow = page.locator('.orders-table tbody tr', { hasText: 'WKCNY26122401' });
await multiRow.click();
await page.waitForSelector('.order-modal');
await page.waitForTimeout(400);
assert(await page.locator('.order-modal .doc-tab').count() === 7, 'CNY order has 7 tabs');
assert(await page.locator('.order-modal .doc-tab', { hasText: '收款说明' }).count() === 1, 'CNY statement tab');
assert(await page.locator('.payments-editor .payment-row').count() === 2, 'two receipt rows');
const amountInputs = page.locator('.payments-editor input[type=number]');
const values = await amountInputs.evaluateAll((els) => els.map((e) => e.value));
assert(values.includes('19219') && values.includes('49935'), 'payment amounts in editor: ' + values);
assert((await page.locator('.payments-head').innerText()).includes('RMB 69,154'), 'net total shown');
await page.screenshot({ path: path.join(SHOTS, '20-cny-order.png') });

// Multi-receipt confirmation preview: list both net payments and the bank-slip payer.
await page.locator('.order-modal .doc-tab', { hasText: '确认书' }).click();
await page.waitForTimeout(200);
let letterText = await page.locator('.order-modal .doc-letter').innerText();
assert(letterText.includes('RMB19219') && letterText.includes('RMB49935'), 'confirmation shows each payment');
assert(letterText.includes('合计 RMB69154'), 'confirmation shows total');
assert(letterText.includes('汇款人：HARBOR TRADING CO'), 'confirmation payer is bank slip payer');
assert(!letterText.includes('汇款人：Mia Chan'), 'confirmation payer is not invoice ATTN');

// Commitment preview: one body paragraph, generic no-seal clause, upload date, gross amount.
await page.locator('.order-modal .doc-tab', { hasText: '承诺书' }).click();
await page.waitForTimeout(200);
letterText = await page.locator('.order-modal .doc-letter').innerText();
assert(letterText.includes('因付款公司没有公章'), 'generic company no-seal wording');
assert(!letterText.includes('因HARBOR TRADING CO没有公章'), 'no specific buyer name in no-seal clause');
assert(letterText.includes('负责人Mia Chan签字'), 'commitment responsible equals invoice ATTN');
assert(letterText.includes('2026 年12 月24 日'), 'commitment date is upload day');
assert(await page.locator('.order-modal .doc-letter > p').count() === 1, 'commitment body is a single paragraph');
await page.screenshot({ path: path.join(SHOTS, '21-cny-commitment.png') });

// CNY statement preview.
await page.locator('.order-modal .doc-tab', { hasText: '收款说明' }).click();
await page.waitForTimeout(200);
const cnyText = await page.locator('.order-modal .doc-cny').innerText();
assert(cnyText.includes('222011'), 'CNY statement preview BOP');
assert(cnyText.includes('69154.00'), 'CNY statement preview amount');
assert(cnyText.includes('分笔收款'), 'CNY statement preview multi remark');
assert(cnyText.includes('91430105MA4L18LP9E'), 'CNY statement preview seller code');
await page.screenshot({ path: path.join(SHOTS, '22-cny-statement.png') });

// Currency is dynamic: switching the draft to USD removes the CNY-only tab.
await page.locator('#edit-currency').selectOption('USD');
await page.waitForTimeout(300);
assert(await page.locator('.order-modal .doc-tab').count() === 6, 'USD draft drops CNY tab');
await page.locator('#edit-currency').selectOption('CNY');
await page.waitForTimeout(300);
assert(await page.locator('.order-modal .doc-tab').count() === 7, 'CNY draft restores CNY tab');

// Adding/removing a third receipt.
await page.getByRole('button', { name: /添加一笔收款/ }).click();
assert(await page.locator('.payments-editor .payment-row').count() === 3, 'add receipt row');
await page.locator('.payments-editor .payment-row').nth(2).locator('.payment-remove').click();
assert(await page.locator('.payments-editor .payment-row').count() === 2, 'remove receipt row');
await page.locator('.order-modal .icon-btn[aria-label="关闭"]').click();

// Air order: the same "提单" document must switch to the Air Waybill form.
const seaRowText = await multiRow.innerText();
assert(seaRowText.includes('海运'), 'sea row shows sea transport chip');
const airRow = page.locator('.orders-table tbody tr', { hasText: 'WKCNY26122402' });
const airRowText = await airRow.innerText();
assert(airRowText.includes('空运'), 'air row shows air transport chip');
await airRow.click();
await page.waitForSelector('.order-modal');
await page.waitForTimeout(450);
assert(await page.locator('#edit-channel_freight_estimate').count() === 0, 'optional channel-freight field removed from editor');
assert(await page.locator('.order-modal .doc-tab').count() === 7, 'air CNY order has CNY statement tab');
assert(await page.locator('.order-modal .doc-tab', { hasText: '空运提单' }).count() === 1, 'air order has Air Waybill tab');
await page.locator('.order-modal .doc-tab', { hasText: '空运提单' }).click();
await page.waitForTimeout(250);
assert(await page.locator('.order-modal .doc-air').isVisible(), 'air waybill preview visible');
assert(await page.locator('.order-modal .doc-bl').count() === 0, 'air preview does not show sea B/L');
const airPreviewText = await page.locator('.order-modal .doc-air').innerText();
assert(airPreviewText.includes('Air Waybill'), 'air preview title');
assert(airPreviewText.includes('SKYBRIDGE PTY LTD'), 'air preview consignee');
assert(airPreviewText.includes('Attn: Liam Chen'), 'air preview ATTN');
assert(airPreviewText.includes('SHENZHEN') && airPreviewText.includes('MELBOURNE,AUSTRALIA'), 'air preview airports');
assert(airPreviewText.includes('CZ 3101 / 24DEC'), 'air preview flight/date');
assert(airPreviewText.includes('23500RMB'), 'air preview rate/charge equals invoice amount');
assert(airPreviewText.includes('2.8CBM'), 'air preview volume');
await page.screenshot({ path: path.join(SHOTS, '24-air-waybill.png') });

// Switching the transport mode switches the preview form live.
await page.locator('#edit-transport_mode').selectOption('海运');
await page.waitForTimeout(350);
assert(await page.locator('.order-modal .doc-tab', { hasText: '空运提单' }).count() === 0, 'switching to sea removes Air Waybill label');
assert(await page.locator('.order-modal .doc-tab', { hasText: '提单' }).count() === 1, 'sea B/L tab restored');
await page.locator('.order-modal .doc-tab', { hasText: '提单' }).click();
await page.waitForTimeout(200);
assert(await page.locator('.order-modal .doc-bl').isVisible(), 'sea B/L preview visible after switching');
assert(await page.locator('.order-modal .doc-air').count() === 0, 'air preview hidden after switching');
await page.locator('#edit-transport_mode').selectOption('空运');
await page.waitForTimeout(350);
assert(await page.locator('.order-modal .doc-tab', { hasText: '空运提单' }).count() === 1, 'switching back restores Air Waybill label');
await page.locator('.order-modal .doc-tab', { hasText: '空运提单' }).click();
await page.waitForTimeout(200);
assert(await page.locator('.order-modal .doc-air').isVisible(), 'air preview restored');
await page.locator('.order-modal .icon-btn[aria-label="关闭"]').click();

// Fee order: gross vs net appears in the table and in the documents/editor.
await page.locator('input[type=file]').setInputFiles(path.join(ROOT, 'public/example.xlsx'));
await page.waitForSelector('.orders-table tbody tr');
await page.waitForTimeout(500);
const feeRow = page.locator('.orders-table tbody tr', { hasText: 'WKJEAN261204101' });
const rowText = await feeRow.innerText();
assert(rowText.includes('USD 2,892') && rowText.includes('含手续费 USD 2,900'), 'fee row shows net and gross: ' + rowText);
await feeRow.click();
await page.waitForSelector('.order-modal');
await page.waitForTimeout(450);
const feeValues = await page.locator('.payments-editor input[type=number]').evaluateAll((els) => els.map((e) => e.value));
assert(feeValues.includes('2892') && feeValues.includes('8'), 'fee editor values: ' + feeValues);
await page.locator('.order-modal .doc-tab', { hasText: '承诺书' }).click();
await page.waitForTimeout(200);
assert((await page.locator('.order-modal .doc-letter').innerText()).includes('USD2900'), 'commitment preview gross');
await page.locator('.order-modal .doc-tab', { hasText: '确认书' }).click();
await page.waitForTimeout(200);
assert((await page.locator('.order-modal .doc-letter').innerText()).includes('USD2892'), 'confirmation preview net');
await page.locator('.order-modal .doc-tab', { hasText: '发票' }).click();
await page.waitForTimeout(200);
assert((await page.locator('.order-modal .doc-invoice').innerText()).includes('2892'), 'invoice preview net');
await page.screenshot({ path: path.join(SHOTS, '23-fee-order.png') });

console.log('console errors:', errors.length ? errors : 'none');
assert(errors.length === 0, 'no console errors');
await browser.close();
console.log('PATCH UI TEST PASSED');
