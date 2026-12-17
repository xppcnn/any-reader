import { Hono } from 'hono';
import {
  buildClearCookie,
  buildSessionCookie,
  isAuthenticated,
  readAuthConfig,
  requireOwner,
  SESSION_TTL_SECONDS,
  signSession,
  verifyCredentials,
} from './auth';
import { listTree } from './tree';
import { isValidPrefix } from '../shared/path';
import './env';

export const app = new Hono<{ Bindings: Env }>();

app.get('/api/auth/me', async (c) => {
  const { ok, username } = await isAuthenticated(c.req.raw, c.env);
  if (!ok) return c.json({ authenticated: false });
  return c.json({ authenticated: true, username, role: 'owner' });
});

app.post('/api/auth/login', async (c) => {
  const config = readAuthConfig(c.env);
  if (!config) return c.json({ error: '服务端未配置账号' }, 500);

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: '请求体格式错误' }, 400);
  }
  const record = (body ?? {}) as Record<string, unknown>;
  const username = typeof record.username === 'string' ? record.username : '';
  const password = typeof record.password === 'string' ? record.password : '';

  const ok = await verifyCredentials(username, password, config);
  if (!ok) return c.json({ error: '用户名或密码错误' }, 401);

  const expiresAt = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  const token = await signSession(expiresAt, config);
  c.header('Set-Cookie', buildSessionCookie(token, c.req.url, SESSION_TTL_SECONDS));
  return c.json({ ok: true, username: config.username });
});

app.post('/api/auth/logout', (c) => {
  c.header('Set-Cookie', buildClearCookie(c.req.url));
  return c.json({ ok: true });
});

app.get('/api/tree', requireOwner, async (c) => {
  const prefix = c.req.query('prefix') ?? '';
  if (!isValidPrefix(prefix)) return c.json({ error: '非法目录前缀' }, 400);
  const tree = await listTree(c.env.BUCKET, prefix);
  return c.json(tree);
});

app.all('/api/*', (c) => c.json({ error: '接口不存在' }, 404));

export default app;
