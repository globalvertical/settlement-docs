// UI flow for the new finance return + finance manual-fields features.
// Password env: DEMO_USER_PASSWORD, FIN_NEW_PASSWORD (current finance password).
import 'dotenv/config';
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const EDGE = process.env.MSEDGE_BIN || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://127.0.0.1:4174';
const SHOTS = path.resolve('data/return-feature-shots'); fs.mkdirSync(SHOTS, { recursive: true });
const finPw = process.env.FIN_NEW_PASSWORD || '';
const demoPw = process.env.DEMO_USER_PASSWORD || '';
if (!finPw || !demoPw) throw new Error('缺少 FIN_NEW_PASSWORD 或 DEMO_USER_PASSWORD');
let fail = 0; const ok = (c, m, extra) => { console.log(`${c ? 'PASS' : 'FAIL'} ${m}${!c && extra !== undefined ? ' :: ' + JSON.stringify(extra).slice(0, 400) : ''}`); if (!c) fail += 1; };
const shot = async (page, name) => { await page.screenshot({ path: path.join(SHOTS, name) }); console.log('shot', name); };
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--disable-gpu', '--no-first-run'] });
const finance = await browser.newContext({ viewport: { width: 1600, height: 1000 }, locale: 'zh-CN', acceptDownloads: true });
const fin = await finance.newPage();
const finErrors = []; fin.on('pageerror', (e) => finErrors.push(e.message));
const salesCtx = await browser.newContext({ viewport: { width: 1500, height: 960 }, locale: 'zh-CN' });
const sales = await salesCtx.newPage();
const salesErrors = []; sales.on('pageerror', (e) => salesErrors.push(e.message));

try {
  await fin.goto(BASE, { waitUntil: 'networkidle' });
  await fin.getByRole('button', { name: /财务入口/ }).click();
  await fin.locator('.input-icon input[type="password"]').fill(finPw);
  await fin.getByRole('button', { name: /进入财务审核台/ }).click();
  await fin.waitForSelector('.finance-shell', { timeout: 20000 });
  await fin.waitForTimeout(800);
  if (await fin.locator('.modal-card').count()) throw new Error('unexpected finance modal');
  const row = fin.locator('.queue-table tbody tr', { hasText: 'WKLEILA261211' }).first();
  await row.waitFor({ state: 'visible', timeout: 30000 });
  await row.locator('button', { hasText: '进入审核台' }).click();
  await fin.waitForSelector('.review-page');
  await fin.waitForSelector('.review-top-actions .btn-return', { timeout: 30000 });
  await fin.waitForTimeout(1200);
  ok(await fin.locator('.review-top-actions button', { hasText: '手动修改资料' }).count() === 1, '财务审核台显示“手动修改资料”入口');
  ok(await fin.locator('.review-top-actions .btn-return').count() === 1, '财务审核台显示“打回业务”入口');

  // Finance manual fields edit.
  const beforeBiz = await fin.evaluate(async () => (await (await fetch('/api/businesses/biz_leila_2054')).json()).business);
  await fin.locator('.review-top-actions button', { hasText: '手动修改资料' }).click();
  await fin.waitForSelector('.manual-edit', { timeout: 15000 });
  const phoneField = fin.locator('.manual-edit label.field').filter({ hasText: '买方电话' }).locator('input');
  await phoneField.fill('+1 (603) 555-0123');
  await shot(fin, '01-finance-manual-edit-modal.png');
  await fin.locator('.modal-foot button', { hasText: '保存修改并生成单证版本' }).click();
  await fin.waitForFunction(() => !document.querySelector('.manual-edit'), null, { timeout: 20000 });
  await fin.waitForTimeout(2500);
  const afterManual = await fin.evaluate(async () => (await (await fetch('/api/businesses/biz_leila_2054')).json()).business);
  ok(afterManual.fields.buyer_phone === '+1 (603) 555-0123', '财务手动修改资料已保存到业务字段');
  const beforeVers = beforeBiz.documents.reduce((s, d) => s + (d.current_version || 0), 0);
  const afterVers = afterManual.documents.reduce((s, d) => s + (d.current_version || 0), 0);
  ok(afterVers > beforeVers, '财务手动修改后受影响单证生成新版本', { beforeVers, afterVers });
  await shot(fin, '02-finance-after-manual-edit.png');

  // Finance return.
  await fin.locator('.review-top-actions .btn-return').click();
  await fin.waitForSelector('.return-modal', { timeout: 15000 });
  await fin.locator('.return-preset').first().click();
  await fin.locator('.return-doc-option').first().click();
  const retText = await fin.locator('.return-modal textarea').inputValue();
  ok(retText.length > 4, '打回弹窗已填入原因预设', retText);
  await shot(fin, '03-finance-return-modal.png');
  await fin.locator('.modal-foot button', { hasText: '确认打回业务' }).click();
  await fin.waitForFunction(() => !document.querySelector('.return-modal'), null, { timeout: 15000 });
  await fin.waitForSelector('.returned-box', { timeout: 20000 });
  await fin.waitForTimeout(1000);
  ok((await fin.locator('.returned-box').innerText()).includes('已打回业务员修改'), '财务端显示已打回状态与原因');
  ok(await fin.locator('.review-top-actions .btn-return').count() === 0 && await fin.locator('.review-top-actions button', { hasText: '手动修改资料' }).count() === 0, '打回后财务端隐藏打回与手动修改按钮');
  await shot(fin, '04-finance-returned.png');

  // Sales receives the realtime return notification and edits.
  await sales.goto(BASE, { waitUntil: 'domcontentloaded' });
  await sales.waitForSelector('.login-card');
  await sales.locator('.login-form input').nth(0).fill('leila@example.com');
  await sales.locator('.login-form input').nth(1).fill(demoPw);
  await sales.getByRole('button', { name: /登录我的订单管理平台/ }).click();
  await sales.waitForSelector('.sales-shell', { timeout: 20000 });
  await sales.waitForSelector('.biz-card', { timeout: 20000 });
  const bizCard = sales.locator('.biz-card', { hasText: 'WKLEILA261211' }).first();
  await bizCard.waitFor({ state: 'visible', timeout: 15000 });
  await bizCard.click();
  await sales.waitForSelector('.return-banner', { timeout: 20000 });
  const banner = await sales.locator('.return-banner').innerText();
  ok(/财务已打回/.test(banner) && /合同|发票/.test(banner), '业务员端显示打回原因与状态', banner.slice(0, 180));
  ok(await sales.locator('.form-bottom-actions button', { hasText: '重新提交财务审核' }).count() === 1, '业务员端显示“重新提交财务审核”按钮');
  ok(await sales.locator('.form-bottom-actions button', { hasText: '删除草稿' }).count() === 0, '打回业务不允许删除');
  ok(await sales.locator('select[aria-label="财务抬头与结汇模板"]').isDisabled(), '打回后财务抬头模板被锁定（需联系财务）');
  await shot(sales, '05-sales-returned.png');

  const salesPhone = sales.locator('label.field').filter({ hasText: '买方电话' }).locator('input').first();
  await salesPhone.fill('+1 (603) 555-0144');
  await sales.locator('.form-bottom-actions button', { hasText: '保存修改' }).click();
  await sales.waitForTimeout(2500);
  const salesAfter = await sales.evaluate(async () => (await (await fetch('/api/businesses/biz_leila_2054')).json()).business);
  ok(salesAfter.fields.buyer_phone === '+1 (603) 555-0144', '业务员打回后修改已保存');
  await shot(sales, '06-sales-edited-returned.png');

  await sales.locator('.form-bottom-actions button', { hasText: '重新提交财务审核' }).click();
  await sales.waitForFunction(() => {
    const badge = document.querySelector('.form-head .status-badge');
    return badge && badge.textContent.includes('待财务审核');
  }, null, { timeout: 20000 });
  await sales.waitForTimeout(800);
  ok(await sales.locator('.return-banner').count() === 0, '重新提交后业务员端打回提示消失');
  await shot(sales, '07-sales-resubmitted.png');

  // Finance is notified in realtime and queue refreshes without a manual page reload.
  await fin.locator('.topbar-nav .nav-item', { hasText: '待审核队列' }).click();
  await fin.waitForSelector('.queue-table', { timeout: 15000 });
  await fin.waitForFunction(() => Array.from(document.querySelectorAll('.queue-table tbody tr')).some((r) => r.textContent.includes('WKLEILA261211')), null, { timeout: 25000 });
  ok(true, '财务待审核队列无需刷新即重新出现打回后重提的业务');
  await shot(fin, '08-finance-queue-resubmitted.png');

  console.log('page errors:', JSON.stringify({ finance: finErrors, sales: salesErrors }));
  ok(finErrors.length === 0 && salesErrors.length === 0, '无页面运行时错误');
} catch (e) {
  console.error('UI TEST ERROR', e.message);
  await shot(fin, 'error-finance.png').catch(() => {});
  await shot(sales, 'error-sales.png').catch(() => {});
  fail += 1;
} finally {
  await browser.close();
  console.log(fail ? `FAILED ${fail}` : 'ALL PASS');
  process.exit(fail ? 1 : 0);
}
