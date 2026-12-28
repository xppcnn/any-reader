// @vitest-environment node
import { readFileSync } from 'node:fs';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { processClip, type ClipJob } from '../src/worker/clips';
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
    this.db.exec(readFileSync(new URL('../migrations/0006_clip_tags.sql', import.meta.url), 'utf8'));
  }
  prepare(sql: string) {
    return new SqliteStatement(this.db.prepare(sql));
  }
  async batch(statements: SqliteStatement[]) {
    const results = [];
    for (const stmt of statements) results.push(await stmt.run());
    return results;
  }
}

const ORIGIN = { Origin: 'http://localhost' };
const articleHtml =
  '<!doctype html><html><head><title>Agent Memory Architecture</title></head><body><article><h1>Agent Memory Architecture</h1><p>' +
  'Modern AI agent architectures combine episodic memory with structured retrieval for long-horizon tasks. '.repeat(4) +
  '</p></article></body></html>';

function setup(options: { ai?: boolean; allowed?: string } = {}) {
  const bucket = new FakeR2Bucket();
  const db = new SqliteD1();
  const sent: ClipJob[] = [];
  const env = makeEnv(bucket, db as never);
  env.CLIP_ALLOWED_HOSTS = options.allowed ?? 'blog.example';
  env.CLIPS_QUEUE = { send: async (job: ClipJob) => { sent.push(job); } } as unknown as Queue<ClipJob>;
  if (options.ai) {
    env.AI_BASE_URL = 'https://ai.example/v1/chat/completions';
    env.AI_MODEL = 'deepseek-v4.1-flash';
    env.AI_API_KEY = 'test-key';
  }
  return { env, bucket, db, sent };
}

async function createClipReq(env: Env, cookie: string, url: string, tags?: string[]) {
  const res = await requestWithCookie(env, cookie, '/api/clips', {
    method: 'POST',
    headers: { ...ORIGIN, 'Content-Type': 'application/json' },
    body: JSON.stringify(tags ? { url, tags } : { url }),
  });
  return res;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Clip tags CRUD, server filtering, and tag management', () => {
  it('supports initial tags on POST /api/clips, PUT /api/clips/:id/tags, and PATCH/DELETE /api/clip-tags (including CI/CD slashes)', async () => {
    const { env, db } = setup();
    const cookie = await loginCookie(env);

    const res1 = await createClipReq(env, cookie, 'https://blog.example/a', ['AI', 'CI/CD']);
    expect(res1.status).toBe(201);
    const clip1 = ((await res1.json()) as { clip: { id: string; tags: string[] } }).clip;
    expect(clip1.tags).toEqual(['AI', 'CI/CD']);

    const res2 = await createClipReq(env, cookie, 'https://blog.example/b', ['ai', '架构']);
    expect(res2.status).toBe(201);
    const clip2 = ((await res2.json()) as { clip: { id: string; tags: string[] } }).clip;
    // Case-insensitive reuse of existing tag 'AI'
    expect(clip2.tags).toEqual(['AI', '架构']);

    // Origin guard on PUT /api/clips/:id/tags
    expect(
      (
        await requestWithCookie(env, cookie, `/api/clips/${clip1.id}/tags`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ tags: ['后端'] }),
        })
      ).status,
    ).toBe(403);

    // Update tags via PUT
    const putRes = await requestWithCookie(env, cookie, `/api/clips/${clip1.id}/tags`, {
      method: 'PUT',
      headers: { ...ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ tags: ['AI', 'CI/CD', '工程'] }),
    });
    expect(putRes.status).toBe(200);
    expect(((await putRes.json()) as { clip: { tags: string[] } }).clip.tags).toEqual(['AI', 'CI/CD', '工程']);

    // Merge/rename CI/CD -> 工程 (merges cleanly without duplicate PK error)
    const patchRes = await requestWithCookie(env, cookie, '/api/clip-tags', {
      method: 'PATCH',
      headers: { ...ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: 'CI/CD', to: '工程' }),
    });
    expect(patchRes.status).toBe(200);

    // Rename 工程 -> DevOps
    const renameRes = await requestWithCookie(env, cookie, '/api/clip-tags', {
      method: 'PATCH',
      headers: { ...ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: '工程', to: 'DevOps' }),
    });
    expect(renameRes.status).toBe(200);

    const listAfterRename = (await (await requestWithCookie(env, cookie, '/api/clips')).json()) as {
      clips: Array<{ id: string; tags: string[] }>;
      tags: Array<{ name: string; count: number }>;
    };
    expect(listAfterRename.clips.find((c) => c.id === clip1.id)?.tags).toEqual(['AI', 'DevOps']);
    expect(listAfterRename.tags).toEqual([
      { name: 'AI', count: 2 },
      { name: 'DevOps', count: 1 },
      { name: '架构', count: 1 },
    ]);

    // Delete tag via DELETE /api/clip-tags?tag=...
    const delTagRes = await requestWithCookie(env, cookie, `/api/clip-tags?tag=${encodeURIComponent('DevOps')}`, {
      method: 'DELETE',
      headers: ORIGIN,
    });
    expect(delTagRes.status).toBe(200);

    const listAfterDel = (await (await requestWithCookie(env, cookie, '/api/clips')).json()) as {
      clips: Array<{ id: string; tags: string[] }>;
    };
    expect(listAfterDel.clips.find((c) => c.id === clip1.id)?.tags).toEqual(['AI']);

    // Deleting clip cleans up clip_tags
    await requestWithCookie(env, cookie, `/api/clips/${clip1.id}`, { method: 'DELETE', headers: ORIGIN });
    const rows = db.db.prepare('SELECT clip_id FROM clip_tags WHERE clip_id = ?').all(clip1.id);
    expect(rows).toHaveLength(0);
  });

  it('canonicalizes case-variant merges (ML -> ai when AI exists) and preserves filters on legacy DBs without clip_tags', async () => {
    const { env, db } = setup();
    const cookie = await loginCookie(env);

    const id = ((await (await createClipReq(env, cookie, 'https://blog.example/merge-case', ['AI', 'ML'])).json()) as { clip: { id: string } }).clip.id;
    const mergeRes = await requestWithCookie(env, cookie, '/api/clip-tags', {
      method: 'PATCH',
      headers: { ...ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: 'ML', to: 'ai' }),
    });
    expect(mergeRes.status).toBe(200);
    await expect(mergeRes.json()).resolves.toEqual({ ok: true, from: 'ML', to: 'AI' });

    const remaining = db.db.prepare('SELECT tag FROM clip_tags WHERE clip_id = ?').all(id) as Array<{ tag: string }>;
    expect(remaining.map((r) => r.tag)).toEqual(['AI']);

    // Case-insensitive delete removes AI even when queried as 'ai'
    const delRes = await requestWithCookie(env, cookie, '/api/clip-tags?tag=ai', { method: 'DELETE', headers: ORIGIN });
    expect(delRes.status).toBe(200);
    expect(db.db.prepare('SELECT tag FROM clip_tags WHERE clip_id = ?').all(id)).toHaveLength(0);

    // Legacy DB without clip_tags: ?tag=AI returns [] and ?q=...&hasFile=1 still filters properly
    db.db.exec('DROP TABLE clip_tags');
    const legacyTag = (await (await requestWithCookie(env, cookie, '/api/clips?tag=AI')).json()) as { clips: unknown[] };
    expect(legacyTag.clips).toEqual([]);
    const legacyHasFile = (await (await requestWithCookie(env, cookie, '/api/clips?hasFile=1&q=merge')).json()) as { clips: unknown[] };
    expect(legacyHasFile.clips).toEqual([]);
  });

  it('filters GET /api/clips on server by multi-tag AND, untagged, q, source, read progress, and counts untaggedReady separately', async () => {
    const { env, db } = setup();
    const cookie = await loginCookie(env);

    const c1 = ((await (await createClipReq(env, cookie, 'https://blog.example/agent', ['AI', '架构'])).json()) as { clip: { id: string } }).clip.id;
    const c2 = ((await (await createClipReq(env, cookie, 'https://mp.weixin.qq.com/s/demo', ['AI'])).json()) as { clip: { id: string } }).clip.id;
    const c3 = ((await (await createClipReq(env, cookie, 'https://x.com/user/status/99')).json()) as { clip: { id: string } }).clip.id;
    const c4 = ((await (await createClipReq(env, cookie, 'https://blog.example/failed-untagged')).json()) as { clip: { id: string } }).clip.id;

    // Save markdown for c1, c2, c3; leave c4 with empty file_path and failed status
    for (const [id, title] of [
      [c1, 'Agent 架构深度解析'],
      [c2, '公众号大模型笔记'],
      [c3, '未分类推文'],
    ] as const) {
      await requestWithCookie(env, cookie, `/api/clips/${id}/content`, {
        method: 'PUT',
        headers: { ...ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, markdown: `# ${title}\n\n正文` }),
      });
    }
    db.db.prepare("UPDATE clips SET status = 'failed', error = 'timeout' WHERE id = ?").run(c4);

    // Seed reading progress: c1 = 0.5 (reading), c2 = 1.0 (done), c3 = none (unread)
    const fp1 = (db.db.prepare('SELECT file_path FROM clips WHERE id = ?').get(c1) as { file_path: string }).file_path;
    const fp2 = (db.db.prepare('SELECT file_path FROM clips WHERE id = ?').get(c2) as { file_path: string }).file_path;
    const now = Date.now();
    db.db
      .prepare("INSERT INTO reading_progress (doc_path, kind, anchor, block_index, fraction, total, device, updated_at) VALUES (?, 'markdown', 'b1', 0, 0.5, 10, 'mac', ?)")
      .run(fp1, now);
    db.db
      .prepare("INSERT INTO reading_progress (doc_path, kind, anchor, block_index, fraction, total, device, updated_at) VALUES (?, 'markdown', 'b9', 9, 1.0, 10, 'mac', ?)")
      .run(fp2, now);

    // Multi-tag AND intersection
    const andRes = (await (await requestWithCookie(env, cookie, '/api/clips?tag=AI&tag=%E6%9E%B6%E6%9E%84')).json()) as {
      clips: Array<{ id: string }>;
      counts: { active: number; archived: number; untagged: number; untaggedReady: number };
    };
    expect(andRes.clips.map((c) => c.id)).toEqual([c1]);
    expect(andRes.counts).toEqual({ active: 4, archived: 0, untagged: 2, untaggedReady: 1 });

    // untagged=1 & hasFile=1 (for batch AI auto-tag)
    const untaggedReady = (await (await requestWithCookie(env, cookie, '/api/clips?untagged=1&hasFile=1')).json()) as {
      clips: Array<{ id: string }>;
    };
    expect(untaggedReady.clips.map((c) => c.id)).toEqual([c3]);

    // read=unread excludes c4 (empty file_path) and returns only c3!
    const unreadRes = (await (await requestWithCookie(env, cookie, '/api/clips?read=unread')).json()) as {
      clips: Array<{ id: string }>;
    };
    expect(unreadRes.clips.map((c) => c.id)).toEqual([c3]);

    const readingRes = (await (await requestWithCookie(env, cookie, '/api/clips?read=reading')).json()) as {
      clips: Array<{ id: string }>;
    };
    expect(readingRes.clips.map((c) => c.id)).toEqual([c1]);

    const doneRes = (await (await requestWithCookie(env, cookie, '/api/clips?read=done')).json()) as {
      clips: Array<{ id: string }>;
    };
    expect(doneRes.clips.map((c) => c.id)).toEqual([c2]);

    // Server search q matches tag name as well as title
    const qTagRes = (await (await requestWithCookie(env, cookie, `/api/clips?q=${encodeURIComponent('架构')}`)).json()) as {
      clips: Array<{ id: string }>;
    };
    expect(qTagRes.clips.map((c) => c.id)).toEqual([c1]);

    // Source filter
    const xRes = (await (await requestWithCookie(env, cookie, '/api/clips?source=x')).json()) as {
      clips: Array<{ id: string }>;
    };
    expect(xRes.clips.map((c) => c.id)).toEqual([c3]);
  });
});

describe('AI auto-tagging for clips', () => {
  it('auto-tags newly extracted clips via AI, reuses existing tags, filters banned generic words, and preserves manual tags', async () => {
    const { env } = setup({ ai: true });
    const cookie = await loginCookie(env);

    // Seed an existing tag 'AI' in library so AI reuses exact casing
    await createClipReq(env, cookie, 'https://blog.example/seed', ['AI', '前端']);

    const cAuto = ((await (await createClipReq(env, cookie, 'https://blog.example/auto-article')).json()) as { clip: { id: string } }).clip.id;
    const cManual = ((await (await createClipReq(env, cookie, 'https://blog.example/manual-article', ['自选标签'])).json()) as { clip: { id: string } }).clip.id;

    let aiCalls = 0;
    vi.stubGlobal('fetch', async (input: string | URL) => {
      const url = String(input);
      if (url.startsWith('https://ai.example/')) {
        aiCalls += 1;
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: '```json\n{"tags": ["ai", "Agent", "文章", "架构"]}\n```',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(articleHtml, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    });

    await processClip(env, { clipId: cAuto, version: 1 });
    await processClip(env, { clipId: cManual, version: 1 });

    // Only cAuto triggered automatic AI tagging; cManual already had manual tag so AI was skipped
    expect(aiCalls).toBe(1);

    const listRes = (await (await requestWithCookie(env, cookie, '/api/clips')).json()) as {
      clips: Array<{ id: string; status: string; tags: string[] }>;
    };
    // '文章' filtered out as generic stopword; 'ai' normalized to existing 'AI'
    expect(listRes.clips.find((c) => c.id === cAuto)?.tags).toEqual(['AI', 'Agent', '架构']);
    expect(listRes.clips.find((c) => c.id === cManual)?.tags).toEqual(['自选标签']);

    // Explicit POST /api/clips/:id/auto-tag on cManual preserves '自选标签' and appends AI tags
    const autoTagRes = await requestWithCookie(env, cookie, `/api/clips/${cManual}/auto-tag`, {
      method: 'POST',
      headers: ORIGIN,
    });
    expect(autoTagRes.status).toBe(200);
    const autoBody = (await autoTagRes.json()) as { clip: { tags: string[] }; addedTags: string[] };
    expect(autoBody.clip.tags).toEqual(['自选标签', 'AI', 'Agent', '架构']);
  });

  it('keeps clip ready even if AI auto-tagging fails or times out', async () => {
    const { env } = setup({ ai: true });
    const cookie = await loginCookie(env);
    const id = ((await (await createClipReq(env, cookie, 'https://blog.example/ai-down')).json()) as { clip: { id: string } }).clip.id;

    vi.stubGlobal('fetch', async (input: string | URL) => {
      if (String(input).startsWith('https://ai.example/')) {
        return new Response('rate limited', { status: 429 });
      }
      return new Response(articleHtml, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    });

    await processClip(env, { clipId: id, version: 1 });

    const listRes = (await (await requestWithCookie(env, cookie, '/api/clips')).json()) as {
      clips: Array<{ id: string; status: string; filePath: string; tags: string[] }>;
    };
    const clip = listRes.clips.find((c) => c.id === id)!;
    expect(clip.status).toBe('ready');
    expect(clip.filePath).toContain('剪藏/');
    expect(clip.tags).toEqual([]);
  });

  it('filters #-prefixed banned AI tags and preserves existing AI tags when re-tagging yields empty output', async () => {
    const { env, db } = setup({ ai: true });
    const cookie = await loginCookie(env);
    const id = ((await (await createClipReq(env, cookie, 'https://blog.example/hash-banned')).json()) as { clip: { id: string } }).clip.id;

    let mode: 'hash-banned' | 'empty' = 'hash-banned';
    vi.stubGlobal('fetch', async (input: string | URL) => {
      if (String(input).startsWith('https://ai.example/')) {
        const content = mode === 'hash-banned' ? '{"tags": ["#文章", "#博客", "AI"]}' : '{"tags": ["#文章"]}';
        return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(articleHtml, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    });

    await processClip(env, { clipId: id, version: 1 });
    let rows = db.db.prepare('SELECT tag FROM clip_tags WHERE clip_id = ?').all(id) as Array<{ tag: string }>;
    expect(rows.map((r) => r.tag)).toEqual(['AI']);

    // Re-running auto-tag with empty valid result must NOT wipe existing AI tag 'AI'
    mode = 'empty';
    const retag = await requestWithCookie(env, cookie, `/api/clips/${id}/auto-tag`, {
      method: 'POST',
      headers: ORIGIN,
    });
    expect(retag.status).toBe(200);
    rows = db.db.prepare('SELECT tag FROM clip_tags WHERE clip_id = ?').all(id) as Array<{ tag: string }>;
    expect(rows.map((r) => r.tag)).toEqual(['AI']);
  });
});
