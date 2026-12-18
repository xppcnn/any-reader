import { describe, expect, it } from 'vitest';
import { FakeD1 } from './helpers/fake-d1';
import { FakeR2Bucket } from './helpers/fake-r2';
import { loginCookie, makeEnv, requestWithCookie } from './helpers/test-env';
import type { QaCreateResponse, QaListResponse } from '../src/shared/types';

async function authed(): Promise<{ env: Env; cookie: string; db: FakeD1 }> {
  const db = new FakeD1();
  const env = makeEnv(new FakeR2Bucket(), db);
  const cookie = await loginCookie(env);
  return { env, cookie, db };
}

const docPath = 'Agent设计模式之美/04-Reflection 模式.md';
const valid = {
  docPath,
  targetType: 'image',
  blockAnchor: 'block-4',
  assetKey: 'Agent设计模式之美/images/loop.png',
  quote: 'Reflection 循环示意图',
  question: '讲讲这张图',
  answer: '这是一张反思循环示意图。',
};

async function create(cookie: string, env: Env, body: Record<string, unknown> = valid) {
  const res = await requestWithCookie(env, cookie, '/api/qa', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  expect(res.status).toBe(201);
  return (await res.json()) as QaCreateResponse;
}

describe('qa history API', () => {
  it('requires owner authentication', async () => {
    const env = makeEnv();
    expect((await requestWithCookie(env, '', `/api/qa?path=${encodeURIComponent(docPath)}`)).status).toBe(401);
    const post = await requestWithCookie(env, '', '/api/qa', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(valid),
    });
    expect(post.status).toBe(401);
    expect((await requestWithCookie(env, '', '/api/qa/x', { method: 'DELETE' })).status).toBe(401);
  });

  it('stores a turn, lists it per document, and deletes idempotently', async () => {
    const { env, cookie } = await authed();
    const { entry } = await create(cookie, env);
    expect(entry).toMatchObject({ docPath, targetType: 'image', question: valid.question, answer: valid.answer });
    await create(cookie, env, { ...valid, docPath: 'other.md', question: '别篇的问题' });

    const res = await requestWithCookie(env, cookie, `/api/qa?path=${encodeURIComponent(docPath)}`);
    expect(res.status).toBe(200);
    const list = (await res.json()) as QaListResponse;
    expect(list.entries).toHaveLength(1);
    expect(list.entries[0]?.id).toBe(entry.id);

    for (let i = 0; i < 2; i += 1) {
      const del = await requestWithCookie(env, cookie, `/api/qa/${entry.id}`, { method: 'DELETE' });
      expect(del.status).toBe(200);
      await expect(del.json()).resolves.toEqual({ ok: true });
    }
    const after = (await (
      await requestWithCookie(env, cookie, `/api/qa?path=${encodeURIComponent(docPath)}`)
    ).json()) as QaListResponse;
    expect(after.entries).toHaveLength(0);
  });

  it('validates payloads and query', async () => {
    const { env, cookie } = await authed();
    const cases: Array<Record<string, unknown>> = [
      { ...valid, docPath: '../x' },
      { ...valid, targetType: 'video' },
      { ...valid, question: '   ' },
      { ...valid, question: 'a'.repeat(2001) },
      { ...valid, answer: '' },
      { ...valid, answer: 'a'.repeat(32001) },
      { ...valid, quote: 'a'.repeat(4001) },
      { ...valid, blockAnchor: 'a'.repeat(121) },
      { ...valid, startOffset: 5, endOffset: 2 },
    ];
    for (const body of cases) {
      const res = await requestWithCookie(env, cookie, '/api/qa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      expect(res.status, JSON.stringify(body).slice(0, 60)).toBe(400);
    }
    const badPath = await requestWithCookie(env, cookie, `/api/qa?path=${encodeURIComponent('../x')}`);
    expect(badPath.status).toBe(400);
  });
});
