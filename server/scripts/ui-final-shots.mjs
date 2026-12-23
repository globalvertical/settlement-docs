// 最终交付截图：登录页（OAuth 已配置）、业务员工作台、1024px 平板布局；密码由 .env 的 DEMO_USER_PASSWORD 注入
import 'dotenv/config';
import { chromium } from 'playwright-core';
import path from 'node:path';
import fs from 'node:fs';
const EDGE = process.env.MSEDGE_BIN || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://127.0.0.1:4173';
const SHOTS = path.resolve('docs/screenshots'); fs.mkdirSync(SHOTS, { recursive: true });
const pw = process.env.DEMO_USER_PASSWORD || '';
if (!pw) throw new Error('缺少 DEMO_USER_PASSWORD');
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--disable-gpu', '--no-first-run'] });
const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, locale: 'zh-CN' });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForSelector('.login-card');
const adminLink = page.locator('a.btn-dark', { hasText: '使用 GitHub OAuth 登录管理后台' });
console.log('oauth login link ready:', await adminLink.count() === 1);
await page.screenshot({ path: path.join(SHOTS, '01-login.png') });
await page.locator('.login-form input').nth(0).fill('leila@example.com');
await page.locator('.login-form input').nth(1).fill(pw);
await page.getByRole('button', { name: /登录我的订单管理平台/ }).click();
await page.waitForSelector('.sales-shell', { timeout: 15000 });
await page.waitForFunction(() => { const i = document.querySelector('.page-content img'); return i && i.complete && i.naturalWidth > 0; }, null, { timeout: 30000 });
await page.waitForTimeout(1000);
await page.screenshot({ path: path.join(SHOTS, '02-sales-workspace.png') });
// 1024 平板
await page.setViewportSize({ width: 1024, height: 768 });
await page.waitForTimeout(700);
const layout = await page.evaluate(() => ({
  innerWidth: window.innerWidth, docScrollWidth: document.documentElement.scrollWidth,
  topbarOverflow: document.querySelector('.topbar').scrollWidth > document.querySelector('.topbar').clientWidth + 1,
  navHidden: getComputedStyle(document.querySelector('.topbar-nav')).display === 'none',
  menuBtnVisible: getComputedStyle(document.querySelector('.mobile-nav-btn')).display !== 'none',
  formVisible: getComputedStyle(document.querySelector('.sales-form-pane')).display !== 'none',
  previewDisplay: getComputedStyle(document.querySelector('.sales-preview-pane')).display,
}));
console.log('tablet layout:', layout);
await page.screenshot({ path: path.join(SHOTS, '03-sales-tablet-1024.png') });
await page.locator('.mobile-nav-btn').click().catch(() => {});
await page.waitForTimeout(250);
await page.screenshot({ path: path.join(SHOTS, '04-sales-tablet-menu.png') });
console.log('page errors:', errors);
await browser.close();
