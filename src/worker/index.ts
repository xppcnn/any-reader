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
import { buildFileResponseHeaders, parseRangeHeader } from './file';
import { deleteLibraryFile, deleteLibraryFolder, isSameOrigin } from './library';
import { deleteProgress, getProgress, listProgress, putProgress, validateProgressInput } from './progress';
import { handleUpload } from './upload';
import {
  createAnnotation,
  deleteAnnotation,
  listAnnotations,
  parseAnnotationLimit,
  updateAnnotation,
  validateAnnotationCreate,
  validateAnnotationUpdate,
} from './annotations';
import { handleAsk, isAiConfigured, MAX_BODY_CHARS, validateAskInput } from './ai';
import { createQaHistory, deleteQaHistory, listQaHistory, parseQaLimit, validateQaInput } from './qa';
import { isValidKey, isValidPrefix } from '../shared/path';
import { processClip, registerClipRoutes, sweepClips, type ClipJob } from './clips';
import { registerTranslationRoutes } from './translations';
import {
  processTranslationJob,
  sweepTranslationJobs,
  TRANSLATIONS_QUEUE_NAME,
  type TranslationQueueMessage,
} from './translation-jobs';
import './env';

export const app = new Hono<{ Bindings: Env }>();

app.get('/api/auth/me', async (c) => {
  const { ok, username, renewedCookie } = await isAuthenticated(c.req.raw, c.env);
  if (!ok) return c.json({ authenticated: false });
  if (renewedCookie) c.header('Set-Cookie', renewedCookie);
  const ai = isAiConfigured(c.env);
  return c.json({ authenticated: true, username, role: 'owner', features: { ai, aiVision: ai } });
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
  const cursor = c.req.query('cursor') ?? undefined;
  const tree = await listTree(c.env.BUCKET, prefix, cursor);
  return c.json(tree);
});

app.get('/api/file', requireOwner, async (c) => {
  const key = c.req.query('path') ?? '';
  if (!isValidKey(key)) return c.json({ error: '非法文件路径' }, 400);

  const head = await c.env.BUCKET.head(key);
  if (!head) return c.json({ error: '文件不存在' }, 404);

  const etag = head.httpEtag || head.etag;
  const rangeResult = parseRangeHeader(c.req.header('range'), head.size);

  if (rangeResult.kind === 'invalid') {
    return new Response(JSON.stringify({ error: '请求范围无效' }), {
      status: 416,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Range': `bytes */${head.size}`,
      },
    });
  }

  if (rangeResult.kind === 'none') {
    const object = await c.env.BUCKET.get(key);
    if (!object) return c.json({ error: '文件不存在' }, 404);
    const headers = buildFileResponseHeaders(key, etag, head.size);
    return new Response(object.body, { status: 200, headers });
  }

  const { range } = rangeResult;
  const object = await c.env.BUCKET.get(key, { range: { offset: range.offset, length: range.length } });
  if (!object) return c.json({ error: '文件不存在' }, 404);
  const headers = buildFileResponseHeaders(key, etag, range.length);
  headers.set('Content-Range', `bytes ${range.start}-${range.end}/${head.size}`);
  return new Response(object.body, { status: 206, headers });
});

app.on('HEAD', '/api/file', requireOwner, async (c) => {
  const key = c.req.query('path') ?? '';
  if (!isValidKey(key)) return c.json({ error: '非法文件路径' }, 400);
  const head = await c.env.BUCKET.head(key);
  if (!head) return c.json({ error: '文件不存在' }, 404);
  const etag = head.httpEtag || head.etag;
  const headers = buildFileResponseHeaders(key, etag, head.size);
  return new Response(null, { status: 200, headers });
});

app.delete('/api/file', requireOwner, async (c) => {
  if (!isSameOrigin(c.req.raw)) return c.json({ error: '请求来源无效' }, 403);
  const key = c.req.query('path') ?? '';
  if (!isValidKey(key)) return c.json({ error: '非法文件路径' }, 400);
  const result = await deleteLibraryFile(c.env, key);
  return c.json(result);
});

app.delete('/api/folder', requireOwner, async (c) => {
  if (!isSameOrigin(c.req.raw)) return c.json({ error: '请求来源无效' }, 403);
  const prefix = c.req.query('prefix') ?? '';
  if (!prefix || !prefix.endsWith('/') || !isValidPrefix(prefix)) return c.json({ error: '非法目录前缀' }, 400);
  const result = await deleteLibraryFolder(c.env, prefix);
  return c.json(result);
});

app.put('/api/upload', requireOwner, async (c) => {
  const key = c.req.query('path') ?? '';
  const result = await handleUpload(c.env, key, c.req.raw);
  return c.json(result.body, result.status as 200);
});

app.get('/api/progress', requireOwner, async (c) => {
  const path = c.req.query('path');
  if (path !== undefined) {
    if (!isValidKey(path)) return c.json({ error: '非法文件路径' }, 400);
    const progress = await getProgress(c.env, path);
    return c.json({ progress });
  }
  const entries = await listProgress(c.env, c.req.query('limit'));
  return c.json({ entries });
});

app.put('/api/progress', requireOwner, async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: '请求体格式错误' }, 400);
  }
  const parsed = validateProgressInput(body);
  if (!parsed.ok) return c.json({ error: parsed.error }, 400);
  const result = await putProgress(c.env, parsed.value);
  return c.json(result);
});

app.delete('/api/progress', requireOwner, async (c) => {
  const path = c.req.query('path') ?? '';
  if (!isValidKey(path)) return c.json({ error: '非法文件路径' }, 400);
  await deleteProgress(c.env, path);
  return c.json({ ok: true });
});

app.get('/api/annotations', requireOwner, async (c) => {
  const path = c.req.query('path');
  if (path !== undefined && !isValidKey(path)) return c.json({ error: '非法文件路径' }, 400);
  const q = c.req.query('q') ?? '';
  if (q.length > 200) return c.json({ error: '搜索关键词过长' }, 400);
  const limit = parseAnnotationLimit(c.req.query('limit'));
  const annotations = await listAnnotations(c.env, { path, q, limit });
  return c.json({ annotations });
});

app.post('/api/annotations', requireOwner, async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: '请求体格式错误' }, 400);
  }
  const parsed = validateAnnotationCreate(body);
  if (!parsed.ok) return c.json({ error: parsed.error }, 400);
  const annotation = await createAnnotation(c.env, parsed.value);
  return c.json({ annotation }, 201);
});

app.patch('/api/annotations/:id', requireOwner, async (c) => {
  const id = c.req.param('id');
  if (!id || id.length > 80) return c.json({ error: '非法摘录 ID' }, 400);
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: '请求体格式错误' }, 400);
  }
  const parsed = validateAnnotationUpdate(body);
  if (!parsed.ok) return c.json({ error: parsed.error }, 400);
  const annotation = await updateAnnotation(c.env, id, parsed.value);
  if (!annotation) return c.json({ error: '摘录不存在' }, 404);
  return c.json({ annotation });
});

app.delete('/api/annotations/:id', requireOwner, async (c) => {
  const id = c.req.param('id');
  if (!id || id.length > 80) return c.json({ error: '非法摘录 ID' }, 400);
  await deleteAnnotation(c.env, id);
  return c.json({ ok: true });
});

app.get('/api/qa', requireOwner, async (c) => {
  const path = c.req.query('path') ?? '';
  if (!isValidKey(path)) return c.json({ error: '非法文件路径' }, 400);
  const limit = parseQaLimit(c.req.query('limit'));
  const entries = await listQaHistory(c.env, path, limit);
  return c.json({ entries });
});

app.post('/api/qa', requireOwner, async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: '请求体格式错误' }, 400);
  }
  const parsed = validateQaInput(body);
  if (!parsed.ok) return c.json({ error: parsed.error }, 400);
  const entry = await createQaHistory(c.env, parsed.value);
  return c.json({ entry }, 201);
});

app.delete('/api/qa/:id', requireOwner, async (c) => {
  const id = c.req.param('id');
  if (!id || id.length > 80) return c.json({ error: '非法问答 ID' }, 400);
  await deleteQaHistory(c.env, id);
  return c.json({ ok: true });
});

app.post('/api/ai/ask', requireOwner, async (c) => {
  const raw = await c.req.text();
  if (raw.length > MAX_BODY_CHARS) return c.json({ error: '请求体过大' }, 413);
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return c.json({ error: '请求体格式错误' }, 400);
  }
  const parsed = validateAskInput(body);
  if (!parsed.ok) return c.json({ error: parsed.error }, 400);
  return handleAsk(c.env, parsed.value, c.req.raw.signal);
});

registerClipRoutes(app);
registerTranslationRoutes(app);

app.all('/api/*', (c) => c.json({ error: '接口不存在' }, 404));

export default {
  fetch: (request: Request, env: Env, ctx: ExecutionContext) => app.fetch(request, env, ctx),
  async queue(batch: MessageBatch<unknown>, env: Env): Promise<void> {
    if (batch.queue === TRANSLATIONS_QUEUE_NAME) {
      for (const message of batch.messages) {
        try {
          const result = await processTranslationJob(env, message.body as TranslationQueueMessage);
          if (result.retryDelaySeconds !== null) {
            message.retry({ delaySeconds: result.retryDelaySeconds });
          }
        } catch {
          message.retry();
        }
      }
      return;
    }
    for (const message of batch.messages) {
      const body = message.body as ClipJob;
      try { await processClip(env, body); }
      catch { message.retry(); }
    }
  },
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(Promise.allSettled([sweepClips(env), sweepTranslationJobs(env)]));
  },
} satisfies ExportedHandler<Env>;
