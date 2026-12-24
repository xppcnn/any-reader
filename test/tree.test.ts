import { describe, expect, it } from 'vitest';
import { app } from '../src/worker/index';
import { FakeR2Bucket } from './helpers/fake-r2';
import { loginCookie, makeEnv, requestWithCookie } from './helpers/test-env';
import type { TreeResponse } from '../src/shared/types';

function seed(): FakeR2Bucket {
  const bucket = new FakeR2Bucket();
  bucket.put('ch10.md', 'ten');
  bucket.put('ch2.md', 'two');
  bucket.put('ch1.md', 'one');
  bucket.put('.DS_Store', 'junk');
  bucket.put('.hidden/secret.md', 'secret');
  bucket.put('docs/readme.md', 'readme');
  bucket.put('docs/rust/ch10.md', 'ten');
  bucket.put('docs/rust/ch2.md', 'two');
  bucket.put('docs/rust/ch1.md', 'one');
  bucket.put('docs/rust/note.txt', 'note');
  bucket.put('docs/rust/.DS_Store', 'junk');
  bucket.put('docs/.hidden/x.md', 'hidden');
  bucket.put('docs/other/a.md', 'a');
  bucket.put('img/raft.png', 'png');
  bucket.put('中文 目录/文件.md', 'cn');
  return bucket;
}

describe('GET /api/tree', () => {
  it('rejects unauthenticated requests', async () => {
    const env = makeEnv(seed());
    const res = await app.request('http://localhost/api/tree', {}, env);
    expect(res.status).toBe(401);
  });

  it('lists root folders and naturally sorted files while hiding dot entries', async () => {
    const env = makeEnv(seed());
    const cookie = await loginCookie(env);
    const res = await requestWithCookie(env, cookie, '/api/tree');
    expect(res.status).toBe(200);
    const body = (await res.json()) as TreeResponse;
    expect(body.prefix).toBe('');
    expect(body.truncated).toBe(false);
    expect(body.folders.map((f) => f.name)).toEqual(['docs', 'img', '中文 目录']);
    expect(body.folders.find((f) => f.name === 'docs')).toEqual({ name: 'docs', path: 'docs/' });
    expect(body.files.map((f) => f.name)).toEqual(['ch1.md', 'ch2.md', 'ch10.md']);
    expect(body.files.find((f) => f.name === 'ch1.md')).toEqual({ name: 'ch1.md', path: 'ch1.md', size: 3 });
  });

  it('lists a nested prefix with folders and files', async () => {
    const env = makeEnv(seed());
    const cookie = await loginCookie(env);
    const docsRes = await requestWithCookie(env, cookie, '/api/tree?prefix=docs/');
    const docs = (await docsRes.json()) as TreeResponse;
    expect(docs.folders.map((f) => f.name)).toEqual(['other', 'rust']);
    expect(docs.folders.find((f) => f.name === 'rust')?.path).toBe('docs/rust/');
    expect(docs.files.map((f) => f.name)).toEqual(['readme.md']);

    const rustRes = await requestWithCookie(env, cookie, '/api/tree?prefix=docs/rust/');
    const rust = (await rustRes.json()) as TreeResponse;
    expect(rust.folders).toEqual([]);
    expect(rust.files.map((f) => f.name)).toEqual(['ch1.md', 'ch2.md', 'ch10.md', 'note.txt']);
  });

  it('rejects invalid prefixes with 400', async () => {
    const env = makeEnv(seed());
    const cookie = await loginCookie(env);
    for (const prefix of ['docs', '/docs/', '../', 'docs/../', 'docs//']) {
      const res = await requestWithCookie(env, cookie, `/api/tree?prefix=${encodeURIComponent(prefix)}`);
      expect(res.status, prefix).toBe(400);
    }
  });

  it('follows cursors across pages until complete', async () => {
    const bucket = new FakeR2Bucket();
    bucket.pageSize = 2;
    for (const name of ['a1.md', 'a2.md', 'a3.md', 'a4.md', 'a5.md']) bucket.put(name, 'x');
    bucket.put('zdir/inside.md', 'x');
    const env = makeEnv(bucket);
    const cookie = await loginCookie(env);
    const res = await requestWithCookie(env, cookie, '/api/tree');
    const body = (await res.json()) as TreeResponse;
    expect(res.status).toBe(200);
    expect(body.truncated).toBe(false);
    expect(body.files.map((f) => f.name)).toEqual(['a1.md', 'a2.md', 'a3.md', 'a4.md', 'a5.md']);
    expect(body.folders.map((f) => f.name)).toEqual(['zdir']);
    expect(bucket.listCalls).toBeGreaterThanOrEqual(3);
  });

  it('marks truncated when more than 5 pages remain and resumes via ?cursor=', async () => {
    const bucket = new FakeR2Bucket();
    bucket.pageSize = 2;
    for (let i = 1; i <= 22; i += 1) bucket.put(`file${String(i).padStart(2, '0')}.md`, 'x');
    const env = makeEnv(bucket);
    const cookie = await loginCookie(env);
    const res = await requestWithCookie(env, cookie, '/api/tree');
    const body = (await res.json()) as TreeResponse;
    expect(res.status).toBe(200);
    expect(body.truncated).toBe(true);
    expect(body.files).toHaveLength(10);
    expect(body.nextCursor).toBeTruthy();
    expect(bucket.listCalls).toBe(5);

    const page2Res = await requestWithCookie(env, cookie, `/api/tree?cursor=${encodeURIComponent(body.nextCursor!)}`);
    const page2 = (await page2Res.json()) as TreeResponse;
    expect(page2Res.status).toBe(200);
    expect(page2.files).toHaveLength(10);
    expect(page2.files[0]?.name).not.toBe(body.files[0]?.name);
  });
});
