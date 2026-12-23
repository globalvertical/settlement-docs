// 本地 UI 冒烟：登录页 -> 财务首次登录强制弹窗 -> 队列 -> 2892 审核台（不包含明文密码，初始密码从 .env 读取）
import 'dotenv/config';
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const EDGE = process.env.MSEDGE_BIN || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://127.0.0.1:4173';
const SHOTS = path.resolve('data/shots'); fs.mkdirSync(SHOTS, { recursive: true });
const INITIAL_FIN_PW = process.env.FINANCE_INITIAL_PASSWORD || '';
const NEW_FIN_PW = process.env.FIN_NEW_PASSWORD || '';
if (!INITIAL_FIN_PW || !NEW_FIN_PW) throw new Error('缺少 FINANCE_INITIAL_PASSWORD(.env) 或命令环境变量 FIN_NEW_PASSWORD');

const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--disable-gpu', '--no-first-run'] });
const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1, locale: 'zh-CN' });
const page = await ctx.newPage();
const logs = [];
page.on('console', (m) => { if (m.type() === 'error') logs.push('console.error: ' + m.text()); });
page.on('pageerror', (e) => logs.push('pageerror: ' + e.message));
const shot = async (name) => { await page.screenshot({ path: path.join(SHOTS, name), fullPage: false }); console.log('shot', name); };

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForSelector('.login-card');
await shot('01-login.png');

// 财务入口
await page.getByRole('button', { name: /财务入口/ }).click();
await page.locator('input[type="password"]').first().fill(INITIAL_FIN_PW);
await page.getByRole('button', { name: /进入财务审核台/ }).click();
await page.waitForSelector('.finance-shell', { timeout: 15000 });
await page.waitForTimeout(800);
await shot('02-finance-forced-modal.png');
// 修改初始密码
await page.locator('.modal-card input[type="password"]').nth(0).fill(INITIAL_FIN_PW);
const pwInputs = page.locator('.modal-card input[type="password"]');
await pwInputs.nth(1).fill(NEW_FIN_PW);
await pwInputs.nth(2).fill(NEW_FIN_PW);
await page.getByRole('button', { name: /修改密码并进入财务审核台/ }).click();
await page.waitForSelector('.modal-card', { state: 'detached', timeout: 15000 });
await page.waitForTimeout(1200);
await shot('03-finance-queue.png');

// 进入 2892 审核台
const row = page.locator('tr', { hasText: 'WKJEAN261204101' }).first();
await row.locator('button', { hasText: '进入审核台' }).click();
await page.waitForSelector('.review-page');
await page.waitForTimeout(9000);
await shot('04-review-desk.png');
const info = await page.evaluate(() => ({
  title: document.querySelector('.review-biz-title h2')?.innerText,
  issues: Array.from(document.querySelectorAll('.issue-card')).map((x) => x.innerText.split('\n').slice(0, 3).join(' | ')),
  tabs: Array.from(document.querySelectorAll('.rd-tab')).map((x) => x.innerText.replace(/\n/g, ' ')),
  checklist: document.querySelectorAll('.checklist-item').length,
  imgLoaded: Array.from(document.querySelectorAll('.page-content img')).map((i) => ({ complete: i.complete, nw: i.naturalWidth, w: i.clientWidth, h: i.clientHeight })),
  errorText: document.querySelector('.banner-error')?.innerText || '',
}));
console.log(JSON.stringify(info, null, 2));
console.log('browser logs:', JSON.stringify(logs, null, 2));
await browser.close();
