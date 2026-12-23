import express from 'express';
import cookieParser from 'cookie-parser';
import fs from 'node:fs';
import path from 'node:path';
import { PORT, HOST, WEB_DIST, APP_ORIGIN, NODE_ENV, GITHUB_OAUTH_CONFIGURED, DOC_TYPES } from './config.js';
import { ensureSchema, get} from './db.js';
import { attachUser } from './auth.js';
import { ensureSeeded } from './seed.js';
import authRoutes from './routes/auth.js';
import businessRoutes from './routes/businesses.js';
import financeRoutes from './routes/finance.js';
import templateRoutes from './routes/templates.js';
import adminRoutes from './routes/admin.js';
import backupRoutes from './routes/backup.js';
import notificationRoutes from './routes/notifications.js';

ensureSchema();
ensureSeeded();

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});
app.use(cookieParser());
app.use(express.json({ limit: '80mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));
app.use(attachUser);

// 简单的 API 访问日志（不含请求体/密码，不记录查询串中的敏感信息）
app.use('/api', (req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    if (req.path.startsWith('/events')) return;
    const ms = Date.now() - start;
    console.log(`[api] ${req.method} ${req.originalUrl.split('?')[0]} -> ${res.statusCode} ${ms}ms ${req.user ? `${req.user.role}:${req.user.name}` : ''}`);
  });
  next();
});

app.get('/api/health', (req, res) => {
  res.json({
    ok: true, name: '结汇单证自动生成与财务审核系统', time: new Date().toISOString(),
    env: NODE_ENV, githubOAuthConfigured: GITHUB_OAUTH_CONFIGURED,
    counts: {
      users: get('SELECT COUNT(*) AS n FROM users').n,
      businesses: get('SELECT COUNT(*) AS n FROM businesses WHERE deleted_at IS NULL').n,
      documents: get('SELECT COUNT(*) AS n FROM documents').n,
      templates: get('SELECT COUNT(*) AS n FROM templates').n,
    },
  });
});

app.use('/api/auth', authRoutes);
app.use('/api', businessRoutes);
app.use('/api', financeRoutes);
app.use('/api', templateRoutes);
app.use('/api', backupRoutes);
app.use('/api', adminRoutes);
app.use('/api', notificationRoutes);

// 未匹配的 API 路径统一返回 JSON 404
app.use('/api', (req, res) => {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: '接口不存在' } });
});

// 前端静态资源（Vite build 产物）
if (fs.existsSync(WEB_DIST)) {
  app.use(express.static(WEB_DIST, {
    index: false,
    setHeaders(res, filePath) {
      if (/\.(js|css|woff2?|png|jpg|jpeg|svg|webp)$/.test(filePath)) res.setHeader('Cache-Control', 'public, max-age=3600');
    },
  }));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/uploads')) return next();
    res.sendFile(path.join(WEB_DIST, 'index.html'));
  });
} else {
  app.get('/', (req, res) => res.status(200).send('<h1>结汇单证系统 API 已启动</h1><p>前端尚未构建，请运行 npm run build。</p>'));
}

// 统一错误处理
app.use((err, req, res, _next) => {
  if (res.headersSent) return;
  if (err?.name === 'MulterError') {
    const msg = err.code === 'LIMIT_FILE_SIZE' ? '上传文件超过大小限制' : `文件上传失败：${err.message}`;
    return res.status(413).json({ error: { code: 'UPLOAD_ERROR', message: msg } });
  }
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ error: { code: 'PAYLOAD_TOO_LARGE', message: '请求内容过大，请减小备份文件体积' } });
  }
  if (err instanceof SyntaxError && err.status === 400) {
    return res.status(400).json({ error: { code: 'BAD_JSON', message: '请求 JSON 格式错误' } });
  }
  const status = err.status || 500;
  const code = err.code || 'INTERNAL_ERROR';
  const message = status >= 500 ? '服务器内部错误，请稍后重试' : (err.message || '请求失败');
  if (status >= 500) console.error('[error]', req.method, req.originalUrl.split('?')[0], err.stack || err.message);
  const payload = { error: { code, message, ...(err.extra || {}) } };
  if (err.validation) payload.validation = err.validation;
  res.status(status).json(payload);
});

const server = app.listen(PORT, HOST, () => {
  console.log(`\n  ${'结汇单证自动生成与财务审核系统'}`);
  console.log(`  本地访问: http://127.0.0.1:${PORT}`);
  if (HOST === '0.0.0.0') console.log(`  监听所有网卡: ${HOST}:${PORT}`);
  console.log(`  APP_ORIGIN=${APP_ORIGIN}  GitHub OAuth=${GITHUB_OAUTH_CONFIGURED ? '已配置' : '未配置（管理员登录需配置 GITHUB_CLIENT_ID/SECRET）'}\n`);
});
server.keepAliveTimeout = 120000;
server.headersTimeout = 125000;

process.on('SIGINT', () => { server.close(() => process.exit(0)); });
process.on('SIGTERM', () => { server.close(() => process.exit(0)); });
