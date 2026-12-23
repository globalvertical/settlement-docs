import express from 'express';
import { all, get, run } from '../db.js';
import { requireAuth } from '../auth.js';
import { addSseClient } from '../realtime.js';

const router = express.Router();
router.use(['/notifications', '/events'], requireAuth);

router.get('/notifications', (req, res) => {
  const notifications = all('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 80', [req.user.id]);
  const unread = get('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND is_read = 0', [req.user.id]).n;
  res.json({ notifications: notifications.map((n) => ({ ...n, is_read: Boolean(n.is_read) })), unread });
});

router.post('/notifications/:id/read', (req, res) => {
  run('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
  res.json({ ok: true });
});
router.post('/notifications/read-all', (req, res) => {
  run('UPDATE notifications SET is_read = 1 WHERE user_id = ?', [req.user.id]);
  res.json({ ok: true });
});

// SSE 实时订阅
router.get('/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  addSseClient(req.user.id, res);
});

export default router;
