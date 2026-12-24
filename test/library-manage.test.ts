// @vitest-environment node
import { readFileSync } from 'node:fs';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { app } from '../src/worker/index';
import { FakeR2Bucket } from './helpers/fake-r2';
import { loginCookie, makeEnv, requestWithCookie } from './helpers/test-env';

class SqliteStatement {
  private args: unknown[] = [];
  constructor(private readonly statement: StatementSync) {}
  bind(...args: unknown[]) {
    this.args = args;
    return this;
  }
  async first<T>() {
    return (this.statement.get(...(this.args as never[])) ?? null) as T | null;
  }
  async all<T>() {
    return { results: this.statement.all(...(this.args as never[])) as T[] };
  }
  async run() {
    const result = this.statement.run(...(this.args as never[]));
    return { success: true, meta: { changes: Number(result.changes) } };
  }
}

class SqliteD1 {
  readonly db = new DatabaseSync(':memory:');
  constructor() {
    this.db.exec(readFileSync(new URL('../migrations/0001_reading_progress.sql', import.meta.url), 'utf8'));
    this.db.exec(readFileSync(new URL('../migrations/0002_annotations.sql', import.meta.url), 'utf8'));
    this.db.exec(readFileSync(new URL('../migrations/0003_clips.sql', import.meta.url), 'utf8'));
    this.db.exec(readFileSync(new URL('../migrations/0004_translations.sql', import.meta.url), 'utf8'));
    this.db.exec(readFileSync(new URL('../migrations/0005_translation_jobs.sql', import.meta.url), 'utf8'));
  }
  prepare(sql: string) {
    return new SqliteStatement(this.db.prepare(sql));
  }
}

const ORIGIN = { Origin: 'http://localhost' };

function seedD1(db: SqliteD1, docPath: string, suffix: string) {
  const now = 1_700_000_000_000;
  db.db
    .prepare(
      'INSERT INTO reading_progress (doc_path, kind, anchor, block_index, fraction, total, device, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(docPath, 'markdown', 'h1', 0, 0.5, 10, 'mac', now);
  db.db
    .prepare(
      'INSERT INTO annotations (id, doc_path, doc_kind, target_type, block_anchor, quote, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(`ann-${suffix}`, docPath, 'markdown', 'text', 'p-1', 'quote', now, now);
  db.db
    .prepare(
      'INSERT INTO qa_history (id, doc_path, target_type, block_anchor, quote, question, answer, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(`qa-${suffix}`, docPath, 'text', 'p-1', 'quote', 'q?', 'a.', now);
  db.db
    .prepare(
      'INSERT INTO translations (doc_path, content_hash, target_lang, prompt_version, translated, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .run(docPath, `h-${suffix}`, 'zh', 1, '译文', now, now);
  db.db
    .prepare(
      'INSERT INTO translation_jobs (id, doc_path, target_lang, prompt_version, status, total_count, done_count, failed_count, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(`job-${suffix}`, docPath, 'zh', 1, 'done', 1, 1, 0, now, now);
}

describe('DELETE /api/file and DELETE /api/folder', () => {
  it('enforces auth, same-origin CSRF, and path/prefix validation', async () => {
    const bucket = new FakeR2Bucket();
    bucket.put('BookA/ch1.md', '# Ch1');
    const db = new SqliteD1();
    const env = makeEnv(bucket, db as never);
    const cookie = await loginCookie(env);

    expect((await app.request('http://localhost/api/file?path=BookA/ch1.md', { method: 'DELETE', headers: ORIGIN }, env)).status).toBe(401);
    expect((await app.request('http://localhost/api/folder?prefix=BookA/', { method: 'DELETE', headers: ORIGIN }, env)).status).toBe(401);

    // Missing or foreign Origin -> 403
    expect((await requestWithCookie(env, cookie, '/api/file?path=BookA/ch1.md', { method: 'DELETE' })).status).toBe(403);
    expect(
      (
        await requestWithCookie(env, cookie, '/api/file?path=BookA/ch1.md', {
          method: 'DELETE',
          headers: { Origin: 'https://evil.example' },
        })
      ).status,
    ).toBe(403);
    expect((await requestWithCookie(env, cookie, '/api/folder?prefix=BookA/', { method: 'DELETE' })).status).toBe(403);

    // Invalid paths / empty root prefix -> 400
    expect((await requestWithCookie(env, cookie, '/api/file?path=../secret', { method: 'DELETE', headers: ORIGIN })).status).toBe(400);
    expect((await requestWithCookie(env, cookie, '/api/folder?prefix=', { method: 'DELETE', headers: ORIGIN })).status).toBe(400);
    expect((await requestWithCookie(env, cookie, '/api/folder?prefix=BookA', { method: 'DELETE', headers: ORIGIN })).status).toBe(400);
    expect((await requestWithCookie(env, cookie, '/api/folder?prefix=../', { method: 'DELETE', headers: ORIGIN })).status).toBe(400);
  });

  it('deletes a single file from R2 and cascades D1 cleanup without touching siblings', async () => {
    const bucket = new FakeR2Bucket();
    bucket.put('BookA/ch1.md', '# Ch1');
    bucket.put('BookA/ch2.md', '# Ch2');
    const db = new SqliteD1();
    seedD1(db, 'BookA/ch1.md', '1');
    seedD1(db, 'BookA/ch2.md', '2');
    const env = makeEnv(bucket, db as never);
    const cookie = await loginCookie(env);

    const res = await requestWithCookie(env, cookie, '/api/file?path=BookA/ch1.md', {
      method: 'DELETE',
      headers: ORIGIN,
    });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ ok: true, path: 'BookA/ch1.md' });

    expect(await bucket.head('BookA/ch1.md')).toBeNull();
    expect(await bucket.head('BookA/ch2.md')).not.toBeNull();

    for (const table of ['reading_progress', 'annotations', 'qa_history', 'translations', 'translation_jobs']) {
      const remaining = db.db.prepare(`SELECT doc_path FROM ${table}`).all() as Array<{ doc_path: string }>;
      expect(remaining.map((r) => r.doc_path), table).toEqual(['BookA/ch2.md']);
    }
  });

  it('deletes an entire folder across paginated R2 listings and escapes LIKE wildcards', async () => {
    const bucket = new FakeR2Bucket();
    bucket.pageSize = 3;
    const prefix = 'Book_100%/';
    for (let i = 1; i <= 7; i += 1) {
      bucket.put(`${prefix}ch${i}.md`, `# Chapter ${i}`);
    }
    bucket.put(`${prefix}nested/sub.md`, '# Sub');
    // Sibling folder that would match unescaped LIKE wildcards (`_` and `%`)
    bucket.put('BookX1000/keep.md', '# Keep');
    bucket.put('Other/keep.md', '# Keep');

    const db = new SqliteD1();
    seedD1(db, `${prefix}ch1.md`, 'a1');
    seedD1(db, `${prefix}nested/sub.md`, 'a2');
    seedD1(db, 'BookX1000/keep.md', 'b1');
    seedD1(db, 'Other/keep.md', 'c1');

    const env = makeEnv(bucket, db as never);
    const cookie = await loginCookie(env);

    const res = await requestWithCookie(env, cookie, `/api/folder?prefix=${encodeURIComponent(prefix)}`, {
      method: 'DELETE',
      headers: ORIGIN,
    });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ ok: true, prefix, deletedCount: 8 });

    expect(await bucket.head(`${prefix}ch1.md`)).toBeNull();
    expect(await bucket.head(`${prefix}ch7.md`)).toBeNull();
    expect(await bucket.head(`${prefix}nested/sub.md`)).toBeNull();
    expect(await bucket.head('BookX1000/keep.md')).not.toBeNull();
    expect(await bucket.head('Other/keep.md')).not.toBeNull();

    for (const table of ['reading_progress', 'annotations', 'qa_history', 'translations', 'translation_jobs']) {
      const remaining = (db.db.prepare(`SELECT doc_path FROM ${table} ORDER BY doc_path`).all() as Array<{ doc_path: string }>).map(
        (r) => r.doc_path,
      );
      expect(remaining, table).toEqual(['BookX1000/keep.md', 'Other/keep.md']);
    }
  });
});
