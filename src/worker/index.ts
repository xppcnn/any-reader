import { Hono } from 'hono';
import './env';

export const app = new Hono<{ Bindings: Env }>();

app.get('/api/auth/me', (c) => c.json({ authenticated: false }));

app.all('/api/*', (c) => c.json({ error: '接口不存在' }, 404));

export default app;
