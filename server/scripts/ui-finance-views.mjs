// 财务全部业务 / 财务设置 / 平板宽度布局检查（密码由环境变量 FIN_NEW_PASSWORD 传入）
import 'dotenv/config';
import { chromium } from 'playwright-core';
import path from 'node:path';
import fs from 'node:fs';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://127.0.0.1:4173';
const SHOTS = path.resolve('data/shots');
const pw = process.env.FIN_NEW_PASSWORD || '';
if (!pw) throw new Error('缺少 FIN_NEW_PASSWORD');
let failed = 0; const ok = (c, m) => { console.log(`${c ? '✓' : '✗'} ${m}`); if (!c) failed += 1; };
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--disable-gpu', '--no-first-run'] });
const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, locale: 'zh-CN', acceptDownloads: true });
const page = await ctx.newPage();
const logs = [];
page.on('pageerror', (e) => logs.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') logs.push('console.error: ' + m.text()); });
const shot = async (n) => { await page.screenshot({ path: path.join(SHOTS, n) }); console.log('shot', n); };
await page.goto(BASE, { waitUntil: 'networkidle' });
await page.locator('.entry-switch button', { hasText: '财务入口' }).click();
await page.locator('.input-icon input[type="password"]').fill(pw);
await page.getByRole('button', { name: /进入财务审核台/ }).click();
await page.waitForSelector('.finance-shell', { timeout: 15000 });
await page.waitForTimeout(700);
if (await page.locator('.modal-card').count()) { console.log('unexpected modal; wrong password or forced flow'); await shot('fin-views-unexpected.png'); await browser.close(); process.exit(1); }
// 全部业务
await page.locator('.topbar-nav .nav-item', { hasText: '全部业务' }).click();
await page.waitForSelector('.finance-all-page');
await page.waitForTimeout(1000);
await shot('27-finance-all-businesses.png');
const filters = await page.locator('.all-filters .field').count();
ok(filters >= 8, '全部业务页提供业务员/客户金额/模板/状态/日期范围筛选');
const approvedBoxes = await page.locator('.all-biz-table tbody input[type="checkbox"]').count();
ok(approvedBoxes >= 1, '已审核通过的业务可勾选用于批量导出');
if (approvedBoxes >= 1) {
  // 勾选第一笔可导出业务并点击批量导出（只选 1 笔已通过，其他未通过不可勾选）
  const firstEnabled = page.locator('.all-biz-table tbody input[type="checkbox"]:not([disabled])').first();
  await firstEnabled.check();
  await page.waitForTimeout(300);
  const batchBtn = page.locator('.head-actions button', { hasText: '批量导出 ZIP' });
  ok(!(await batchBtn.isDisabled()), '勾选已审核业务后批量导出按钮可用');
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), batchBtn.click()]);
  console.log('batch download:', download.suggestedFilename());
  ok(/\.zip$/.test(download.suggestedFilename()), '财务批量导出 ZIP 成功触发浏览器下载');
  await page.waitForTimeout(800);
  await shot('28-finance-batch-exported.png');
}
// 财务设置
await page.locator('.topbar-nav .nav-item', { hasText: '财务设置' }).click();
await page.waitForSelector('.finance-settings-page');
await page.waitForTimeout(800);
await shot('29-finance-settings.png');
ok((await page.locator('.settings-account-box strong').innerText()).includes('Finance Department'), '财务设置显示固定账号 Finance Department（不可修改）');
ok(await page.locator('.inline-pw-form').count() === 1, '财务设置提供修改密码表单（验证旧密码 + 强度校验）');
// 审计页面
await page.locator('.topbar-nav .nav-item', { hasText: '审计日志' }).click();
await page.waitForSelector('.audit-page');
await page.waitForTimeout(800);
await shot('30-finance-audit.png');
ok(await page.locator('.audit-table tbody tr').count() > 0, '财务可查看全量审计日志');
// 平板宽度：审核台
await page.setViewportSize({ width: 1024, height: 768 });
await page.locator('.topbar-nav .nav-item', { hasText: '待审核队列' }).click();
await page.waitForSelector('.queue-table, .empty-state');
await page.waitForTimeout(500);
await shot('31-tablet-finance-queue.png');
const reviewBtn = page.locator('.queue-table tbody tr button', { hasText: '进入审核台' }).first();
if (await reviewBtn.count()) { await reviewBtn.click(); await page.waitForSelector('.review-page'); await page.waitForTimeout(5000); await shot('32-tablet-finance-review.png'); }
console.log('browser logs:', JSON.stringify(logs, null, 2));
await browser.close();
if (failed) { console.log('FAILED', failed); process.exit(1); }
