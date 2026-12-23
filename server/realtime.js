// 实时订阅（SSE）：财务/业务员/管理员按用户维度推送
import { all, run, nowIso } from './db.js';
import { uid } from './template-engine.js';

const clients = new Map(); // userId -> Set<{res, id}>

export function addSseClient(userId, res) {
  const entry = { res, id: uid('sse') };
  if (!clients.has(userId)) clients.set(userId, new Set());
  clients.get(userId).add(entry);
  res.write(`retry: 3000\n\n`);
  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, at: nowIso() })}\n\n`);
  const heartbeat = setInterval(() => {
    try { res.write(`: ping ${Date.now()}\n\n`); } catch { /* ignore */ }
  }, 25000);
  const cleanup = () => {
    clearInterval(heartbeat);
    const set = clients.get(userId);
    if (set) { set.delete(entry); if (!set.size) clients.delete(userId); }
  };
  res.on('close', cleanup);
  res.on('error', cleanup);
  return entry;
}

export function publishToUser(userId, event) {
  const set = clients.get(userId);
  if (!set) return 0;
  let sent = 0;
  const payload = `event: message\ndata: ${JSON.stringify(event)}\n\n`;
  for (const c of [...set]) {
    try { c.res.write(payload); sent += 1; } catch { set.delete(c); }
  }
  return sent;
}

export function publishToRoles(roles, event) {
  const users = all(`SELECT id FROM users WHERE is_active = 1 AND role IN (${roles.map(() => '?').join(',')})`, roles);
  let sent = 0;
  for (const u of users) sent += publishToUser(u.id, event);
  return sent;
}

export function notify({ userIds = [], roles = [], businessId = null, type, title, message, eventType = null }) {
  const ids = new Set(userIds.filter(Boolean));
  if (roles.length) {
    for (const u of all(`SELECT id FROM users WHERE is_active = 1 AND role IN (${roles.map(() => '?').join(',')})`, roles)) ids.add(u.id);
  }
  const now = nowIso();
  const created = [];
  let evt = null;
  for (const userId of ids) {
    const id = uid('ntf');
    run(`INSERT INTO notifications (id, user_id, business_id, type, title, message, is_read, created_at) VALUES (?,?,?,?,?,?,0,?)`, [id, userId, businessId, type, title, message, now]);
    created.push({ id, userId });
    const payload = { type: eventType || type, title, message, businessId, notificationId: id, at: now };
    if (!eventType || eventType === 'notification') {
      publishToUser(userId, payload);
    }
    evt = payload;
  }
  if (eventType && eventType !== 'notification') {
    const broadcastPayload = { type: eventType, title, message, businessId, at: now };
    for (const userId of ids) publishToUser(userId, broadcastPayload);
  }
  return created;
}
