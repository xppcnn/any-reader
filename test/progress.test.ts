import { describe, expect, it } from 'vitest';
import { FakeD1 } from './helpers/fake-d1';
import { FakeR2Bucket } from './helpers/fake-r2';
import { loginCookie, makeEnv, requestWithCookie } from './helpers/test-env';

async function authed(): Promise<{ env: Env; cookie: string; db: FakeD1 }> {
  const db = new FakeD1();
  const env = makeEnv(new FakeR2Bucket(), db);
  const cookie = await loginCookie(env);
  return { env, cookie, db };
}

const validBody = {
  path: 'Agent设计模式之美/01｜范式之变.md',
  kind: 'markdown',
  anchor: 'h2-第一代',
  index: 3,
  fraction: 0.567,
  total: 12,
  device: 'Safari · iOS',
};

describe('progress API', () => {
  it('requires an authenticated owner session', async () => {
    const env = makeEnv();
    const get = await requestWithCookie(env, '', '/api/progress?path=a.md');
    expect(get.status).toBe(401);
    const put = await requestWithCookie(env, '', '/api/progress', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(validBody),
    });
    expect(put.status).toBe(401);
    const del = await requestWithCookie(env, '', '/api/progress?path=a.md', { method: 'DELETE' });
    expect(del.status).toBe(401);
  });

  it('saves progress, clamps fraction and returns it on GET', async () => {
    const { env, cookie } = await authed();
    const put = await requestWithCookie(env, cookie, '/api/progress', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(validBody),
    });
    expect(put.status).toBe(200);
    const saved = (await put.json()) as { ok: boolean; updatedAt: number };
    expect(saved.ok).toBe(true);
    expect(typeof saved.updatedAt).toBe('number');

    const get = await requestWithCookie(
      env,
      cookie,
      `/api/progress?path=${encodeURIComponent(validBody.path)}`,
    );
    expect(get.status).toBe(200);
    await expect(get.json()).resolves.toEqual({
      progress: {
        path: validBody.path,
        kind: 'markdown',
        anchor: validBody.anchor,
        index: 3,
        fraction: 0.57,
        total: 12,
        device: 'Safari · iOS',
        updatedAt: saved.updatedAt,
      },
    });
  });

  it('returns progress:null for an unknown document', async () => {
    const { env, cookie } = await authed();
    const res = await requestWithCookie(env, cookie, '/api/progress?path=none.md');
    await expect(res.json()).resolves.toEqual({ progress: null });
  });

  it('overwrites the older row (last write wins) and lists newest first', async () => {
    const { env, cookie, db } = await authed();
    const send = (body: Record<string, unknown>) =>
      requestWithCookie(env, cookie, '/api/progress', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    await send(validBody);
    db.rows.get(validBody.path)!.updated_at = 1000;
    await send({ ...validBody, path: 'other.md', anchor: 'block-1', index: 1, fraction: 0.2 });
    db.rows.get('other.md')!.updated_at = 2000;
    await send({ ...validBody, anchor: 'block-9', index: 9, fraction: 0.5 });

    const list = await requestWithCookie(env, cookie, '/api/progress');
    const data = (await list.json()) as { entries: Array<{ path: string; anchor: string; index: number }> };
    expect(data.entries.map((entry) => entry.path)).toEqual([validBody.path, 'other.md']);
    expect(data.entries[0]).toMatchObject({ anchor: 'block-9', index: 9, fraction: 0.5 });

    const limited = await requestWithCookie(env, cookie, '/api/progress?limit=1');
    const one = (await limited.json()) as { entries: unknown[] };
    expect(one.entries).toHaveLength(1);
  });

  it('validates paths, kinds, anchors and indexes', async () => {
    const { env, cookie } = await authed();
    const put = (body: Record<string, unknown>) =>
      requestWithCookie(env, cookie, '/api/progress', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    expect((await put({ ...validBody, path: '../evil.md' })).status).toBe(400);
    expect((await put({ ...validBody, kind: 'video' })).status).toBe(400);
    expect((await put({ ...validBody, anchor: '' })).status).toBe(400);
    expect((await put({ ...validBody, anchor: 'a\u0000b' })).status).toBe(400);
    expect((await put({ ...validBody, index: -1 })).status).toBe(400);
    expect((await put({ ...validBody, index: 1.5 })).status).toBe(400);
    expect((await put({ ...validBody, kind: 'pdf', index: 0 })).status).toBe(400);
    expect((await put({ ...validBody, kind: 'pdf', index: 1, anchor: 'pdf' })).status).toBe(200);
    expect((await put({ ...validBody, total: -3 })).status).toBe(400);
    const badList = await requestWithCookie(env, cookie, '/api/progress?path=..%2Fevil.md');
    expect(badList.status).toBe(400);
  });

  it('deletes a progress row', async () => {
    const { env, cookie } = await authed();
    await requestWithCookie(env, cookie, '/api/progress', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(validBody),
    });
    const del = await requestWithCookie(
      env,
      cookie,
      `/api/progress?path=${encodeURIComponent(validBody.path)}`,
      { method: 'DELETE' },
    );
    expect(del.status).toBe(200);
    const get = await requestWithCookie(
      env,
      cookie,
      `/api/progress?path=${encodeURIComponent(validBody.path)}`,
    );
    await expect(get.json()).resolves.toEqual({ progress: null });
    expect((await requestWithCookie(env, cookie, '/api/progress?path=..%2Fbad.md', { method: 'DELETE' })).status).toBe(400);
  });
});
