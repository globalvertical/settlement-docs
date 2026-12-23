// 认证、角色鉴权、行级权限守卫(authz / RLS equivalent) 与审计日志
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { get, all, run, nowIso } from './db.js';
import { COOKIE_SECURE, SESSION_TTL_MS, FINANCE_USERNAME } from './config.js';
import { uid } from './template-engine.js';

export function sha256hex(s) { return crypto.createHash('sha256').update(String(s)).digest('hex'); }
export function hashPassword(password) { return bcrypt.hashSync(String(password), 10); }
export function verifyPassword(password, hash) {
  if (!hash) return false;
  try { return bcrypt.compareSync(String(password), hash); } catch { return false; }
}
export function newOwnerId() { return `own_${crypto.randomBytes(12).toString('hex')}`; }
export function newSessionToken() { return crypto.randomBytes(32).toString('hex'); }

export function serializeUser(u) {
  if (!u) return null;
  return {
    id: u.id, role: u.role, name: u.name, phone: u.phone || null, email: u.email || null,
    ownerId: u.owner_id || null, financeUsername: u.finance_username || null,
    githubUsername: u.github_username || null, githubNickname: u.github_nickname || null, avatarUrl: u.avatar_url || null,
    isActive: Boolean(u.is_active), mustChangePassword: Boolean(u.must_change_password),
    lastLoginAt: u.last_login_at || null, createdAt: u.created_at,
  };
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    try { out[k] = decodeURIComponent(v); } catch { out[k] = v; }
  }
  return out;
}
export { parseCookies };

function clientIp(req) {
  const xff = req.headers['x-forwarded-for'];
  let ip = xff ? String(xff).split(',')[0].trim() : (req.ip || req.socket?.remoteAddress || '');
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  return ip || 'unknown';
}
function userAgent(req) { return String(req.headers['user-agent'] || '').slice(0, 300); }

export function cookieOptions(maxAgeMs = SESSION_TTL_MS) {
  return {
    httpOnly: true, sameSite: 'lax', secure: COOKIE_SECURE, path: '/', maxAge: maxAgeMs,
  };
}

export function createSession(req, res, user) {
  const token = newSessionToken();
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_TTL_MS);
  run('DELETE FROM sessions WHERE expires_at < ?', [now.toISOString()]);
  run('INSERT INTO sessions (id, user_id, token_hash, ip, user_agent, expires_at, created_at) VALUES (?,?,?,?,?,?,?)', [
    uid('ses'), user.id, sha256hex(token), clientIp(req), userAgent(req), expires.toISOString(), now.toISOString(),
  ]);
  res.cookie('sid', token, cookieOptions());
  run('UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?', [now.toISOString(), now.toISOString(), user.id]);
  return token;
}

export function destroySession(req, res) {
  const sid = parseCookies(req).sid;
  if (sid) run('DELETE FROM sessions WHERE token_hash = ?', [sha256hex(sid)]);
  res.clearCookie('sid', { path: '/' });
}

export function attachUser(req, _res, next) {
  req.user = null;
  req.cookies = parseCookies(req);
  const sid = req.cookies.sid;
  if (sid) {
    const s = get('SELECT * FROM sessions WHERE token_hash = ?', [sha256hex(sid)]);
    if (s && new Date(s.expires_at).getTime() > Date.now()) {
      const u = get('SELECT * FROM users WHERE id = ?', [s.user_id]);
      if (u && u.is_active) {
        req.user = u;
        req.session = s;
      }
    }
  }
  next();
}

export function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: { code: 'UNAUTHENTICATED', message: '请先登录' } });
  next();
}
export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: { code: 'UNAUTHENTICATED', message: '请先登录' } });
    if (!roles.includes(req.user.role)) {
      audit(req, { action: 'unauthorized_access', targetType: 'endpoint', targetId: req.originalUrl, detail: { reason: 'role_denied', requiredRoles: roles } });
      return res.status(403).json({ error: { code: 'FORBIDDEN', message: '无权限执行此操作' } });
    }
    next();
  };
}

// 财务首次登录未修改初始密码时：可查看，不可导出/修改
export function financePasswordPending(req) {
  return req.user?.role === 'finance' && Boolean(req.user.must_change_password);
}
export function requireFinanceReady(req, res, next) {
  if (financePasswordPending(req)) {
    return res.status(403).json({ error: { code: 'PASSWORD_CHANGE_REQUIRED', message: '请先修改财务初始密码，修改后方可审核、修改与导出单证' } });
  }
  next();
}

// ---- 行级权限（RLS 等价层） ----
export function canAccessBusiness(user, business) {
  if (!user || !business) return false;
  if (user.role === 'finance' || user.role === 'admin') return true;
  if (user.role === 'sales') return Boolean(user.owner_id) && business.owner_id === user.owner_id;
  return false;
}

/** 读取业务并执行行级校验；拒绝时写审计日志并抛出 403 */
export function loadBusinessForUser(req, businessId, { write = false } = {}) {
  const business = get('SELECT * FROM businesses WHERE id = ?', [businessId]);
  if (!business) {
    const err = new Error('业务不存在'); err.status = 404; err.code = 'NOT_FOUND'; throw err;
  }
  if (!req.user) { const err = new Error('请先登录'); err.status = 401; err.code = 'UNAUTHENTICATED'; throw err; }
  if (!canAccessBusiness(req.user, business)) {
    audit(req, {
      action: 'unauthorized_access', ownerId: req.user.owner_id || null, businessId,
      targetType: 'business', targetId: businessId,
      detail: { reason: write ? 'cross_owner_write_denied' : 'cross_owner_read_denied', targetOwnerId: business.owner_id, method: req.method, path: req.originalUrl },
    });
    const err = new Error('无权访问该业务（行级安全策略已拒绝）'); err.status = 403; err.code = 'RLS_DENIED'; throw err;
  }
  return business;
}

export function audit(req, { action, actor = null, ownerId = null, businessId = null, targetType = null, targetId = null, detail = {}, before = null, after = null }) {
  const a = actor || req?.user || null;
  const row = {
    id: uid('aud'), owner_id: ownerId ?? a?.owner_id ?? null, business_id: businessId,
    actor_id: a?.id || actor?.id || null, actor_name: a?.name || actor?.name || 'anonymous', actor_role: a?.role || actor?.role || 'anonymous',
    action, target_type: targetType, target_id: targetId,
    detail: JSON.stringify(detail || {}), before_json: before === null || before === undefined ? null : JSON.stringify(before),
    after_json: after === null || after === undefined ? null : JSON.stringify(after),
    ip: req ? clientIp(req) : null, user_agent: req ? userAgent(req) : null, created_at: nowIso(),
  };
  run(`INSERT INTO audit_logs (id, owner_id, business_id, actor_id, actor_name, actor_role, action, target_type, target_id, detail, before_json, after_json, ip, user_agent, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, [
    row.id, row.owner_id, row.business_id, row.actor_id, row.actor_name, row.actor_role, row.action, row.target_type, row.target_id,
    row.detail, row.before_json, row.after_json, row.ip, row.user_agent, row.created_at,
  ]);
  return row.id;
}

export function getFinanceUser() {
  return get("SELECT * FROM users WHERE role = 'finance' AND finance_username = ?", [FINANCE_USERNAME]);
}

// 发送通知给某业务归属的业务员
export function ownerUserId(ownerId) {
  const u = get('SELECT id FROM users WHERE owner_id = ? AND role = ?', [ownerId, 'sales']);
  return u?.id || null;
}

export function sanitizeUserList(users) { return users.map(serializeUser); }
