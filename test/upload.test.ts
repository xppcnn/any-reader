import { describe, expect, it } from 'vitest';
import { UPLOAD_MAX_BYTES } from '../src/worker/upload';
import { FakeR2Bucket } from './helpers/fake-r2';
import { loginCookie, makeEnv, requestWithCookie } from './helpers/test-env';

async function authed(): Promise<{ env: Env; cookie: string; bucket: FakeR2Bucket }> {
  const bucket = new FakeR2Bucket();
  const env = makeEnv(bucket);
  const cookie = await loginCookie(env);
  return { env, cookie, bucket };
}

describe('upload API', () => {
  it('requires owner auth', async () => {
    const env = makeEnv();
    const res = await requestWithCookie(env, '', '/api/upload?path=notes/a.md', { method: 'PUT', body: 'hello' });
    expect(res.status).toBe(401);
  });

  it('streams bytes into R2 and they are readable via /api/file', async () => {
    const { env, cookie } = await authed();
    const res = await requestWithCookie(env, cookie, '/api/upload?path=notes%2F%E6%96%B0%E7%AC%94%E8%AE%B0.md', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: '# 你好\n',
    });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ ok: true, path: 'notes/新笔记.md' });

    const file = await requestWithCookie(env, cookie, `/api/file?path=${encodeURIComponent('notes/新笔记.md')}`);
    expect(file.status).toBe(200);
    expect(file.headers.get('content-type')).toContain('text/markdown');
    await expect(file.text()).resolves.toBe('# 你好\n');
  });

  it('overwrites an existing key', async () => {
    const { env, cookie } = await authed();
    const put = (body: string) =>
      requestWithCookie(env, cookie, '/api/upload?path=notes/a.txt', { method: 'PUT', body });
    await put('first');
    await put('second');
    const file = await requestWithCookie(env, cookie, '/api/file?path=notes/a.txt');
    await expect(file.text()).resolves.toBe('second');
  });

  it('rejects invalid paths and oversized uploads', async () => {
    const { env, cookie } = await authed();
    const bad = await requestWithCookie(env, cookie, '/api/upload?path=..%2Fa.md', { method: 'PUT', body: 'x' });
    expect(bad.status).toBe(400);
    const huge = await requestWithCookie(env, cookie, '/api/upload?path=big.bin', {
      method: 'PUT',
      headers: { 'Content-Length': String(UPLOAD_MAX_BYTES + 1) },
      body: 'x',
    });
    expect(huge.status).toBe(413);
    await expect(huge.json()).resolves.toMatchObject({ limit: UPLOAD_MAX_BYTES });
  });

  it('supports HEAD on /api/file for range probes', async () => {
    const { env, cookie, bucket } = await authed();
    bucket.put('docs/guide.pdf', '%PDF-1.4');
    const head = await requestWithCookie(env, cookie, '/api/file?path=docs/guide.pdf', { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(head.headers.get('content-type')).toBe('application/pdf');
    expect(head.headers.get('accept-ranges')).toBe('bytes');
    expect(head.headers.get('content-length')).toBe('8');
    const missing = await requestWithCookie(env, cookie, '/api/file?path=missing.pdf', { method: 'HEAD' });
    expect(missing.status).toBe(404);
    const unauth = await requestWithCookie(env, '', '/api/file?path=docs/guide.pdf', { method: 'HEAD' });
    expect(unauth.status).toBe(401);
  });
});
