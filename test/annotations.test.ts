import { describe, expect, it } from 'vitest';
import { FakeD1 } from './helpers/fake-d1';
import { FakeR2Bucket } from './helpers/fake-r2';
import { loginCookie, makeEnv, requestWithCookie } from './helpers/test-env';
import type { Annotation, AnnotationCreateResponse, AnnotationListResponse, AnnotationUpdateResponse } from '../src/shared/types';

async function authed(): Promise<{ env: Env; cookie: string; db: FakeD1 }> {
  const db = new FakeD1();
  const env = makeEnv(new FakeR2Bucket(), db);
  const cookie = await loginCookie(env);
  return { env, cookie, db };
}

const docPath = 'Agent设计模式之美/04-Reflection 模式.md';

const validBody = {
  docPath,
  docKind: 'markdown',
  targetType: 'text',
  blockAnchor: 'block-2',
  startOffset: 4,
  endOffset: 21,
  quote: '把「一次生成」变成「生成—评估—改进」的小循环',
  prefix: '它',
  suffix: '，是提升',
  color: 'yellow',
  note: '和 code review 是同一个思路',
};

async function create(cookie: string, env: Env, body: Record<string, unknown> = validBody): Promise<Annotation> {
  const res = await requestWithCookie(env, cookie, '/api/annotations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  expect(res.status).toBe(201);
  const data = (await res.json()) as AnnotationCreateResponse;
  return data.annotation;
}

describe('annotations API', () => {
  it('requires an authenticated owner session', async () => {
    const env = makeEnv();
    expect((await requestWithCookie(env, '', `/api/annotations?path=${encodeURIComponent(docPath)}`)).status).toBe(401);
    const post = await requestWithCookie(env, '', '/api/annotations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(validBody),
    });
    expect(post.status).toBe(401);
    expect((await requestWithCookie(env, '', '/api/annotations/x', { method: 'PATCH', body: '{}' })).status).toBe(401);
    expect((await requestWithCookie(env, '', '/api/annotations/x', { method: 'DELETE' })).status).toBe(401);
  });

  it('creates an annotation and lists it by document path', async () => {
    const { env, cookie } = await authed();
    const created = await create(cookie, env);
    expect(created.id).toMatch(/.+/);
    expect(created).toMatchObject({
      docPath,
      docKind: 'markdown',
      targetType: 'text',
      blockAnchor: 'block-2',
      startOffset: 4,
      endOffset: 21,
      quote: validBody.quote,
      color: 'yellow',
      note: validBody.note,
      qa: [],
    });
    expect(created.createdAt).toBeGreaterThan(0);
    expect(created.updatedAt).toBe(created.createdAt);

    const other = await create(cookie, env, { ...validBody, docPath: 'other.md', quote: '另一篇的文字' });

    const res = await requestWithCookie(env, cookie, `/api/annotations?path=${encodeURIComponent(docPath)}`);
    expect(res.status).toBe(200);
    const list = (await res.json()) as AnnotationListResponse;
    expect(list.annotations.map((a) => a.id)).toEqual([created.id]);
    expect(list.annotations.some((a) => a.id === other.id)).toBe(false);
  });

  it('rejects invalid create payloads', async () => {
    const { env, cookie } = await authed();
    const cases: Array<Record<string, unknown>> = [
      { ...validBody, docPath: '../etc/passwd' },
      { ...validBody, docKind: 'html' },
      { ...validBody, targetType: 'video' },
      { ...validBody, color: 'red' },
      { ...validBody, endOffset: 2 },
      { ...validBody, startOffset: -1 },
      { ...validBody, blockAnchor: 'a'.repeat(121) },
      { ...validBody, quote: 'a'.repeat(4001) },
      { ...validBody, note: 'a'.repeat(4001) },
      { ...validBody, quote: '', assetKey: '' },
      { ...validBody, qa: 'not-an-array' },
      { ...validBody, qa: [{ question: '', answer: 'x' }] },
      { ...validBody, qa: [{ question: 'q', answer: 'a'.repeat(20000) }] },
    ];
    for (const body of cases) {
      const res = await requestWithCookie(env, cookie, '/api/annotations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      expect(res.status, JSON.stringify(body).slice(0, 80)).toBe(400);
    }
  });

  it('supports image annotations with an asset key and no text offsets', async () => {
    const { env, cookie } = await authed();
    const created = await create(cookie, env, {
      docPath,
      targetType: 'image',
      blockAnchor: 'block-4',
      assetKey: 'Agent设计模式之美/images/reflection.png',
      quote: 'Reflection 循环示意图',
    });
    expect(created.targetType).toBe('image');
    expect(created.assetKey).toContain('images/reflection.png');
    expect(created.startOffset).toBe(0);
  });

  it('lists globally, filters with q, and honours limit', async () => {
    const { env, cookie, db } = await authed();
    const first = await create(cookie, env, { ...validBody, note: 'first note' });
    const second = await create(cookie, env, { ...validBody, docPath: 'other.md', quote: 'Raft 多数派', note: 'raft note' });
    const third = await create(cookie, env, {
      ...validBody,
      docPath: 'third.md',
      quote: '无关',
      note: 'needle in note',
    });

    // Make ordering deterministic when creates land in the same millisecond.
    db.annotations.find((row) => row.id === first.id)!.updated_at = 1000;
    db.annotations.find((row) => row.id === second.id)!.updated_at = 2000;
    db.annotations.find((row) => row.id === third.id)!.updated_at = 3000;

    const all = (await (await requestWithCookie(env, cookie, '/api/annotations')).json()) as AnnotationListResponse;
    expect(all.annotations.map((a) => a.id)).toEqual([third.id, second.id, first.id]);

    const byQuote = (await (
      await requestWithCookie(env, cookie, `/api/annotations?q=${encodeURIComponent('raft')}`)
    ).json()) as AnnotationListResponse;
    expect(byQuote.annotations.map((a) => a.id)).toEqual([second.id]);

    const byNote = (await (await requestWithCookie(env, cookie, '/api/annotations?q=needle')).json()) as AnnotationListResponse;
    expect(byNote.annotations.map((a) => a.id)).toEqual([third.id]);

    const limited = (await (await requestWithCookie(env, cookie, '/api/annotations?limit=2')).json()) as AnnotationListResponse;
    expect(limited.annotations).toHaveLength(2);
    expect(limited.annotations.some((a) => a.id === first.id)).toBe(false);

    const badPath = await requestWithCookie(env, cookie, `/api/annotations?path=${encodeURIComponent('../x')}`);
    expect(badPath.status).toBe(400);
  });

  it('patches note, color and qa, and rejects empty or unknown updates', async () => {
    const { env, cookie } = await authed();
    const created = await create(cookie, env);
    const qa = [{ question: '解释这段', answer: '评审者是同一个模型换一个提示词角色。' }];
    const res = await requestWithCookie(env, cookie, `/api/annotations/${created.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ note: '更新后的笔记', color: 'green', qa }),
    });
    expect(res.status).toBe(200);
    const updated = (await res.json()) as AnnotationUpdateResponse;
    expect(updated.annotation).toMatchObject({ id: created.id, note: '更新后的笔记', color: 'green', qa });
    expect(updated.annotation.updatedAt).toBeGreaterThanOrEqual(created.updatedAt);
    expect(updated.annotation.quote).toBe(created.quote);

    const empty = await requestWithCookie(env, cookie, `/api/annotations/${created.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(empty.status).toBe(400);

    const unknown = await requestWithCookie(env, cookie, '/api/annotations/missing-id', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ note: 'x' }),
    });
    expect(unknown.status).toBe(404);
  });

  it('deletes an annotation idempotently', async () => {
    const { env, cookie } = await authed();
    const created = await create(cookie, env);
    for (let i = 0; i < 2; i += 1) {
      const res = await requestWithCookie(env, cookie, `/api/annotations/${created.id}`, { method: 'DELETE' });
      expect(res.status).toBe(200);
      await expect(res.json()).resolves.toEqual({ ok: true });
    }
    const list = (await (
      await requestWithCookie(env, cookie, `/api/annotations?path=${encodeURIComponent(docPath)}`)
    ).json()) as AnnotationListResponse;
    expect(list.annotations).toHaveLength(0);
  });
});
