// @vitest-environment node
import { readFileSync } from 'node:fs';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import OpenAI from 'openai';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BACKGROUND_JOB_ACTIVE_CODE,
  hashTranslationSource,
  MAX_TRANSLATION_JOB_ITEMS,
  TRANSLATION_PROMPT_VERSION,
  type CreateTranslationJobResponse,
  type TranslationJobGetResponse,
  type TranslationJobSummary,
} from '../src/shared/translation';
import workerEntry from '../src/worker/index';
import { mapUpstreamError } from '../src/worker/translations';
import {
  processTranslationJob,
  sweepTranslationJobs,
  TRANSLATIONS_QUEUE_NAME,
  type TranslationQueueMessage,
} from '../src/worker/translation-jobs';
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
  readonly raw = new DatabaseSync(':memory:');
  constructor() {
    this.raw.exec(readFileSync(new URL('../migrations/0004_translations.sql', import.meta.url), 'utf8'));
    this.raw.exec(readFileSync(new URL('../migrations/0005_translation_jobs.sql', import.meta.url), 'utf8'));
  }
  prepare(sql: string): SqliteStatement {
    return new SqliteStatement(this.raw.prepare(sql));
  }
  async batch(statements: SqliteStatement[]) {
    const results = [];
    this.raw.exec('BEGIN');
    try {
      for (const stmt of statements) {
        results.push(await stmt.run());
      }
      this.raw.exec('COMMIT');
    } catch (error) {
      this.raw.exec('ROLLBACK');
      throw error;
    }
    return results;
  }
}

interface SentQueueEntry {
  body: TranslationQueueMessage;
  options?: { delaySeconds?: number };
}

function makeFakeQueue(failSend = false) {
  const sent: SentQueueEntry[] = [];
  const queue = {
    send: vi.fn(async (body: TranslationQueueMessage, options?: { delaySeconds?: number }) => {
      if (failSend) throw new Error('queue send unavailable');
      sent.push({ body, options });
    }),
  };
  return { queue, sent };
}

const ORIGIN = { Origin: 'http://localhost' };
const AI_ENV = {
  AI_BASE_URL: 'https://opencode.ai/inference/openai/v1/chat/completions',
  AI_MODEL: 'deepseek-v4.1-flash',
  AI_API_KEY: 'sk-test',
};

function setup(opts: { withAi?: boolean; withQueue?: boolean; failQueueSend?: boolean } = {}) {
  const { withAi = true, withQueue = true, failQueueSend = false } = opts;
  const db = new SqliteD1();
  const base = makeEnv(new FakeR2Bucket(), db as never);
  const { queue, sent } = makeFakeQueue(failQueueSend);
  const env = {
    ...base,
    ...(withAi ? AI_ENV : {}),
    ...(withQueue ? { TRANSLATIONS_QUEUE: queue } : {}),
  } as unknown as Env;
  return { env, db, queue, sent };
}

function mockOpenAiDynamic(
  handler: (items: Array<{ id: string; kind: string; text: string }>, callIndex: number) => {
    status?: number;
    translations?: Array<{ id: string; text: string }>;
    rawContent?: string;
    promise?: Promise<Response>;
  },
) {
  let callIndex = 0;
  const fn = vi.fn(async (_url: unknown, init?: RequestInit) => {
    callIndex += 1;
    const parsed = JSON.parse(String(init?.body ?? '{}')) as {
      messages?: Array<{ role: string; content: string }>;
    };
    const userMsg = parsed.messages?.find((m) => m.role === 'user')?.content ?? '{}';
    const items = (JSON.parse(userMsg) as { items?: Array<{ id: string; kind: string; text: string }> }).items ?? [];
    const res = handler(items, callIndex);
    if (res.promise) return res.promise;
    const status = res.status ?? 200;
    if (status < 200 || status >= 300) {
      return new Response(JSON.stringify({ error: { message: 'upstream error' } }), {
        status,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const content =
      res.rawContent !== undefined
        ? res.rawContent
        : JSON.stringify({ translations: res.translations ?? [] });
    return new Response(
      JSON.stringify({
        id: `chatcmpl-${callIndex}`,
        object: 'chat.completion',
        choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('/api/translations/jobs & /api/translations/job HTTP contracts', () => {
  it('enforces auth, strict same-origin, AI/queue availability, and payload limits', async () => {
    const { env } = setup();
    expect((await requestWithCookie(env, '', '/api/translations/job?path=clips/a.md&lang=zh')).status).toBe(401);

    const cookie = await loginCookie(env);
    const body = JSON.stringify({
      docPath: 'clips/a.md',
      targetLang: 'zh',
      items: [{ text: 'Workers run on the edge.', kind: 'paragraph' }],
    });

    // Missing / cross-origin Origin -> 403
    expect(
      (
        await requestWithCookie(env, cookie, '/api/translations/jobs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await requestWithCookie(env, cookie, '/api/translations/jobs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
          body,
        })
      ).status,
    ).toBe(403);
    expect(
      (await requestWithCookie(env, cookie, '/api/translations/jobs/job-12345678', { method: 'DELETE' })).status,
    ).toBe(403);

    // Invalid path & >300 items -> 400
    expect((await requestWithCookie(env, cookie, '/api/translations/job?path=../bad.md&lang=zh')).status).toBe(400);
    const tooMany = Array.from({ length: MAX_TRANSLATION_JOB_ITEMS + 1 }, (_, i) => ({
      text: `Paragraph ${i} in English.`,
      kind: 'paragraph',
    }));
    expect(
      (
        await requestWithCookie(env, cookie, '/api/translations/jobs', {
          method: 'POST',
          headers: { ...ORIGIN, 'Content-Type': 'application/json' },
          body: JSON.stringify({ docPath: 'clips/a.md', targetLang: 'zh', items: tooMany }),
        })
      ).status,
    ).toBe(400);

    // >512KB raw body -> 413
    const hugeBody = JSON.stringify({
      docPath: 'clips/a.md',
      targetLang: 'zh',
      items: [{ text: 'a'.repeat(520 * 1024), kind: 'paragraph' }],
    });
    expect(
      (
        await requestWithCookie(env, cookie, '/api/translations/jobs', {
          method: 'POST',
          headers: { ...ORIGIN, 'Content-Type': 'application/json' },
          body: hugeBody,
        })
      ).status,
    ).toBe(413);

    // AI unconfigured -> 503
    const noAi = setup({ withAi: false });
    const noAiCookie = await loginCookie(noAi.env);
    expect(
      (
        await requestWithCookie(noAi.env, noAiCookie, '/api/translations/jobs', {
          method: 'POST',
          headers: { ...ORIGIN, 'Content-Type': 'application/json' },
          body,
        })
      ).status,
    ).toBe(503);

    // Queue unbound -> 503
    const noQueue = setup({ withQueue: false });
    const noQueueCookie = await loginCookie(noQueue.env);
    expect(
      (
        await requestWithCookie(noQueue.env, noQueueCookie, '/api/translations/jobs', {
          method: 'POST',
          headers: { ...ORIGIN, 'Content-Type': 'application/json' },
          body,
        })
      ).status,
    ).toBe(503);
  });

  it('deduplicates, filters chunked D1 cache (>80 hashes), returns alreadyCached without queueing, and enforces one active job', async () => {
    const { env, db, sent } = setup();
    const cookie = await loginCookie(env);
    const now = Date.now();

    // Seed 95 cached paragraphs (exceeds 80-param chunk threshold)
    const paragraphs = Array.from({ length: 95 }, (_, i) => `Cached sentence number ${i} about Workers.`);
    for (const p of paragraphs) {
      await db
        .prepare(
          'INSERT INTO translations (doc_path, content_hash, target_lang, prompt_version, translated, model, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .bind('clips/cached.md', hashTranslationSource(p), 'zh', TRANSLATION_PROMPT_VERSION, `已译:${p}`, 'm', now, now)
        .run();
    }

    // All 95 already cached -> 200 alreadyCached, 0 queue messages, 0 job rows
    const allCachedRes = await requestWithCookie(env, cookie, '/api/translations/jobs', {
      method: 'POST',
      headers: { ...ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        docPath: 'clips/cached.md',
        targetLang: 'zh',
        items: paragraphs.map((text) => ({ text, kind: 'paragraph' })),
      }),
    });
    expect(allCachedRes.status).toBe(200);
    expect((await allCachedRes.json()) as CreateTranslationJobResponse).toEqual({
      job: null,
      created: false,
      alreadyCached: true,
    });
    expect(sent).toHaveLength(0);

    // Submit 95 cached + 2 uncached (with duplicate whitespace variant) -> only 2 items queued
    const freshA = 'Brand new paragraph alpha.';
    const freshB = 'Brand new paragraph beta.';
    const createRes = await requestWithCookie(env, cookie, '/api/translations/jobs', {
      method: 'POST',
      headers: { ...ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        docPath: 'clips/cached.md',
        targetLang: 'zh',
        items: [
          ...paragraphs.map((text) => ({ text, kind: 'paragraph' })),
          { text: freshA, kind: 'paragraph' },
          { text: `  ${freshA}  `, kind: 'paragraph' },
          { text: freshB, kind: 'heading' },
        ],
      }),
    });
    expect(createRes.status).toBe(201);
    const createdBody = (await createRes.json()) as CreateTranslationJobResponse;
    expect(createdBody.created).toBe(true);
    expect(createdBody.alreadyCached).toBe(false);
    expect(createdBody.job).toMatchObject({
      docPath: 'clips/cached.md',
      status: 'queued',
      totalCount: 2,
      doneCount: 0,
      failedCount: 0,
    });
    expect((createdBody.job as unknown as Record<string, unknown>).items_json).toBeUndefined();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.body).toEqual({ jobId: createdBody.job!.id, version: 1 });

    // Second submission while active returns existing job idempotently without enqueueing
    const dupRes = await requestWithCookie(env, cookie, '/api/translations/jobs', {
      method: 'POST',
      headers: { ...ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        docPath: 'clips/cached.md',
        targetLang: 'zh',
        items: [{ text: freshA, kind: 'paragraph' }],
      }),
    });
    expect(dupRes.status).toBe(200);
    const dupBody = (await dupRes.json()) as CreateTranslationJobResponse;
    expect(dupBody.created).toBe(false);
    expect(dupBody.job?.id).toBe(createdBody.job!.id);
    expect(sent).toHaveLength(1);

    // GET /api/translations/job returns active job summary without items_json
    const getRes = await requestWithCookie(env, cookie, '/api/translations/job?path=clips/cached.md&lang=zh');
    expect(getRes.status).toBe(200);
    const getBody = (await getRes.json()) as TranslationJobGetResponse;
    expect(getBody.job?.id).toBe(createdBody.job!.id);
    expect((getBody.job as unknown as Record<string, unknown>).items_json).toBeUndefined();
  });

  it('enforces server-side 409 mutual exclusion on /api/translations/batch for uncached items while allowing cache hits', async () => {
    const { env, db } = setup();
    const cookie = await loginCookie(env);
    const now = Date.now();
    const cachedText = 'Already cached paragraph.';
    const missingText = 'Uncached paragraph needing AI.';

    await db
      .prepare(
        'INSERT INTO translations (doc_path, content_hash, target_lang, prompt_version, translated, model, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .bind('clips/mutex.md', hashTranslationSource(cachedText), 'zh', TRANSLATION_PROMPT_VERSION, '已缓存。', 'm', now, now)
      .run();

    const startRes = await requestWithCookie(env, cookie, '/api/translations/jobs', {
      method: 'POST',
      headers: { ...ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        docPath: 'clips/mutex.md',
        targetLang: 'zh',
        items: [{ text: missingText, kind: 'paragraph' }],
      }),
    });
    expect(startRes.status).toBe(201);
    const { job } = (await startRes.json()) as CreateTranslationJobResponse;

    const fetchMock = mockOpenAiDynamic(() => ({ translations: [] }));

    // Cache-only batch still returns 200
    const cacheHit = await requestWithCookie(env, cookie, '/api/translations/batch', {
      method: 'POST',
      headers: { ...ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        docPath: 'clips/mutex.md',
        targetLang: 'zh',
        items: [{ text: cachedText, kind: 'paragraph' }],
      }),
    });
    expect(cacheHit.status).toBe(200);

    // Missing item batch returns 409 BACKGROUND_JOB_ACTIVE and never calls upstream AI
    const conflict = await requestWithCookie(env, cookie, '/api/translations/batch', {
      method: 'POST',
      headers: { ...ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        docPath: 'clips/mutex.md',
        targetLang: 'zh',
        items: [{ text: missingText, kind: 'paragraph' }],
      }),
    });
    expect(conflict.status).toBe(409);
    const conflictBody = (await conflict.json()) as { error: string; code: string; job: TranslationJobSummary };
    expect(conflictBody.code).toBe(BACKGROUND_JOB_ACTIVE_CODE);
    expect(conflictBody.job.id).toBe(job!.id);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('cancels jobs via DELETE /api/translations/jobs/:id, hides >24h terminal jobs, and atomically clears jobs on DELETE /api/translations', async () => {
    const { env, db } = setup();
    const cookie = await loginCookie(env);

    // Create and cancel an active job
    const created = (await (
      await requestWithCookie(env, cookie, '/api/translations/jobs', {
        method: 'POST',
        headers: { ...ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          docPath: 'clips/cancel.md',
          targetLang: 'zh',
          items: [{ text: 'Cancel me soon.', kind: 'paragraph' }],
        }),
      })
    ).json()) as CreateTranslationJobResponse;

    const cancelRes = await requestWithCookie(env, cookie, `/api/translations/jobs/${created.job!.id}`, {
      method: 'DELETE',
      headers: ORIGIN,
    });
    expect(cancelRes.status).toBe(200);
    const cancelled = (await cancelRes.json()) as TranslationJobGetResponse;
    expect(cancelled.job?.status).toBe('cancelled');

    const row = await db
      .prepare('SELECT version, items_json FROM translation_jobs WHERE id = ?')
      .bind(created.job!.id)
      .first<{ version: number; items_json: string }>();
    expect(row).toEqual({ version: 2, items_json: '[]' });

    // Idempotent second cancel returns 200; unknown id returns 404; bad id returns 400
    expect(
      (
        await requestWithCookie(env, cookie, `/api/translations/jobs/${created.job!.id}`, {
          method: 'DELETE',
          headers: ORIGIN,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await requestWithCookie(env, cookie, '/api/translations/jobs/unknown-12345678', {
          method: 'DELETE',
          headers: ORIGIN,
        })
      ).status,
    ).toBe(404);
    expect(
      (await requestWithCookie(env, cookie, '/api/translations/jobs/bad!id', { method: 'DELETE', headers: ORIGIN }))
        .status,
    ).toBe(400);

    // Terminal job older than 24h is hidden by GET /api/translations/job
    const oldTs = Date.now() - 25 * 60 * 60_000;
    await db
      .prepare('UPDATE translation_jobs SET updated_at = ? WHERE id = ?')
      .bind(oldTs, created.job!.id)
      .run();
    const staleGet = (await (
      await requestWithCookie(env, cookie, '/api/translations/job?path=clips/cancel.md&lang=zh')
    ).json()) as TranslationJobGetResponse;
    expect(staleGet.job).toBeNull();

    // Seed a recent failed job + cached translation, then DELETE /api/translations removes BOTH
    const now = Date.now();
    await db
      .prepare(
        "INSERT INTO translation_jobs (id, doc_path, target_lang, prompt_version, status, version, total_count, done_count, failed_count, error, items_json, created_at, updated_at) VALUES ('fail-12345678', 'clips/retrans.md', 'zh', 1, 'failed', 1, 5, 2, 0, '429', '[]', ?, ?)",
      )
      .bind(now, now)
      .run();
    await db
      .prepare(
        "INSERT INTO translations (doc_path, content_hash, target_lang, prompt_version, translated, model, created_at, updated_at) VALUES ('clips/retrans.md', '0123456789abcdef', 'zh', 1, '旧译文', 'm', ?, ?)",
      )
      .bind(now, now)
      .run();

    const delAll = await requestWithCookie(env, cookie, '/api/translations?path=clips/retrans.md&lang=zh', {
      method: 'DELETE',
      headers: ORIGIN,
    });
    expect(delAll.status).toBe(200);

    const afterJob = (await (
      await requestWithCookie(env, cookie, '/api/translations/job?path=clips/retrans.md&lang=zh')
    ).json()) as TranslationJobGetResponse;
    expect(afterJob.job).toBeNull();
    const afterCache = await requestWithCookie(env, cookie, '/api/translations?path=clips/retrans.md&lang=zh');
    expect(await afterCache.json()).toMatchObject({ items: {}, promptVersion: TRANSLATION_PROMPT_VERSION });
  });
});

describe('processTranslationJob relay, error handling, race safety, and sweepTranslationJobs', () => {
  it('relays a 15-segment job across 3 batches (6+6+3) with 1s pacing and clears items_json on done', async () => {
    const { env, db, sent } = setup();
    const cookie = await loginCookie(env);
    const paragraphs = Array.from({ length: 15 }, (_, i) => `Segment ${i + 1} explains distributed consensus.`);

    const createRes = await requestWithCookie(env, cookie, '/api/translations/jobs', {
      method: 'POST',
      headers: { ...ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        docPath: 'clips/relay.md',
        targetLang: 'zh',
        items: paragraphs.map((text) => ({ text, kind: 'paragraph' })),
      }),
    });
    expect(createRes.status).toBe(201);
    const { job } = (await createRes.json()) as CreateTranslationJobResponse;
    expect(sent).toHaveLength(1);

    const batchSizes: number[] = [];
    mockOpenAiDynamic((items) => {
      batchSizes.push(items.length);
      return {
        translations: items.map((item) => ({ id: item.id, text: `译文:${item.text}` })),
      };
    });

    // Pump relayed queue messages sequentially
    let cursor = 0;
    while (cursor < sent.length) {
      const msg = sent[cursor]!;
      cursor += 1;
      const result = await processTranslationJob(env, msg.body);
      expect(result.retryDelaySeconds).toBeNull();
    }

    expect(batchSizes).toEqual([6, 6, 3]);
    expect(sent).toHaveLength(3);
    expect(sent[1]!.options).toEqual({ delaySeconds: 1 });
    expect(sent[2]!.options).toEqual({ delaySeconds: 1 });

    const finalJob = (await (
      await requestWithCookie(env, cookie, '/api/translations/job?path=clips/relay.md&lang=zh')
    ).json()) as TranslationJobGetResponse;
    expect(finalJob.job).toMatchObject({
      id: job!.id,
      status: 'done',
      totalCount: 15,
      doneCount: 15,
      failedCount: 0,
    });

    const rawRow = await db
      .prepare('SELECT items_json FROM translation_jobs WHERE id = ?')
      .bind(job!.id)
      .first<{ items_json: string }>();
    expect(rawRow?.items_json).toBe('[]');

    const cached = (await (
      await requestWithCookie(env, cookie, '/api/translations?path=clips/relay.md&lang=zh')
    ).json()) as { items: Record<string, string> };
    expect(Object.keys(cached.items)).toHaveLength(15);
  });

  it('skips >40 consecutive already-cached items in one invocation and marks partial when 1 item fails validation', async () => {
    const { env, db, sent } = setup();
    const cookie = await loginCookie(env);
    const now = Date.now();
    const paragraphs = Array.from({ length: 47 }, (_, i) => `Paragraph ${i + 1} uses {{C0}} safely.`);

    const createRes = await requestWithCookie(env, cookie, '/api/translations/jobs', {
      method: 'POST',
      headers: { ...ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        docPath: 'clips/skip.md',
        targetLang: 'zh',
        items: paragraphs.map((text) => ({ text, kind: 'paragraph' })),
      }),
    });
    const { job } = (await createRes.json()) as CreateTranslationJobResponse;

    // Simulate first 45 items already translated by another path before consumer runs
    for (let i = 0; i < 45; i += 1) {
      await db
        .prepare(
          'INSERT INTO translations (doc_path, content_hash, target_lang, prompt_version, translated, model, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .bind(
          'clips/skip.md',
          hashTranslationSource(paragraphs[i]!),
          'zh',
          TRANSLATION_PROMPT_VERSION,
          `提前缓存 ${i + 1} {{C0}}`,
          'm',
          now,
          now,
        )
        .run();
    }

    // For remaining 2 items (46 & 47), return valid for #46 and dropped placeholder for #47
    const fetchMock = mockOpenAiDynamic((items) => ({
      translations: [
        { id: items[0]!.id, text: '第 46 段 {{C0}}。' },
        { id: items[1]!.id, text: '第 47 段丢了占位符。' },
      ],
    }));

    const res = await processTranslationJob(env, sent[0]!.body);
    expect(res.retryDelaySeconds).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const status = (await (
      await requestWithCookie(env, cookie, '/api/translations/job?path=clips/skip.md&lang=zh')
    ).json()) as TranslationJobGetResponse;
    expect(status.job).toMatchObject({
      id: job!.id,
      status: 'partial',
      totalCount: 47,
      doneCount: 46,
      failedCount: 1,
    });
  });

  it('backs off on transient 429 (15s->30s->60s->failed) while preserving prior batches, and fails immediately on 401', async () => {
    const { env, sent } = setup();
    const cookie = await loginCookie(env);
    const paragraphs = Array.from({ length: 8 }, (_, i) => `Retry test sentence ${i + 1}.`);

    const createRes = await requestWithCookie(env, cookie, '/api/translations/jobs', {
      method: 'POST',
      headers: { ...ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        docPath: 'clips/retry.md',
        targetLang: 'zh',
        items: paragraphs.map((text) => ({ text, kind: 'paragraph' })),
      }),
    });
    const { job } = (await createRes.json()) as CreateTranslationJobResponse;

    // Batch 1 (6 items) succeeds; Batch 2 (2 items) repeatedly gets 429
    mockOpenAiDynamic((items, call) => {
      if (call === 1) {
        return { translations: items.map((item) => ({ id: item.id, text: `译:${item.text}` })) };
      }
      return { status: 429 };
    });

    expect((await processTranslationJob(env, sent[0]!.body)).retryDelaySeconds).toBeNull();
    expect(sent).toHaveLength(2);

    const retryMsg = sent[1]!.body;
    expect((await processTranslationJob(env, retryMsg)).retryDelaySeconds).toBe(15);
    expect((await processTranslationJob(env, retryMsg)).retryDelaySeconds).toBe(30);
    expect((await processTranslationJob(env, retryMsg)).retryDelaySeconds).toBe(60);
    expect((await processTranslationJob(env, retryMsg)).retryDelaySeconds).toBeNull(); // 4th attempt -> terminal failed

    const failedJob = (await (
      await requestWithCookie(env, cookie, '/api/translations/job?path=clips/retry.md&lang=zh')
    ).json()) as TranslationJobGetResponse;
    expect(failedJob.job).toMatchObject({
      id: job!.id,
      status: 'failed',
      doneCount: 6,
      totalCount: 8,
    });
    expect(failedJob.job!.error).toContain('频繁');

    // Prior 6 translations remain cached in D1
    const cached = (await (
      await requestWithCookie(env, cookie, '/api/translations?path=clips/retry.md&lang=zh')
    ).json()) as { items: Record<string, string> };
    expect(Object.keys(cached.items)).toHaveLength(6);

    // 401 auth failure -> immediate terminal failed, no retry
    const authRes = await requestWithCookie(env, cookie, '/api/translations/jobs', {
      method: 'POST',
      headers: { ...ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        docPath: 'clips/authfail.md',
        targetLang: 'zh',
        items: [{ text: 'Auth fail test.', kind: 'paragraph' }],
      }),
    });
    const authJob = ((await authRes.json()) as CreateTranslationJobResponse).job!;
    mockOpenAiDynamic(() => ({ status: 401 }));
    expect((await processTranslationJob(env, { jobId: authJob.id, version: 1 })).retryDelaySeconds).toBeNull();
    const afterAuthFail = (await (
      await requestWithCookie(env, cookie, '/api/translations/job?path=clips/authfail.md&lang=zh')
    ).json()) as TranslationJobGetResponse;
    expect(afterAuthFail.job?.status).toBe('failed');
    expect(afterAuthFail.job?.error).toContain('鉴权');
  });

  it('discards in-flight AI output if job is cancelled or deleted mid-flight (no stale cache write)', async () => {
    const { env, sent } = setup();
    const cookie = await loginCookie(env);
    const text = 'In-flight race condition paragraph.';

    const createRes = await requestWithCookie(env, cookie, '/api/translations/jobs', {
      method: 'POST',
      headers: { ...ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        docPath: 'clips/race.md',
        targetLang: 'zh',
        items: [{ text, kind: 'paragraph' }],
      }),
    });
    const { job } = (await createRes.json()) as CreateTranslationJobResponse;

    let releaseAi!: (res: Response) => void;
    let aiStarted!: () => void;
    const aiStartedPromise = new Promise<void>((r) => {
      aiStarted = r;
    });
    mockOpenAiDynamic((items) => {
      aiStarted();
      const promise = new Promise<Response>((resolve) => {
        releaseAi = resolve;
      });
      void items;
      return { promise };
    });

    const runningPromise = processTranslationJob(env, sent[0]!.body);
    await aiStartedPromise;

    // User clicks "重新翻译" (DELETE /api/translations) while AI request is still in-flight
    const delRes = await requestWithCookie(env, cookie, '/api/translations?path=clips/race.md&lang=zh', {
      method: 'DELETE',
      headers: ORIGIN,
    });
    expect(delRes.status).toBe(200);

    // Now AI finishes and returns a translation
    releaseAi(
      new Response(
        JSON.stringify({
          id: 'chatcmpl-race',
          object: 'chat.completion',
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                content: JSON.stringify({
                  translations: [{ id: hashTranslationSource(text), text: '不应写入的脏译文。' }],
                }),
              },
              finish_reason: 'stop',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    await runningPromise;

    // Confirm translations table stayed completely empty!
    const cached = (await (
      await requestWithCookie(env, cookie, '/api/translations?path=clips/race.md&lang=zh')
    ).json()) as { items: Record<string, string> };
    expect(cached.items).toEqual({});
    expect(job!.id).toBeTruthy();
  });

  it('sweeps stuck queued/expired-lease running jobs, purges >30d terminal rows, and dispatches queue batch by name', async () => {
    const { env, db, sent } = setup();
    const now = Date.now();

    // Stuck queued (>90s)
    await db
      .prepare(
        "INSERT INTO translation_jobs (id, doc_path, status, version, lease_until, total_count, attempts, items_json, created_at, updated_at) VALUES ('stuck-queued-1', 'a.md', 'queued', 1, 0, 2, 0, '[]', ?, ?)",
      )
      .bind(now - 120_000, now - 120_000)
      .run();
    // Expired running lease
    await db
      .prepare(
        "INSERT INTO translation_jobs (id, doc_path, status, version, lease_until, total_count, attempts, items_json, created_at, updated_at) VALUES ('expired-run-1', 'b.md', 'running', 2, ?, 2, 1, '[]', ?, ?)",
      )
      .bind(now - 10_000, now - 180_000, now - 180_000)
      .run();
    // Fresh queued (<90s) -> should NOT be swept
    await db
      .prepare(
        "INSERT INTO translation_jobs (id, doc_path, status, version, lease_until, total_count, attempts, items_json, created_at, updated_at) VALUES ('fresh-queued-1', 'c.md', 'queued', 1, 0, 2, 0, '[]', ?, ?)",
      )
      .bind(now - 10_000, now - 10_000)
      .run();
    // Ancient terminal (>30d) -> should be purged
    const old31d = now - 31 * 24 * 60 * 60_000;
    await db
      .prepare(
        "INSERT INTO translation_jobs (id, doc_path, status, version, lease_until, total_count, attempts, items_json, created_at, updated_at) VALUES ('ancient-done-1', 'd.md', 'done', 1, 0, 2, 0, '[]', ?, ?)",
      )
      .bind(old31d, old31d)
      .run();

    await sweepTranslationJobs(env);
    expect(sent.map((e) => e.body)).toEqual([
      { jobId: 'expired-run-1', version: 2 },
      { jobId: 'stuck-queued-1', version: 1 },
    ]);
    const ancientRow = await db
      .prepare("SELECT id FROM translation_jobs WHERE id = 'ancient-done-1'")
      .first();
    expect(ancientRow).toBeNull();

    // Verify workerEntry.queue dispatches any-reader-translations and forwards retry({ delaySeconds })
    const cookie = await loginCookie(env);
    const created = (await (
      await requestWithCookie(env, cookie, '/api/translations/jobs', {
        method: 'POST',
        headers: { ...ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          docPath: 'clips/dispatch.md',
          targetLang: 'zh',
          items: [{ text: 'Queue dispatch test.', kind: 'paragraph' }],
        }),
      })
    ).json()) as CreateTranslationJobResponse;

    mockOpenAiDynamic(() => ({ status: 429 }));
    const retry = vi.fn();
    await workerEntry.queue(
      {
        queue: TRANSLATIONS_QUEUE_NAME,
        messages: [{ body: { jobId: created.job!.id, version: 1 }, retry }],
      } as unknown as MessageBatch<unknown>,
      env,
    );
    expect(retry).toHaveBeenCalledWith({ delaySeconds: 15 });
  });

  it('fences out stalled worker after expired-lease reclaim and maps OpenAI abort/timeout subclasses accurately', async () => {
    // 1. OpenAI SDK abort & timeout error classification
    const connTimeout = new OpenAI.APIConnectionTimeoutError();
    expect(mapUpstreamError(connTimeout)).toMatchObject({ status: 502, retryable: true });

    const clientAbort = new OpenAI.APIUserAbortError();
    expect(mapUpstreamError(clientAbort)).toMatchObject({ status: 499, retryable: false });

    const signalTimeoutAbort = new OpenAI.APIUserAbortError({
      message: 'Request was aborted.',
    });
    Object.defineProperty(signalTimeoutAbort, 'cause', {
      value: Object.assign(new Error('timed out'), { name: 'TimeoutError' }),
    });
    expect(mapUpstreamError(signalTimeoutAbort)).toMatchObject({ status: 502, retryable: true });

    // 2. Expired-lease reclaim bumps version so stalled Worker A cannot overwrite Worker B's finished job
    const { env, db, sent } = setup();
    const cookie = await loginCookie(env);
    const text = 'Fenced lease reclaim paragraph.';
    const hash = hashTranslationSource(text);

    const created = (await (
      await requestWithCookie(env, cookie, '/api/translations/jobs', {
        method: 'POST',
        headers: { ...ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          docPath: 'clips/fence.md',
          targetLang: 'zh',
          items: [{ text, kind: 'paragraph' }],
        }),
      })
    ).json()) as CreateTranslationJobResponse;
    const jobId = created.job!.id;

    let releaseWorkerA!: (res: Response) => void;
    let workerAStarted!: () => void;
    const workerAStartedPromise = new Promise<void>((r) => {
      workerAStarted = r;
    });

    mockOpenAiDynamic((items, call) => {
      if (call === 1) {
        workerAStarted();
        return {
          promise: new Promise<Response>((resolve) => {
            releaseWorkerA = resolve;
          }),
        };
      }
      return {
        translations: items.map((item) => ({ id: item.id, text: 'Worker B 正常译文。' })),
      };
    });

    // Worker A claims lease at version=1 and stalls during AI call
    const workerAPromise = processTranslationJob(env, sent[0]!.body);
    await workerAStartedPromise;

    // Expire lease in D1 so Worker B can reclaim it (bumping version 1 -> 2)
    await db
      .prepare('UPDATE translation_jobs SET lease_until = ? WHERE id = ?')
      .bind(Date.now() - 1000, jobId)
      .run();

    const workerBResult = await processTranslationJob(env, { jobId, version: 1 });
    expect(workerBResult.retryDelaySeconds).toBeNull();

    // Now stalled Worker A finishes with a 429 error -> must NOT overwrite Worker B's done status!
    releaseWorkerA(new Response(JSON.stringify({ error: { message: 'rate limited' } }), { status: 429 }));
    const workerAResult = await workerAPromise;
    expect(workerAResult.retryDelaySeconds).toBeNull();

    const after = (await (
      await requestWithCookie(env, cookie, '/api/translations/job?path=clips/fence.md&lang=zh')
    ).json()) as TranslationJobGetResponse;
    expect(after.job?.status).toBe('done');
    expect(after.job?.doneCount).toBe(1);

    const cached = (await (
      await requestWithCookie(env, cookie, '/api/translations?path=clips/fence.md&lang=zh')
    ).json()) as { items: Record<string, string> };
    expect(cached.items[hash]).toBe('Worker B 正常译文。');
  });
});
