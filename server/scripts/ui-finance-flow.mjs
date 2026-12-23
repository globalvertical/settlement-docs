// 财务审核台 UI 流程验收：2892USD 阻断项修复 -> 最终账号 -> 逐份核对 -> 审核导出 -> 版本对比（密码经环境变量传入）
import 'dotenv/config';
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const EDGE = process.env.MSEDGE_BIN || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://127.0.0.1:4173';
const SHOTS = path.resolve('data/shots'); fs.mkdirSync(SHOTS, { recursive: true });
const FIN_PW = process.env.FIN_NEW_PASSWORD || '';
if (!FIN_PW) throw new Error('缺少命令环境变量 FIN_NEW_PASSWORD');
const logs = [];
let failed = 0;
const ok = (cond, msg) => { console.log(`${cond ? '✓' : '✗'} ${msg}`); if (!cond) failed += 1; };

const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--disable-gpu', '--no-first-run'] });
const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1, locale: 'zh-CN', acceptDownloads: true });
const page = await ctx.newPage();
page.on('pageerror', (e) => logs.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') logs.push('console.error: ' + m.text()); });
const shot = async (name) => { await page.screenshot({ path: path.join(SHOTS, name) }); console.log('shot', name); };

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.getByRole('button', { name: /财务入口/ }).click();
await page.locator('.input-icon input[type="password"]').fill(FIN_PW);
await page.getByRole('button', { name: /进入财务审核台/ }).click();
await page.waitForSelector('.finance-shell', { timeout: 15000 });
await page.waitForTimeout(800);
if (await page.locator('.modal-card').count()) { console.log('Unexpected modal (maybe finance password differs)'); await shot('fin-flow-unexpected-modal.png'); }

const row = page.locator('tr', { hasText: 'WKJEAN261204101' }).first();
await row.locator('button', { hasText: '进入审核台' }).click();
await page.waitForSelector('.review-page');
await page.waitForSelector('.rv-tabs, .rr-tabs');
await page.waitForFunction(() => document.querySelectorAll('.page-content img').length > 0 && Array.from(document.querySelectorAll('.page-content img')).every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 60000 });
ok(await page.locator('.issue-card.blocker').count() === 3, '初始显示 3 个红色阻断项');

const clickFix = async (label, expectText) => {
  const btn = page.locator('.issue-fix-btn', { hasText: label }).first();
  await btn.waitFor({ state: 'visible', timeout: 10000 });
  await btn.click();
  await page.waitForFunction((txt) => !Array.from(document.querySelectorAll('.issue-fix-btn')).some((b) => b.textContent.includes(txt) && !b.disabled), expectText, { timeout: 90000 });
  await page.waitForTimeout(600);
  console.log('fixed', expectText);
};
await clickFix('将合同总价改为', '将合同总价改为');
await clickFix('将承诺书金额改为', '将承诺书金额改为');
await clickFix('将发票账户名改为', '将发票账户名改为');
await clickFix('将提单最终目的地改为', '将提单最终目的地改为');
await clickFix('归位到 G.W 列', '归位到 G.W 列');
await shot('05-review-after-blockers.png');

// 最终收款账号：点击提示项里的“使用发票账号”
const acctBtn = page.locator('.account-option', { hasText: '使用发票账号' }).first();
await acctBtn.waitFor({ state: 'visible', timeout: 10000 });
await acctBtn.click();
await page.waitForFunction(() => document.querySelectorAll('.issue-card').length === 0, null, { timeout: 90000 });
await page.waitForTimeout(600);
ok(await page.locator('.issue-card').count() === 0, '全部阻断项与提示项已解决（选择最终收款账号后校验全部通过）');
await shot('06-review-all-clean.png');

// 等待预览重新渲染完成
await page.waitForFunction(() => document.querySelectorAll('.page-content img').length > 0 && Array.from(document.querySelectorAll('.page-content img')).every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 60000 });

// 逐份核对
const checks = page.locator('.checklist-item');
for (let i = 0; i < 6; i += 1) {
  await checks.nth(i).click();
  await page.waitForTimeout(500);
}
await page.waitForTimeout(800);
const checkCount = await page.locator('.checklist-item.checked').count();
ok(checkCount === 6, `六份单证已逐份勾选（${checkCount}/6）`);
await shot('07-review-checklist-done.png');
const approveBtn = page.locator('.approve-btn');
ok(!(await approveBtn.isDisabled()), '全部勾选且无阻断项后“审核通过并导出”按钮可用');
await approveBtn.click();
console.log('clicked approve; waiting for export (may take 30s)...');
await page.waitForSelector('.approved-actions', { timeout: 180000 });
await page.waitForTimeout(1000);
ok((await page.locator('.review-biz-title .status-badge').innerText()).includes('审核通过'), '审核通过后状态徽标变为审核通过');
await shot('08-review-approved.png');

// 版本对比
await page.getByRole('button', { name: /版本对比/ }).click();
await page.waitForSelector('.modal-card.version-modal');
await page.waitForTimeout(1800);
await shot('09-version-compare.png');
const diffRows = await page.locator('.diff-table tbody tr').count();
const versionBoxes = await page.locator('.cmp-version').count();
console.log('version compare diff rows', diffRows, 'version boxes', versionBoxes);
ok(versionBoxes >= 2, '版本对比弹窗展示两个版本快照');
await page.keyboard.press('Escape');
await page.waitForTimeout(300);

// 审核台单证二次编辑（在另一笔 2054 业务中验证双击行内编辑）
await page.locator('.rq-card', { hasText: 'WKLEILA261211' }).first().click();
await page.waitForFunction(() => document.querySelector('.review-biz-title h2')?.innerText.includes('WKLEILA261211'), null, { timeout: 10000 });
await page.waitForFunction(() => document.querySelectorAll('.page-content img').length > 0 && Array.from(document.querySelectorAll('.page-content img')).every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 60000 });
await page.waitForTimeout(800);
const hotspots = await page.locator('.hotspot').count();
console.log('hotspots on 2054 invoice:', hotspots);
ok(hotspots > 0, '审核台单证字段热区存在，可双击编辑');
await page.locator('.hotspot').first().dblclick({ force: true });
await page.waitForSelector('.hotspot-pop');
await shot('10-inline-field-editor.png');
const input = page.locator('.hotspot-pop input, .hotspot-pop textarea').first();
const oldVal = await input.inputValue();
await input.fill(oldVal + '（UI测试）');
await page.locator('.hotspot-pop .btn-primary').click();
await page.waitForFunction(() => !document.querySelector('.hotspot-pop'), null, { timeout: 90000 });
await page.waitForFunction(() => document.querySelectorAll('.page-content img').length > 0 && Array.from(document.querySelectorAll('.page-content img')).every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 60000 });
await page.waitForTimeout(600);
await shot('11-inline-field-saved.png');
const vtext = await page.locator('.rd-tab.active small').innerText();
console.log('active doc after inline edit:', vtext);
ok(/v[2-9]/.test(vtext), '行内编辑保存后生成新版本（版本号递增）');

console.log('browser logs:', JSON.stringify(logs, null, 2));
await browser.close();
if (failed) { console.log(`FAILED ${failed}`); process.exit(1); }
