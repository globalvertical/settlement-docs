import express from 'express';
import crypto from 'node:crypto';
import { fetch as undiciFetch, ProxyAgent } from 'undici';
import {
  get, all, run, nowIso, parseJson,
} from '../db.js';
import {
  FINANCE_USERNAME, MAX_LOGIN_FAILURES, LOCK_MINUTES, ADMIN_GITHUB_WHITELIST,
  GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, GITHUB_CALLBACK_URL, GITHUB_OAUTH_CONFIGURED, COOKIE_SECURE, APP_ORIGIN,
} from '../config.js';
import {
  hashPassword, verifyPassword, newOwnerId, serializeUser, createSession, destroySession, audit, parseCookies,
  cookieOptions, sha256hex, requireAuth, requireRole, financePasswordPending,
} from '../auth.js';
import { uid } from '../template-engine.js';
import { publishToRoles } from '../realtime.js';

const router = express.Router();
const PHONE_RE = /^\+?[0-9][0-9\s\-()]{6,22}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const SIX_DIGITS = /^\d{6}$/;
const NAME_LOCKED_MSG = '连续密码错误次数过多，账号已锁定 15 分钟，请稍后再试';

// GitHub OAuth 出网：部分网络只有系统代理能访问 github.com（直连会被重置）。
// 通过 GITHUB_OAUTH_PROXY（或 HTTPS_PROXY）配置 HTTP 代理；未配置时走直连。
const GITHUB_OAUTH_PROXY = process.env.GITHUB_OAUTH_PROXY || process.env.HTTPS_PROXY || process.env.https_proxy || '';
let githubProxyDispatcher = null;
if (GITHUB_OAUTH_PROXY) {
  try { githubProxyDispatcher = new ProxyAgent(GITHUB_OAUTH_PROXY); } catch (e) { console.warn('[oauth] 代理配置无效:', e.message); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function githubFetch(url, options = {}) {
  const attempts = [];
  if (githubProxyDispatcher) attempts.push(githubProxyDispatcher);
  attempts.push(undefined); // 直连兜底
  let lastErr;
  for (const dispatcher of attempts) {
    for (let i = 0; i < 2; i += 1) {
      try {
        return await undiciFetch(url, dispatcher ? { ...options, dispatcher } : options);
      } catch (e) {
        lastErr = e;
        await sleep(300);
      }
    }
  }
  throw lastErr || new Error('github fetch failed');
}

function err(res, status, code, message, extra = {}) {
  return res.status(status).json({ error: { code, message, ...extra } });
}
function safeUserPublic(u) { return serializeUser(u); }

function lockInfo(u) {
  if (!u?.locked_until) return null;
  const until = new Date(u.locked_until).getTime();
  if (until > Date.now()) return { lockedUntil: u.locked_until, minutes: Math.max(1, Math.ceil((until - Date.now()) / 60000)) };
  return null;
}

function registerFailure(req, user, identifier, action = 'login_failed', extra = {}) {
  const now = nowIso();
  const count = (user.failed_login_count || 0) + 1;
  let lockedUntil = null;
  let locked = false;
  if (count >= MAX_LOGIN_FAILURES) {
    lockedUntil = new Date(Date.now() + LOCK_MINUTES * 60 * 1000).toISOString();
    locked = true;
  }
  run('UPDATE users SET failed_login_count = ?, locked_until = ?, updated_at = ? WHERE id = ?', [locked ? MAX_LOGIN_FAILURES : count, lockedUntil, now, user.id]);
  audit(req, {
    action: locked ? 'account_locked' : 'login_failed', actor: { id: user.id, name: user.name, role: user.role }, ownerId: user.owner_id || null,
    targetType: 'user', targetId: user.id,
    detail: { identifier: String(identifier || '').slice(0, 80), failedCount: count, locked, lockedUntil, ...extra },
  });
  return { locked, lockedUntil, remaining: Math.max(0, MAX_LOGIN_FAILURES - count) };
}

function clearLock(user, req) {
  if (user.failed_login_count || user.locked_until) {
    run('UPDATE users SET failed_login_count = 0, locked_until = NULL WHERE id = ?', [user.id]);
  }
}

// ---------------------------------------------------------------------------
// 业务员注册（姓名/电话/邮箱唯一，密码必须六位纯数字，bcrypt 加盐哈希）
// ---------------------------------------------------------------------------
router.post('/register', (req, res) => {
  const name = String(req.body?.name || '').trim().replace(/\s+/g, ' ');
  const phone = String(req.body?.phone || '').trim();
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const errors = [];
  if (name.length < 2 || name.length > 40) errors.push(['name', '真实姓名必填，长度 2–40 个字符']);
  if (!phone) errors.push(['phone', '联系电话必填']);
  else if (!PHONE_RE.test(phone)) errors.push(['phone', '联系电话格式不正确（示例：+86 173 6573 1302）']);
  if (!email) errors.push(['email', '邮箱必填']);
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) errors.push(['email', '邮箱格式不正确']);
  if (!password) errors.push(['password', '登录密码必填']);
  else if (!SIX_DIGITS.test(password)) errors.push(['password', '登录密码必须为 6 位纯数字']);
  if (errors.length) {
    return res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: errors[0][1], fields: Object.fromEntries(errors) } });
  }
  if (name.toLowerCase() === FINANCE_USERNAME.toLowerCase() || ['admin', 'administrator', 'finance department'].includes(name.toLowerCase())) {
    return err(res, 409, 'NAME_RESERVED', '该名称不可用于业务员注册，请使用本人真实姓名');
  }
  const dupName = get('SELECT id, name FROM users WHERE lower(name) = lower(?)', [name]);
  if (dupName) {
    return err(res, 409, 'NAME_TAKEN', '该真实姓名已被注册。若为同名用户，请使用本人手机号或邮箱登录；如需新账号请联系管理员。');
  }
  const dupPhone = get('SELECT id FROM users WHERE phone = ?', [phone]);
  if (dupPhone) return err(res, 409, 'PHONE_TAKEN', '该联系电话已被注册，请直接登录或更换联系电话');
  const dupEmail = get('SELECT id FROM users WHERE lower(email) = lower(?)', [email]);
  if (dupEmail) return err(res, 409, 'EMAIL_TAKEN', '该邮箱已被注册，请直接登录或更换邮箱');
  const id = uid('usr');
  const ownerId = newOwnerId();
  const now = nowIso();
  try {
    run(`INSERT INTO users (id, role, name, phone, email, password_hash, owner_id, is_active, must_change_password, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)`, [id, 'sales', name, phone, email, hashPassword(password), ownerId, 1, 0, now, now]);
  } catch (e) {
    return err(res, 409, 'DUPLICATE', '姓名、电话或邮箱已被注册');
  }
  const user = get('SELECT * FROM users WHERE id = ?', [id]);
  audit(req, { action: 'register', actor: user, ownerId, targetType: 'user', targetId: id, detail: { role: 'sales' }, after: { name, phone, email, owner_id: ownerId } });
  createSession(req, res, user);
  audit(req, { action: 'login', actor: user, ownerId, detail: { via: 'register' } });
  res.status(201).json({ user: safeUserPublic(user) });
});

// ---------------------------------------------------------------------------
// 业务员登录：姓名 / 电话 / 邮箱 + 六位数字密码；连续失败 5 次锁定 15 分钟
// ---------------------------------------------------------------------------
router.post('/login', (req, res) => {
  const identifier = String(req.body?.identifier || '').trim();
  const password = String(req.body?.password || '');
  if (!identifier || !password) return err(res, 422, 'VALIDATION_ERROR', '请输入登录账号和六位数字密码');
  if (identifier === FINANCE_USERNAME) {
    return err(res, 403, 'WRONG_ENTRY', '财务账号请从「财务登录」入口登录');
  }
  // 唯一登录定位优先级：邮箱 > 电话 > 姓名（大小写不敏感）
  let user = get("SELECT * FROM users WHERE role = 'sales' AND lower(email) = lower(?)", [identifier])
    || get("SELECT * FROM users WHERE role = 'sales' AND phone = ?", [identifier])
    || get("SELECT * FROM users WHERE role = 'sales' AND lower(name) = lower(?)", [identifier]);
  if (!user) {
    audit(req, { action: 'login_failed', actor: { id: null, name: identifier.slice(0, 80), role: 'anonymous' }, detail: { identifier: identifier.slice(0, 80), reason: 'user_not_found', entry: 'sales' } });
    return err(res, 401, 'INVALID_CREDENTIALS', '账号或密码不正确');
  }
  if (!user.is_active) {
    audit(req, { action: 'login_failed', actor: user, ownerId: user.owner_id, targetType: 'user', targetId: user.id, detail: { reason: 'disabled', entry: 'sales' } });
    return err(res, 403, 'ACCOUNT_DISABLED', '账号已被禁用，请联系管理员');
  }
  let li = lockInfo(user);
  if (li) {
    audit(req, { action: 'login_locked', actor: user, ownerId: user.owner_id, targetType: 'user', targetId: user.id, detail: { retryAfterMinutes: li.minutes } });
    return res.status(423).json({ error: { code: 'ACCOUNT_LOCKED', message: `账号已锁定，请 ${li.minutes} 分钟后再试`, lockedUntil: li.lockedUntil, minutes: li.minutes } });
  }
  // 锁定过期：重置计数
  if (user.locked_until && !li) {
    run('UPDATE users SET failed_login_count = 0, locked_until = NULL WHERE id = ?', [user.id]);
    user = get('SELECT * FROM users WHERE id = ?', [user.id]);
  }
  if (!SIX_DIGITS.test(password)) {
    const info = registerFailure(req, user, identifier, 'login_failed', { reason: 'password_format', entry: 'sales' });
    if (info.locked) return res.status(423).json({ error: { code: 'ACCOUNT_LOCKED', message: NAME_LOCKED_MSG, lockedUntil: info.lockedUntil, minutes: LOCK_MINUTES } });
    return res.status(401).json({ error: { code: 'INVALID_CREDENTIALS', message: `密码必须为 6 位纯数字，账号或密码不正确（剩余 ${info.remaining} 次尝试）`, remainingAttempts: info.remaining } });
  }
  if (!verifyPassword(password, user.password_hash)) {
    const info = registerFailure(req, user, identifier, 'login_failed', { reason: 'bad_password', entry: 'sales' });
    if (info.locked) return res.status(423).json({ error: { code: 'ACCOUNT_LOCKED', message: NAME_LOCKED_MSG, lockedUntil: info.lockedUntil, minutes: LOCK_MINUTES } });
    return res.status(401).json({ error: { code: 'INVALID_CREDENTIALS', message: `账号或密码不正确（剩余 ${info.remaining} 次尝试）`, remainingAttempts: info.remaining } });
  }
  clearLock(user, req);
  const fresh = get('SELECT * FROM users WHERE id = ?', [user.id]);
  createSession(req, res, fresh);
  audit(req, { action: 'login', actor: fresh, ownerId: fresh.owner_id, targetType: 'user', targetId: fresh.id, detail: { via: 'password', entry: 'sales' } });
  res.json({ user: safeUserPublic(fresh) });
});

// ---------------------------------------------------------------------------
// 财务固定账号登录：账号名必须严格等于 Finance Department，bcrypt 校验
// ---------------------------------------------------------------------------
router.post('/finance/login', (req, res) => {
  const accountName = String(req.body?.accountName || '').trim();
  const password = String(req.body?.password || '');
  if (!accountName || !password) return err(res, 422, 'VALIDATION_ERROR', '请输入财务账号与密码');
  if (accountName !== FINANCE_USERNAME) {
    audit(req, { action: 'login_failed', actor: { id: null, name: accountName.slice(0, 80), role: 'anonymous' }, detail: { reason: 'bad_finance_account_name', entry: 'finance' } });
    return err(res, 401, 'INVALID_CREDENTIALS', '财务账号或密码不正确');
  }
  const user = get("SELECT * FROM users WHERE role = 'finance' AND finance_username = ?", [FINANCE_USERNAME]);
  if (!user) return err(res, 500, 'NOT_CONFIGURED', '财务账号尚未初始化');
  if (!user.is_active) return err(res, 403, 'ACCOUNT_DISABLED', '财务账号已被禁用');
  const li = lockInfo(user);
  if (li) {
    audit(req, { action: 'login_locked', actor: user, targetType: 'user', targetId: user.id, detail: { retryAfterMinutes: li.minutes, entry: 'finance' } });
    return res.status(423).json({ error: { code: 'ACCOUNT_LOCKED', message: `账号已锁定，请 ${li.minutes} 分钟后再试`, lockedUntil: li.lockedUntil, minutes: li.minutes } });
  }
  if (user.locked_until && !li) {
    run('UPDATE users SET failed_login_count = 0, locked_until = NULL WHERE id = ?', [user.id]);
    user = get('SELECT * FROM users WHERE id = ?', [user.id]);
  }
  if (!verifyPassword(password, user.password_hash)) {
    const info = registerFailure(req, user, accountName, 'login_failed', { reason: 'bad_password', entry: 'finance' });
    if (info.locked) return res.status(423).json({ error: { code: 'ACCOUNT_LOCKED', message: NAME_LOCKED_MSG, lockedUntil: info.lockedUntil, minutes: LOCK_MINUTES } });
    return res.status(401).json({ error: { code: 'INVALID_CREDENTIALS', message: `财务账号或密码不正确（剩余 ${info.remaining} 次尝试）`, remainingAttempts: info.remaining } });
  }
  clearLock(user, req);
  createSession(req, res, user);
  audit(req, { action: 'login', actor: user, targetType: 'user', targetId: user.id, detail: { via: 'password', entry: 'finance' } });
  const settings = get('SELECT * FROM finance_settings WHERE id = 1');
  res.json({ user: safeUserPublic(get('SELECT * FROM users WHERE id = ?', [user.id])), financeSettings: { forceChangeInitial: Boolean(settings?.force_change_initial), forceChange: Boolean(settings?.force_change) } });
});

// ---------------------------------------------------------------------------
// 会话 / 退出 / 当前用户
// ---------------------------------------------------------------------------
router.post('/logout', (req, res) => {
  if (req.user) audit(req, { action: 'logout', targetType: 'user', targetId: req.user.id });
  destroySession(req, res);
  res.json({ ok: true });
});

router.get('/me', (req, res) => {
  if (!req.user) {
    return res.json({
      user: null,
      config: { githubOauthConfigured: GITHUB_OAUTH_CONFIGURED, financeForceChangeInitial: get('SELECT force_change_initial FROM finance_settings WHERE id = 1')?.force_change_initial !== 0 },
    });
  }
  const settings = get('SELECT * FROM finance_settings WHERE id = 1');
  const unread = get('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND is_read = 0', [req.user.id]).n;
  res.json({
    user: safeUserPublic(req.user),
    unread,
    config: { githubOauthConfigured: GITHUB_OAUTH_CONFIGURED, financeForceChangeInitial: settings ? Boolean(settings.force_change_initial) : true },
    financePending: financePasswordPending(req),
  });
});

// ---------------------------------------------------------------------------
// 业务员个人资料与修改六位数字密码
// ---------------------------------------------------------------------------
router.put('/profile', requireAuth, requireRole('sales'), (req, res) => {
  const user = req.user;
  const name = String(req.body?.name ?? user.name).trim().replace(/\s+/g, ' ');
  const phone = String(req.body?.phone ?? user.phone).trim();
  const email = String(req.body?.email ?? user.email).trim().toLowerCase();
  const errs = [];
  if (name.length < 2 || name.length > 40) errs.push(['name', '真实姓名长度 2–40 个字符']);
  if (!PHONE_RE.test(phone)) errs.push(['phone', '联系电话格式不正确']);
  if (!EMAIL_RE.test(email)) errs.push(['email', '邮箱格式不正确']);
  if (errs.length) return res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: errs[0][1], fields: Object.fromEntries(errs) } });
  const dupName = get('SELECT id FROM users WHERE lower(name)=lower(?) AND id<>?', [name, user.id]);
  if (dupName) return err(res, 409, 'NAME_TAKEN', '该真实姓名已被其他账号使用，请使用手机号或邮箱区分登录');
  const dupPhone = get('SELECT id FROM users WHERE phone=? AND id<>?', [phone, user.id]);
  if (dupPhone) return err(res, 409, 'PHONE_TAKEN', '该联系电话已被其他账号使用');
  const dupEmail = get('SELECT id FROM users WHERE lower(email)=lower(?) AND id<>?', [email, user.id]);
  if (dupEmail) return err(res, 409, 'EMAIL_TAKEN', '该邮箱已被其他账号使用');
  run('UPDATE users SET name=?, phone=?, email=?, updated_at=? WHERE id=?', [name, phone, email, nowIso(), user.id]);
  audit(req, { action: 'profile_update', targetType: 'user', targetId: user.id, before: { name: user.name, phone: user.phone, email: user.email }, after: { name, phone, email } });
  res.json({ user: safeUserPublic(get('SELECT * FROM users WHERE id=?', [user.id])) });
});

router.post('/change-password', requireAuth, requireRole('sales'), (req, res) => {
  const oldPassword = String(req.body?.oldPassword || '');
  const newPassword = String(req.body?.newPassword || '');
  if (!SIX_DIGITS.test(newPassword)) return err(res, 422, 'VALIDATION_ERROR', '新密码必须为 6 位纯数字');
  if (oldPassword === newPassword) return err(res, 422, 'VALIDATION_ERROR', '新密码不能与旧密码相同');
  const user = get('SELECT * FROM users WHERE id=?', [req.user.id]);
  if (!verifyPassword(oldPassword, user.password_hash)) {
    audit(req, { action: 'password_change_failed', targetType: 'user', targetId: user.id, detail: { reason: 'old_password_mismatch' } });
    return err(res, 400, 'OLD_PASSWORD_WRONG', '旧密码不正确');
  }
  run('UPDATE users SET password_hash=?, updated_at=? WHERE id=?', [hashPassword(newPassword), nowIso(), user.id]);
  // 注销该用户其它会话（保留当前会话）
  run('DELETE FROM sessions WHERE user_id=? AND id<>?', [user.id, req.session.id]);
  audit(req, { action: 'password_change', targetType: 'user', targetId: user.id, detail: { role: 'sales', sessions_revoked: true } });
  res.json({ ok: true, message: '六位数字登录密码已更新，旧密码立即失效' });
});

// ---------------------------------------------------------------------------
// GitHub OAuth（管理员）：授权码流程，强制走 GitHub，管理员身份由 users 表白名单授予
// ---------------------------------------------------------------------------
router.get('/github/start', (req, res) => {
  if (!GITHUB_OAUTH_CONFIGURED) {
    return res.redirect(`${APP_ORIGIN}/?oauth_error=github_not_configured`);
  }
  const state = crypto.randomBytes(24).toString('hex');
  run('DELETE FROM oauth_states WHERE expires_at < ?', [nowIso()]);
  run('INSERT INTO oauth_states (state, expires_at, created_at) VALUES (?,?,?)', [state, new Date(Date.now() + 10 * 60 * 1000).toISOString(), nowIso()]);
  res.cookie('oauth_state', state, { httpOnly: true, sameSite: 'lax', secure: COOKIE_SECURE, path: '/', maxAge: 10 * 60 * 1000 });
  const params = new URLSearchParams({
    client_id: GITHUB_CLIENT_ID, redirect_uri: GITHUB_CALLBACK_URL, scope: 'read:user user:email', state, allow_signup: 'false',
  });
  res.redirect(`https://github.com/login/oauth/authorize?${params.toString()}`);
});

router.get('/github/callback', async (req, res) => {
  const fail = (code) => res.redirect(`${APP_ORIGIN}/?oauth_error=${encodeURIComponent(code)}`);
  try {
    if (!GITHUB_OAUTH_CONFIGURED) return fail('github_not_configured');
    const { code, state } = req.query;
    const cookieState = parseCookies(req).oauth_state;
    if (!code || !state || !cookieState || String(state) !== String(cookieState)) return fail('invalid_state');
    const row = get('SELECT * FROM oauth_states WHERE state = ?', [String(state)]);
    if (!row || new Date(row.expires_at).getTime() < Date.now()) return fail('expired_state');
    run('DELETE FROM oauth_states WHERE state = ?', [String(state)]);
    res.clearCookie('oauth_state', { path: '/' });
    const tokenResp = await githubFetch('https://github.com/login/oauth/access_token', {
      method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_id: GITHUB_CLIENT_ID, client_secret: GITHUB_CLIENT_SECRET, code: String(code), redirect_uri: GITHUB_CALLBACK_URL }),
    });
    const tokenJson = await tokenResp.json().catch(() => ({}));
    if (!tokenResp.ok || !tokenJson.access_token) return fail('token_exchange_failed');
    const ghHeaders = { Authorization: `Bearer ${tokenJson.access_token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'settlement-docs-oauth' };
    const userResp = await githubFetch('https://api.github.com/user', { headers: ghHeaders });
    if (!userResp.ok) return fail('github_user_failed');
    const ghUser = await userResp.json();
    const login = String(ghUser.login || '').toLowerCase();
    if (!login) return fail('github_user_failed');
    let admin = get("SELECT * FROM users WHERE role='admin' AND lower(github_username)=lower(?)", [login]);
    // 通过数据库 admin 白名单或环境变量白名单（仅在 DB 中尚无该 admin 行时自动补建）
    if (!admin && ADMIN_GITHUB_WHITELIST.includes(login)) {
      const conflict = get('SELECT id FROM users WHERE lower(name)=lower(?) OR lower(github_username)=lower(?)', [login, login]);
      if (conflict) return fail('account_conflict');
      const id = `usr_admin_${login}`;
      const now = nowIso();
      run(`INSERT INTO users (id, role, name, password_hash, github_username, github_id, avatar_url, github_nickname, is_active, must_change_password, created_at, updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, [id, 'admin', login, null, login, String(ghUser.id || ''), ghUser.avatar_url || null, ghUser.name || login, 1, 0, now, now]);
      admin = get('SELECT * FROM users WHERE id=?', [id]);
    }
    if (!admin || !admin.is_active) {
      audit(req, { action: 'oauth_denied', actor: { id: null, name: login, role: 'github' }, detail: { github_login: login, reason: 'not_in_admin_whitelist' } });
      return fail('not_authorized');
    }
    run('UPDATE users SET github_id=?, avatar_url=?, github_nickname=?, updated_at=? WHERE id=?', [
      String(ghUser.id || ''), ghUser.avatar_url || admin.avatar_url, ghUser.name || admin.github_nickname || login, nowIso(), admin.id,
    ]);
    const fresh = get('SELECT * FROM users WHERE id=?', [admin.id]);
    createSession(req, res, fresh);
    audit(req, { action: 'login', actor: fresh, targetType: 'user', targetId: fresh.id, detail: { via: 'github_oauth', github_login: login } });
    res.redirect(`${APP_ORIGIN}/?oauth=success`);
  } catch (e) {
    console.error('[oauth] callback error', e.message, e.cause?.code || '');
    return fail('oauth_failed');
  }
});

export default router;
