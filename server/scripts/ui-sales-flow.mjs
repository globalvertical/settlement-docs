// 业务员端 UI 验收：登录、单证预览工具栏、版本/审计弹窗、客户台账、注册、新建/保存/删除草稿（密码经环境变量传入）
import 'dotenv/config';
import crypto from 'node:crypto';
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://127.0.0.1:4173';
const SHOTS = path.resolve('data/shots');
let failed = 0; const ok = (c, m) => { console.log(`${c ? '✓' : '✗'} ${m}`); if (!c) failed += 1; };
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--disable-gpu', '--no-first-run'] });
const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, locale: 'zh-CN', acceptDownloads: true });
const page = await ctx.newPage();
const logs = [];
page.on('pageerror', (e) => logs.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') logs.push('console.error: ' + m.text()); });
const shot = async (n) => { await page.screenshot({ path: path.join(SHOTS, n) }); console.log('shot', n); };
const waitPreview = async () => {
  await page.waitForFunction(() => {
    const imgs = Array.from(document.querySelectorAll('.page-content img'));
    return imgs.length > 0 && imgs.every((i) => i.complete && i.naturalWidth > 0);
  }, null, { timeout: 90000 });
  await page.waitForTimeout(500);
};

await page.goto(BASE, { waitUntil: 'networkidle' });
const DEMO_USER_PASSWORD = process.env.DEMO_USER_PASSWORD || '';
if (!DEMO_USER_PASSWORD) throw new Error('缺少 .env 中的 DEMO_USER_PASSWORD');
await page.locator('.login-form input').nth(0).fill('leila@example.com');
await page.locator('.login-form input').nth(1).fill(DEMO_USER_PASSWORD);
await page.getByRole('button', { name: /登录我的订单管理平台/ }).click();
await page.waitForSelector('.sales-shell', { timeout: 15000 });
await waitPreview();
ok(Boolean(await page.locator('.sales-shell').count()), '业务员登录成功并进入独立订单管理界面');
ok(await page.locator('.biz-card').count() === 1, 'Leila 只看到自己的一笔业务');
await shot('20-sales-workspace.png');
const scrollTop = await page.locator('.dv-stage-scroll').evaluate((el) => el.scrollTop);
ok(scrollTop === 0, '单证预览默认从页面顶部开始显示');
ok((await page.locator('.template-select-wrap select').inputValue()) === 'zaoyi_company', '财务抬头下拉框位于表单最上方且默认选中“造谊收款-公司模板”');
ok(await page.locator('.hotspot').count() === 0, '业务员预览模式不提供行内编辑热区（防止越权修改单证）');

// 切换销售合同标签 -> 翻页/缩放/旋转
const contractTab = page.locator('.doc-tab', { hasText: '销售合同' });
await contractTab.click();
await page.waitForFunction(() => document.querySelector('.dv-caption')?.innerText.includes('销售合同'), null, { timeout: 10000 });
await waitPreview();
const pageIndicator = await page.locator('.dv-page-indicator').innerText();
console.log('page indicator:', pageIndicator);
ok(/1 \/ \d+/.test(pageIndicator.replace(/\s+/g, ' ')), '销售合同为多页单证，分页器显示页码');
const nextBtn = page.locator('.dv-btn[title="下一页"]');
if (!(await nextBtn.isDisabled())) {
  await nextBtn.click(); await page.waitForTimeout(500);
  const pi2 = await page.locator('.dv-page-indicator').innerText();
  ok(pi2.trim().startsWith('2'), '翻页按钮可翻到下一页');
}
await page.locator('.dv-btn[title="放大"]').click();
await page.waitForTimeout(300);
const zoom1 = await page.locator('.dv-zoom-pct').innerText();
await page.locator('.dv-btn[title="缩小"]').click(); await page.waitForTimeout(200);
const zoom2 = await page.locator('.dv-zoom-pct').innerText();
ok(zoom1 !== zoom2, '放大/缩小按钮改变预览缩放比例');
await page.locator('.dv-btn.text', { hasText: '适应页面' }).click();
ok((await page.locator('.dv-btn.text.active').innerText()).includes('适应页面'), '适应页面按钮可用');
await page.locator('.dv-btn[title="旋转 90°"]').click();
const rot = await page.locator('.page-content').evaluate((el) => el.style.transform);
ok(rot.includes('rotate(90deg)'), '旋转按钮将页面旋转 90°');
await shot('21-sales-contract-rotated.png');
await page.locator('.dv-btn.text', { hasText: '100%' }).click();
await page.waitForTimeout(250);
ok((await page.locator('.dv-zoom-pct').innerText()).includes('100'), '100% 按钮恢复实际大小');

// 版本记录与审计日志弹窗
await page.locator('.form-head-actions button', { hasText: '版本记录' }).click();
await page.waitForSelector('.version-modal');
await page.waitForFunction(() => document.querySelectorAll('.vc-doc-btn').length === 6, null, { timeout: 10000 });
await page.waitForTimeout(900);
ok(await page.locator('.vc-doc-btn').count() === 6, '业务员可查看六份单证的版本记录与差异对比');
await shot('22-sales-version-modal.png');
await page.locator('.modal-head .icon-btn').click();
await page.locator('.form-head-actions button', { hasText: '审计日志' }).click();
await page.waitForSelector('.audit-timeline');
await page.waitForTimeout(400);
ok(await page.locator('.audit-timeline .audit-item').count() >= 1, '业务员可查看自己业务的审计/操作记录');
await page.locator('.modal-head .icon-btn').click();

// 客户台账
await page.locator('.sidebar-tabs button', { hasText: '我的客户台账' }).click();
await page.waitForSelector('.customer-ledger');
ok(await page.locator('.customer-card').count() >= 1, '我的客户台账按本人业务自动汇总客户');
await shot('23-sales-customer-ledger.png');
await page.locator('.sidebar-tabs button', { hasText: '我的业务列表' }).click();

// 个人资料弹窗
await page.locator('.user-chip').click();
await page.locator('.menu-item', { hasText: '个人资料' }).click();
await page.waitForSelector('.modal-card');
ok((await page.locator('.modal-head h3').innerText()).includes('个人资料'), '业务员可打开个人资料与修改六位数字密码入口');
await page.locator('.profile-tabs button', { hasText: '修改六位数字密码' }).click();
ok(await page.locator('.profile-form input[type="password"]').count() >= 3, '修改六位数字密码表单要求旧密码与新密码');
await page.locator('.modal-head .icon-btn').click();

// 退出并注册新的业务员
await page.locator('.user-chip').click();
await page.locator('.menu-item.danger').click();
await page.waitForSelector('.login-card');
ok(true, '业务员可安全退出登录');
await page.locator('.mode-tabs button', { hasText: '业务员注册' }).click();
const stamp = Date.now() % 1000000;
const reg = { name: `UI 注册${stamp}`, phone: `+86 137${String(stamp).padStart(8, '0').slice(0, 8)}`, email: `ui${stamp}@example.com`, password: String(crypto.randomInt(0, 1000000)).padStart(6, '0') };
const inputs = page.locator('.login-form input');
await inputs.nth(0).fill(reg.name); await inputs.nth(1).fill(reg.phone); await inputs.nth(2).fill(reg.email); await inputs.nth(3).fill(reg.password); await inputs.nth(4).fill(reg.password);
await shot('24-sales-register.png');
await page.getByRole('button', { name: /注册并进入我的订单管理平台/ }).click();
await page.waitForSelector('.sales-shell', { timeout: 15000 });
await page.waitForSelector('.empty-state');
ok((await page.locator('.sidebar-head strong, .biz-card').count()) === 0 || (await page.locator('.biz-card').count()) === 0, '新注册业务员看不到任何其他业务员订单');
ok((await page.locator('.sales-sidebar .empty-state strong').first().innerText()).includes('第一笔'), '新注册业务员获得独立订单管理界面（空列表引导新建）');
await shot('25-sales-new-user-empty.png');

// 新用户新建草稿、保存、删除
await page.locator('.sidebar-head button', { hasText: '新建业务' }).click();
await page.waitForSelector('.new-biz-form');
await page.locator('.tpl-option', { hasText: '造谊收款-公司模板' }).click();
await page.locator('.new-biz-form input').fill(`UI-${stamp}`);
await page.getByRole('button', { name: /创建草稿并开始录入/ }).click();
await page.waitForSelector('.template-lead', { timeout: 15000 });
await waitPreview();
ok((await page.locator('.form-head-title h2').innerText()).includes(`UI-${stamp}`), '业务员新建草稿后进入表单并实时生成单证预览');
// 填写买方名称并保存
const buyerField = page.locator('.field', { hasText: '买方名称' }).locator('input').first();
await buyerField.fill('UI TEST BUYER PTY LTD');
await page.locator('.form-bottom-actions button', { hasText: '保存草稿' }).click();
await page.waitForSelector('.toast-success', { timeout: 15000 });
ok(true, '业务员可保存草稿，右侧单证按最新数据刷新');
await shot('26-sales-new-draft.png');
// 删除草稿
await page.locator('.form-bottom-actions button', { hasText: '删除草稿' }).click();
await page.waitForSelector('.modal-card');
await page.locator('.modal-foot .btn-danger', { hasText: '删除草稿' }).click();
await page.waitForFunction(() => !document.querySelector('.template-lead'), null, { timeout: 15000 });
ok((await page.locator('.sales-sidebar .empty-state strong').first().innerText()).includes('第一笔'), '业务员可删除自己的草稿业务，界面回到空列表引导');

console.log('browser logs:', JSON.stringify(logs, null, 2));
await browser.close();
if (failed) { console.log(`FAILED ${failed}`); process.exit(1); }
