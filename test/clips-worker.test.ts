// @vitest-environment node
import { readFileSync } from 'node:fs';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { processClip, sweepClips, type ClipJob } from '../src/worker/clips';
import { makeEnv, loginCookie, requestWithCookie } from './helpers/test-env';
import { FakeR2Bucket } from './helpers/fake-r2';

class SqliteStatement {
  private args: unknown[] = [];
  constructor(private readonly db: SqliteD1, private readonly statement: StatementSync, private readonly sql: string) {}
  bind(...args: unknown[]) { this.args = args; return this; }
  get(...args: unknown[]) { return this.statement.get(...(args as never[])); }
  async first<T>() { return (this.statement.get(...(this.args as never[])) ?? null) as T | null; }
  async all<T>() { return { results: this.statement.all(...(this.args as never[])) as T[] }; }
  async run() {
    if (this.db.failNextTitleUpdate && this.sql.includes('SET title = ?')) { this.db.failNextTitleUpdate = false; throw new Error('模拟 D1 回写失败'); }
    const result = this.statement.run(...(this.args as never[]));
    return { success: true, meta: { changes: Number(result.changes) } };
  }
}
class SqliteD1 {
  private readonly db = new DatabaseSync(':memory:');
  failNextTitleUpdate = false;
  constructor() {
    this.db.exec(readFileSync(new URL('../migrations/0001_reading_progress.sql', import.meta.url), 'utf8'));
    this.db.exec(readFileSync(new URL('../migrations/0002_annotations.sql', import.meta.url), 'utf8'));
    this.db.exec(readFileSync(new URL('../migrations/0003_clips.sql', import.meta.url), 'utf8'));
    this.db.exec(readFileSync(new URL('../migrations/0004_translations.sql', import.meta.url), 'utf8'));
    this.db.exec(readFileSync(new URL('../migrations/0005_translation_jobs.sql', import.meta.url), 'utf8'));
  }
  prepare(sql: string): SqliteStatement { return new SqliteStatement(this, this.db.prepare(sql), sql); }
}
const ORIGIN = { Origin: 'http://localhost' };
const articleHtml = '<!doctype html><html><head><title>测试文章</title></head><body><article><h1>测试文章</h1><p>' +
  '这是用于验证收藏、后台解析和故障恢复的可读正文。'.repeat(6) + '</p><p>第二段内容。</p><img src="https://cdn.example/a.png"></article></body></html>';
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);

function setup(options: { allowed?: string; queueFails?: boolean } = {}) {
  const bucket = new FakeR2Bucket();
  const db = new SqliteD1();
  const sent: ClipJob[] = [];
  let queueFails = options.queueFails ?? false;
  const queue = { send: async (job: ClipJob) => { if (queueFails) { queueFails = false; throw new Error('队列不可用'); } sent.push(job); } } as unknown as Queue<ClipJob>;
  const env = makeEnv(bucket, db as never);
  env.CLIP_ALLOWED_HOSTS = options.allowed ?? '';
  env.CLIPS_QUEUE = queue;
  return { env, bucket, db, sent };
}
async function postClip(env: Env, cookie: string, url: string, origin: string | null = 'http://localhost') {
  const headers = new Headers({ 'Content-Type': 'application/json' });
  if (origin) headers.set('Origin', origin);
  return requestWithCookie(env, cookie, '/api/clips', { method: 'POST', headers, body: JSON.stringify({ url }) });
}
async function create(env: Env, cookie: string, url = 'https://blog.example/a?utm_source=test') {
  const res = await postClip(env, cookie, url);
  expect(res.status).toBe(201);
  return ((await res.json()) as { clip: { id: string } }).clip.id;
}
afterEach(() => { vi.unstubAllGlobals(); });

describe('clips API persistence', () => {
  it('requires owner authentication and same-origin writes', async () => {
    const { env, sent } = setup();
    expect((await requestWithCookie(env, '', '/api/clips')).status).toBe(401);
    const cookie = await loginCookie(env);
    expect((await postClip(env, cookie, 'https://blog.example/a', null)).status).toBe(403);
    expect((await postClip(env, cookie, 'https://blog.example/a', 'https://evil.example')).status).toBe(403);
    expect((await postClip(env, cookie, 'javascript:alert(1)')).status).toBe(400);
    expect(sent).toHaveLength(0);
  });

  it('keeps one row for canonical duplicates and ignores tracking changes', async () => {
    const { env, db, sent } = setup();
    const cookie = await loginCookie(env);
    const first = await postClip(env, cookie, 'https://blog.example/a?utm_medium=mail');
    expect(first.status).toBe(201);
    const second = await postClip(env, cookie, 'https://blog.example/a');
    expect(second.status).toBe(200);
    await expect(second.json()).resolves.toMatchObject({ created: false });
    expect(sent).toHaveLength(1);
    const rows = await db.prepare('SELECT id FROM clips').all() as { results: unknown[] };
    expect(rows.results).toHaveLength(1);
  });

  it('persists the link when queue delivery fails, then sweep redelivers it', async () => {
    const { env, db, sent } = setup({ queueFails: true });
    const cookie = await loginCookie(env);
    const id = await create(env, cookie);
    expect(sent).toHaveLength(0);
    expect((await requestWithCookie(env, cookie, '/api/clips')).status).toBe(200);
    db.prepare('UPDATE clips SET updated_at = 0').run();
    await sweepClips(env);
    expect(sent).toEqual([{ clipId: id, version: 1, attempt: 0 }]);
  });

  it('saves manual Markdown through authenticated upload and keeps it out of queue jobs', async () => {
    const { env, sent } = setup();
    const cookie = await loginCookie(env);
    const id = await create(env, cookie);
    const res = await requestWithCookie(env, cookie, `/api/clips/${id}/content`, {
      method: 'PUT', headers: { ...ORIGIN, 'Content-Type': 'application/json' }, body: JSON.stringify({ markdown: '# 手动正文\n' }),
    });
    expect(res.status).toBe(200);
    const body = await res.json() as { clip: { filePath: string; status: string } };
    expect(body.clip.status).toBe('partial');
    const file = await requestWithCookie(env, cookie, `/api/file?path=${encodeURIComponent(body.clip.filePath)}`);
    await expect(file.text()).resolves.toContain('# 手动正文');
    expect(sent).toHaveLength(1); // only the original creation job
  });
});

describe('clip worker faults', () => {
  it('fails fast on permanent errors (disallowed host) on attempt 1 without fetching or retrying', async () => {
    const { env, db } = setup({ allowed: '' });
    const cookie = await loginCookie(env);
    const id = await create(env, cookie);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await processClip(env, { clipId: id, version: 1 });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(db.prepare('SELECT status, attempts, file_path, error FROM clips WHERE id = ?').get(id)).toMatchObject({
      status: 'failed',
      attempts: 1,
      file_path: '',
      error: expect.stringContaining('允许列表'),
    });
  });

  it('does not steal an active lease, but reclaims an expired processing job on transient errors', async () => {
    const { env, db } = setup({ allowed: 'article.example' });
    const cookie = await loginCookie(env);
    const id = await create(env, cookie, 'https://article.example/transient');
    vi.stubGlobal('fetch', vi.fn(async () => new Response('down', { status: 503 })));
    db.prepare("UPDATE clips SET status = 'processing', lease_until = ? WHERE id = ?").bind(Date.now() + 60_000, id).run();
    await processClip(env, { clipId: id, version: 1 });
    expect(db.prepare('SELECT attempts, status FROM clips WHERE id = ?').get(id)).toMatchObject({ attempts: 0, status: 'processing' });
    db.prepare("UPDATE clips SET lease_until = 1 WHERE id = ?").bind(id).run();
    await expect(processClip(env, { clipId: id, version: 1 })).rejects.toThrow('503');
    expect(db.prepare('SELECT attempts, status FROM clips WHERE id = ?').get(id)).toMatchObject({ attempts: 1, status: 'queued' });
  });

  it('recovers when R2 was written but D1 metadata update failed', async () => {
    const { env, db } = setup({ allowed: 'article.example' });
    const cookie = await loginCookie(env);
    const id = await create(env, cookie, 'https://article.example/post');
    vi.stubGlobal('fetch', async () => new Response(articleHtml.replace(/<img[^>]+>/, ''), { headers: { 'content-type': 'text/html' } }));
    db.failNextTitleUpdate = true;
    await expect(processClip(env, { clipId: id, version: 1 })).rejects.toThrow('模拟 D1 回写失败');
    expect(db.prepare('SELECT status, file_path, attempts FROM clips WHERE id = ?').get(id)).toMatchObject({ status: 'queued', file_path: '', attempts: 1 });
    await processClip(env, { clipId: id, version: 1 });
    expect(db.prepare('SELECT status, file_path FROM clips WHERE id = ?').get(id)).toMatchObject({ status: 'ready' });
  });

  it('keeps external images linked by default (0 image downloads), archives on demand via POST /api/clips/:id/archive-images, and migrates image annotation asset_key', async () => {
    const { env, db, bucket, sent } = setup({ allowed: 'article.example,cdn.example' });
    const cookie = await loginCookie(env);
    const id = await create(env, cookie, 'https://article.example/post');
    let articleFetches = 0;
    let imageFetches = 0;
    vi.stubGlobal('fetch', async (input: string | URL | Request) => {
      const url = String(input);
      if (url.startsWith('https://article.example/')) {
        articleFetches += 1;
        return new Response(articleHtml, { headers: { 'content-type': 'text/html' } });
      }
      imageFetches += 1;
      // Verify octet-stream with valid PNG magic bytes is accepted!
      return new Response(png, { headers: { 'content-type': 'application/octet-stream' } });
    });

    // 1. Default extraction: ready immediately, image stays 'linked', 0 image fetches!
    await processClip(env, { clipId: id, version: 1 });
    let row = db.prepare('SELECT status, file_path, images FROM clips WHERE id = ?').get(id) as { status: string; file_path: string; images: string };
    expect(row.status).toBe('ready');
    expect(articleFetches).toBe(1);
    expect(imageFetches).toBe(0);
    expect(JSON.parse(row.images)[0]).toMatchObject({ source: 'https://cdn.example/a.png', status: 'linked' });

    const beforeText = await (await bucket.get(row.file_path))!.text();
    const bodyBefore = beforeText.split(/\n\[clip-img-/)[0];
    expect(beforeText).toContain('[clip-img-1]: <https://cdn.example/a.png>');

    // Create a pre-archive image annotation & QA entry referencing the external URL
    db.prepare(
      'INSERT INTO annotations (id, doc_path, doc_kind, target_type, asset_key, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).bind('ann-img-1', row.file_path, 'markdown', 'image', 'https://cdn.example/a.png', 1, 1).run();
    db.prepare(
      'INSERT INTO qa_history (id, doc_path, target_type, asset_key, question, answer, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).bind('qa-img-1', row.file_path, 'image', 'https://cdn.example/a.png', 'q', 'a', 1).run();

    // 2. archive-images enforces auth + strict same-origin
    expect((await requestWithCookie(env, '', `/api/clips/${id}/archive-images`, { method: 'POST', headers: ORIGIN })).status).toBe(401);
    expect((await requestWithCookie(env, cookie, `/api/clips/${id}/archive-images`, { method: 'POST' })).status).toBe(403);

    // 3. Trigger manual R2 image archive
    const arch = await requestWithCookie(env, cookie, `/api/clips/${id}/archive-images`, { method: 'POST', headers: ORIGIN });
    expect(arch.status).toBe(200);
    expect(sent.at(-1)).toMatchObject({ clipId: id, version: 2 });
    await processClip(env, sent.at(-1)!);

    row = db.prepare('SELECT status, file_path, images FROM clips WHERE id = ?').get(id) as typeof row;
    const savedImg = JSON.parse(row.images)[0] as { status: string; key: string };
    expect(row.status).toBe('ready');
    expect(savedImg).toMatchObject({ status: 'saved', key: expect.stringContaining('.assets/') });
    expect(articleFetches).toBe(1);
    expect(imageFetches).toBe(1);

    const afterText = await (await bucket.get(row.file_path))!.text();
    expect(afterText.split(/\n\[clip-img-/)[0]).toBe(bodyBefore);
    expect(afterText).toContain(']: <.assets/');

    // Pre-archive image annotation & QA asset_key migrated to new R2 key
    expect(db.prepare('SELECT asset_key FROM annotations WHERE id = ?').get('ann-img-1')).toEqual({ asset_key: savedImg.key });
    expect(db.prepare('SELECT asset_key FROM qa_history WHERE id = ?').get('qa-img-1')).toEqual({ asset_key: savedImg.key });
  });

  it('guards archive-images against concurrent double-click and prevents stale version overwrite', async () => {
    const { env, db, sent } = setup({ allowed: 'article.example,cdn.example' });
    const cookie = await loginCookie(env);
    const id = await create(env, cookie, 'https://article.example/post');
    vi.stubGlobal('fetch', async (input: string | URL | Request) =>
      String(input).startsWith('https://article.example/')
        ? new Response(articleHtml, { headers: { 'content-type': 'text/html' } })
        : new Response(png, { headers: { 'content-type': 'image/png' } }),
    );
    await processClip(env, { clipId: id, version: 1 });

    // First archive-images queues version 2
    const first = await requestWithCookie(env, cookie, `/api/clips/${id}/archive-images`, { method: 'POST', headers: ORIGIN });
    expect(first.status).toBe(200);
    const countAfterFirst = sent.length;

    // Second concurrent archive-images while already queued/processing is idempotent (no version bump, no extra job)
    const second = await requestWithCookie(env, cookie, `/api/clips/${id}/archive-images`, { method: 'POST', headers: ORIGIN });
    expect(second.status).toBe(200);
    expect(sent.length).toBe(countAfterFirst);
    expect(db.prepare('SELECT version FROM clips WHERE id = ?').get(id)).toEqual({ version: 2 });
  });

  it('deletes a clip with strict auth/origin checks, removing its R2 markdown/assets and linked D1 rows without touching other docs', async () => {
    const { env, bucket, db } = setup({ allowed: 'article.example,cdn.example' });
    const cookie = await loginCookie(env);
    const id = await create(env, cookie, 'https://article.example/delete-me');
    vi.stubGlobal('fetch', async (input: string | URL | Request) =>
      String(input).startsWith('https://article.example/')
        ? new Response(articleHtml, { headers: { 'content-type': 'text/html' } })
        : new Response(png, { headers: { 'content-type': 'image/png' } }),
    );
    await processClip(env, { clipId: id, version: 1 });
    await requestWithCookie(env, cookie, `/api/clips/${id}/archive-images`, { method: 'POST', headers: ORIGIN });
    await processClip(env, { clipId: id, version: 2 });

    const row = db.prepare('SELECT file_path, images FROM clips WHERE id = ?').get(id) as { file_path: string; images: string };
    const savedKey = (JSON.parse(row.images)[0] as { key: string }).key;
    expect(await bucket.head(row.file_path)).not.toBeNull();
    expect(await bucket.head(savedKey)).not.toBeNull();

    // Seed an unrelated R2 doc and linked D1 rows for this clip
    bucket.put('notes/keep.md', '# Keep me');
    const now = Date.now();
    await db
      .prepare("INSERT INTO reading_progress (doc_path, kind, anchor, block_index, fraction, total, updated_at, device) VALUES (?, 'markdown', 'b1', 0, 0.5, 10, ?, 'mac')")
      .bind(row.file_path, now)
      .run();
    await db
      .prepare("INSERT INTO annotations (id, doc_path, doc_kind, target_type, block_anchor, quote, note, created_at, updated_at) VALUES ('ann-del', ?, 'markdown', 'text', 'b1', 'q', 'n', ?, ?)")
      .bind(row.file_path, now, now)
      .run();
    await db
      .prepare("INSERT INTO qa_history (id, doc_path, target_type, quote, question, answer, created_at) VALUES ('qa-del', ?, 'text', 'q', 'ask', 'ans', ?)")
      .bind(row.file_path, now)
      .run();
    await db
      .prepare("INSERT INTO translations (doc_path, content_hash, target_lang, prompt_version, translated, model, created_at, updated_at) VALUES (?, '0123456789abcdef', 'zh', 1, '译文', 'm', ?, ?)")
      .bind(row.file_path, now, now)
      .run();
    await db
      .prepare("INSERT INTO translation_jobs (id, doc_path, target_lang, prompt_version, status, version, total_count, done_count, created_at, updated_at) VALUES ('tr-job-del', ?, 'zh', 1, 'running', 1, 10, 2, ?, ?)")
      .bind(row.file_path, now, now)
      .run();

    // Guard checks: 401 unauth, 403 missing/cross origin, 400 bad id, 404 unknown id
    expect((await requestWithCookie(env, '', `/api/clips/${id}`, { method: 'DELETE', headers: ORIGIN })).status).toBe(401);
    expect((await requestWithCookie(env, cookie, `/api/clips/${id}`, { method: 'DELETE' })).status).toBe(403);
    expect((await requestWithCookie(env, cookie, `/api/clips/${id}`, { method: 'DELETE', headers: { Origin: 'https://evil.example' } })).status).toBe(403);
    expect((await requestWithCookie(env, cookie, '/api/clips/bad!id', { method: 'DELETE', headers: ORIGIN })).status).toBe(400);
    expect((await requestWithCookie(env, cookie, '/api/clips/unknown-12345678', { method: 'DELETE', headers: ORIGIN })).status).toBe(404);

    // Valid DELETE removes clip, R2 file + asset, and all linked D1 rows
    const delRes = await requestWithCookie(env, cookie, `/api/clips/${id}`, { method: 'DELETE', headers: ORIGIN });
    expect(delRes.status).toBe(200);
    expect(await delRes.json()).toEqual({ ok: true, id });

    expect(db.prepare('SELECT id FROM clips WHERE id = ?').get(id)).toBeUndefined();
    expect(db.prepare('SELECT doc_path FROM reading_progress WHERE doc_path = ?').get(row.file_path)).toBeUndefined();
    expect(db.prepare('SELECT id FROM annotations WHERE doc_path = ?').get(row.file_path)).toBeUndefined();
    expect(db.prepare('SELECT id FROM qa_history WHERE doc_path = ?').get(row.file_path)).toBeUndefined();
    expect(db.prepare('SELECT doc_path FROM translations WHERE doc_path = ?').get(row.file_path)).toBeUndefined();
    expect(db.prepare('SELECT id FROM translation_jobs WHERE doc_path = ?').get(row.file_path)).toBeUndefined();
    expect(await bucket.head(row.file_path)).toBeNull();
    expect(await bucket.head(savedKey)).toBeNull();
    expect(await bucket.head('notes/keep.md')).not.toBeNull();
  });

  it('enriches GET /api/clips with translation cache counts and active/recent job status', async () => {
    const { env, db } = setup({ allowed: 'article.example' });
    const cookie = await loginCookie(env);
    const id = await create(env, cookie, 'https://article.example/translated');
    vi.stubGlobal('fetch', async () => new Response(articleHtml, { headers: { 'content-type': 'text/html' } }));
    await processClip(env, { clipId: id, version: 1 });

    const row = db.prepare('SELECT file_path FROM clips WHERE id = ?').get(id) as { file_path: string };
    const now = Date.now();
    await db
      .prepare("INSERT INTO translations (doc_path, content_hash, target_lang, prompt_version, translated, model, created_at, updated_at) VALUES (?, 'aaaaaaaaaaaaaaaa', 'zh', 1, '第一段', 'm', ?, ?)")
      .bind(row.file_path, now, now)
      .run();
    await db
      .prepare("INSERT INTO translations (doc_path, content_hash, target_lang, prompt_version, translated, model, created_at, updated_at) VALUES (?, 'bbbbbbbbbbbbbbbb', 'zh', 1, '第二段', 'm', ?, ?)")
      .bind(row.file_path, now, now)
      .run();
    await db
      .prepare("INSERT INTO translation_jobs (id, doc_path, target_lang, prompt_version, status, version, total_count, done_count, failed_count, error, created_at, updated_at) VALUES ('tr-job-live', ?, 'zh', 1, 'running', 1, 8, 2, 0, '', ?, ?)")
      .bind(row.file_path, now, now)
      .run();

    const listRes = await requestWithCookie(env, cookie, '/api/clips');
    expect(listRes.status).toBe(200);
    const body = (await listRes.json()) as {
      clips: Array<{
        id: string;
        translation?: {
          cachedCount: number;
          jobId: string | null;
          jobStatus: string | null;
          doneCount: number;
          totalCount: number;
        };
      }>;
    };
    expect(body.clips[0]?.translation).toMatchObject({
      cachedCount: 2,
      jobId: 'tr-job-live',
      jobStatus: 'running',
      doneCount: 2,
      totalCount: 8,
    });
  });

  it('returns accurate active/archived counts, reading progress, and offset/limit pagination on GET /api/clips', async () => {
    const { env, db } = setup({ allowed: 'article.example' });
    const cookie = await loginCookie(env);
    const id1 = await create(env, cookie, 'https://article.example/one');
    const id2 = await create(env, cookie, 'https://article.example/two');
    const id3 = await create(env, cookie, 'https://article.example/three');
    vi.stubGlobal('fetch', async () => new Response(articleHtml, { headers: { 'content-type': 'text/html' } }));
    await processClip(env, { clipId: id1, version: 1 });

    // Archive id3
    await requestWithCookie(env, cookie, `/api/clips/${id3}/archive`, {
      method: 'PATCH',
      headers: { ...ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ archived: true }),
    });

    // Seed reading progress for id1
    const row1 = db.prepare('SELECT file_path FROM clips WHERE id = ?').get(id1) as { file_path: string };
    await db
      .prepare("INSERT INTO reading_progress (doc_path, kind, anchor, block_index, fraction, total, updated_at, device) VALUES (?, 'markdown', 'b2', 2, 0.65, 10, ?, 'mac')")
      .bind(row1.file_path, 1_700_000_000_000)
      .run();

    const page1 = await requestWithCookie(env, cookie, '/api/clips?limit=1&offset=0');
    expect(page1.status).toBe(200);
    const body1 = (await page1.json()) as {
      clips: Array<{ id: string; progress?: { fraction: number; updatedAt: number } | null }>;
      counts: { active: number; archived: number };
      hasMore: boolean;
    };
    expect(body1.counts).toEqual({ active: 2, archived: 1 });
    expect(body1.clips).toHaveLength(1);
    expect(body1.hasMore).toBe(true);

    const fullActive = await requestWithCookie(env, cookie, '/api/clips');
    const fullBody = (await fullActive.json()) as typeof body1;
    expect(fullBody.counts).toEqual({ active: 2, archived: 1 });
    expect(fullBody.hasMore).toBe(false);
    const found1 = fullBody.clips.find((c) => c.id === id1);
    const found2 = fullBody.clips.find((c) => c.id === id2);
    expect(found1?.progress).toEqual({ fraction: 0.65, updatedAt: 1_700_000_000_000 });
    expect(found2?.progress ?? null).toBeNull();
  });

  it('auto-restores an archived clip when the same URL is submitted again', async () => {
    const { env } = setup();
    const cookie = await loginCookie(env);
    const id = await create(env, cookie, 'https://blog.example/archived-item');
    await requestWithCookie(env, cookie, `/api/clips/${id}/archive`, {
      method: 'PATCH',
      headers: { ...ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ archived: true }),
    });

    const resubmit = await postClip(env, cookie, 'https://blog.example/archived-item');
    expect(resubmit.status).toBe(200);
    const data = (await resubmit.json()) as { clip: { id: string; archivedAt: number | null }; created: boolean };
    expect(data.created).toBe(false);
    expect(data.clip.id).toBe(id);
    expect(data.clip.archivedAt).toBeNull();
  });

  it('supports POST /api/clips/:id/refetch to re-extract full article content and accepts application/xhtml+xml', async () => {
    const { env, bucket, sent } = setup({ allowed: 'article.example' });
    const cookie = await loginCookie(env);
    const id = await create(env, cookie, 'https://article.example/xhtml-doc');

    const v1Html = '<!doctype html><html><head><title>旧版本</title></head><body><article><h1>旧版本</h1><p>' +
      '这是第一次抓取的内容段落，包含足够长度的可读文字用于通过正文提取校验。'.repeat(6) + '</p></article></body></html>';
    const v2Xhtml = '<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>更新后版本</title></head><body><article><h1>更新后版本</h1><p>' +
      '这是重新抓取后更新的正文内容，包含足够长度的可读文字用于通过正文提取校验。'.repeat(6) + '</p></article></body></html>';

    vi.stubGlobal('fetch', async () => new Response(v1Html, { headers: { 'content-type': 'text/html; charset=utf-8' } }));
    await processClip(env, { clipId: id, version: 1 });

    // Refetch requires same-origin
    expect((await requestWithCookie(env, cookie, `/api/clips/${id}/refetch`, { method: 'POST' })).status).toBe(403);

    const refetchRes = await requestWithCookie(env, cookie, `/api/clips/${id}/refetch`, {
      method: 'POST',
      headers: ORIGIN,
    });
    expect(refetchRes.status).toBe(200);
    const refetched = (await refetchRes.json()) as { clip: { status: string; filePath: string } };
    expect(refetched.clip.status).toBe('queued');
    expect(sent.at(-1)).toMatchObject({ clipId: id, version: 2, refetch: true });

    vi.stubGlobal('fetch', async () => new Response(v2Xhtml, { headers: { 'content-type': 'application/xhtml+xml; charset=utf-8' } }));
    await processClip(env, { clipId: id, version: 2, refetch: true });

    const listRes = await requestWithCookie(env, cookie, '/api/clips');
    const listBody = (await listRes.json()) as { clips: Array<{ id: string; title: string; filePath: string; status: string }> };
    const updated = listBody.clips.find((c) => c.id === id)!;
    expect(updated.title).toBe('更新后版本');
    expect(updated.status).toBe('ready');
    const text = await (await bucket.get(updated.filePath))!.text();
    expect(text).toContain('重新抓取后更新的正文内容');
  });

  it('sweeps paginated >100 clip assets on deleteClip', async () => {
    const { env, bucket } = setup();
    bucket.pageSize = 3;
    const cookie = await loginCookie(env);
    const id = await create(env, cookie, 'https://blog.example/many-assets');
    for (let i = 1; i <= 7; i += 1) {
      bucket.put(`剪藏/.assets/${id}/img-${i}.png`, png);
    }
    const delRes = await requestWithCookie(env, cookie, `/api/clips/${id}`, { method: 'DELETE', headers: ORIGIN });
    expect(delRes.status).toBe(200);
    for (let i = 1; i <= 7; i += 1) {
      expect(await bucket.head(`剪藏/.assets/${id}/img-${i}.png`)).toBeNull();
    }
  });
});
