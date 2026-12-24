// @vitest-environment node
import { readFileSync } from 'node:fs';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  hashTranslationSource,
  shouldTranslateEnToZh,
  TRANSLATION_PROMPT_VERSION,
} from '../src/shared/translation';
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
  private readonly db = new DatabaseSync(':memory:');
  constructor() {
    this.db.exec(readFileSync(new URL('../migrations/0004_translations.sql', import.meta.url), 'utf8'));
  }
  prepare(sql: string): SqliteStatement {
    return new SqliteStatement(this.db.prepare(sql));
  }
}

const ORIGIN = { Origin: 'http://localhost' };
const AI_ENV = {
  AI_BASE_URL: 'https://opencode.ai/inference/openai/v1/chat/completions',
  AI_MODEL: 'deepseek-v4.1-flash',
  AI_API_KEY: 'sk-test',
};

function setup(withAi = true) {
  const db = new SqliteD1();
  const base = makeEnv(new FakeR2Bucket(), db as never);
  const env = (withAi ? { ...base, ...AI_ENV } : base) as unknown as Env;
  return { env, db };
}

function mockOpenAiJson(content: string, status = 200) {
  const body =
    status >= 200 && status < 300
      ? JSON.stringify({
          id: 'chatcmpl-test',
          object: 'chat.completion',
          choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
        })
      : JSON.stringify({ error: { message: 'upstream error' } });
  const fn = vi.fn(async () => new Response(body, { status, headers: { 'Content-Type': 'application/json' } }));
  vi.stubGlobal('fetch', fn);
  return fn;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('shared translation helpers', () => {
  it('computes deterministic 16-hex hashes invariant to surrounding whitespace', () => {
    const a = hashTranslationSource('Hello   world\nfrom  Workers.');
    const b = hashTranslationSource('  Hello world from Workers.  ');
    const c = hashTranslationSource('Hello world from R2.');
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it('decides EN->ZH eligibility accurately for technical prose vs Chinese/code/symbols and supports JP/KR', () => {
    expect(shouldTranslateEnToZh('Cloudflare Workers run V8 isolates at the edge.')).toBe(true);
    expect(shouldTranslateEnToZh('Use {{C0}} to configure {{C1}} timeouts.')).toBe(true);
    expect(shouldTranslateEnToZh('这是中文技术文档，里面提到了 Cloudflare Workers 和 API。')).toBe(false);
    expect(shouldTranslateEnToZh('React Server Components 在 SSR 时的 hydration 机制')).toBe(false);
    expect(shouldTranslateEnToZh('クラウドフレアのワーカーで高速に動作します。')).toBe(true);
    expect(shouldTranslateEnToZh('클라우드플레어 워커로 빠르게 실행됩니다.')).toBe(true);
    expect(shouldTranslateEnToZh('{{C0}}')).toBe(false);
    expect(shouldTranslateEnToZh('https://go.dev/blog/slices-intro')).toBe(false);
    expect(shouldTranslateEnToZh('2026-12-21 · 100%')).toBe(false);
    expect(shouldTranslateEnToZh('   ')).toBe(false);
  });
});

describe('/api/translations endpoints', () => {
  it('enforces owner auth, strict same-origin writes, and AI configuration checks', async () => {
    const { env } = setup(true);
    expect((await requestWithCookie(env, '', '/api/translations?path=blog/a.md&lang=zh')).status).toBe(401);

    const cookie = await loginCookie(env);
    const payload = JSON.stringify({
      docPath: 'blog/a.md',
      targetLang: 'zh',
      items: [{ text: 'Hello world.', kind: 'paragraph' }],
    });

    // Missing Origin -> 403
    expect(
      (
        await requestWithCookie(env, cookie, '/api/translations/batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: payload,
        })
      ).status,
    ).toBe(403);

    // Cross-origin -> 403
    expect(
      (
        await requestWithCookie(env, cookie, '/api/translations/batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
          body: payload,
        })
      ).status,
    ).toBe(403);

    // DELETE missing Origin -> 403; cross-origin -> 403
    expect(
      (await requestWithCookie(env, cookie, '/api/translations?path=blog/a.md&lang=zh', { method: 'DELETE' })).status,
    ).toBe(403);
    expect(
      (
        await requestWithCookie(env, cookie, '/api/translations?path=blog/a.md&lang=zh', {
          method: 'DELETE',
          headers: { Origin: 'https://evil.example' },
        })
      ).status,
    ).toBe(403);

    // Invalid path -> 400
    expect(
      (await requestWithCookie(env, cookie, '/api/translations?path=../secret.md&lang=zh')).status,
    ).toBe(400);

    // AI unconfigured -> 503
    const noAi = setup(false);
    const noAiCookie = await loginCookie(noAi.env);
    expect(
      (
        await requestWithCookie(noAi.env, noAiCookie, '/api/translations/batch', {
          method: 'POST',
          headers: { ...ORIGIN, 'Content-Type': 'application/json' },
          body: payload,
        })
      ).status,
    ).toBe(503);
  });

  it('translates uncached items, caches in D1, serves subsequent requests from cache, and supports DELETE', async () => {
    const { env } = setup(true);
    const cookie = await loginCookie(env);
    const s1 = 'Workers run JavaScript at the edge with {{C0}}.';
    const s2 = 'Slices are a key data type in Go.';
    const h1 = hashTranslationSource(s1);
    const h2 = hashTranslationSource(s2);

    const fetchMock = mockOpenAiJson(
      '```json\n' +
        JSON.stringify({
          translations: [
            { id: h1, text: 'Workers 使用 {{C0}} 在边缘运行 JavaScript。' },
            { id: h2, text: '切片是 Go 中的关键数据类型。' },
          ],
        }) +
        '\n```',
    );

    const first = await requestWithCookie(env, cookie, '/api/translations/batch', {
      method: 'POST',
      headers: { ...ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        docPath: 'clips/go.md',
        targetLang: 'zh',
        items: [
          { hash: 'client-ignored-hash', text: s1, kind: 'paragraph' },
          { hash: h2, text: s2, kind: 'paragraph' },
        ],
      }),
    });
    expect(first.status).toBe(200);
    const firstData = (await first.json()) as {
      translations: Record<string, string>;
      failed: string[];
      cached: string[];
    };
    expect(firstData.translations[h1]).toBe('Workers 使用 {{C0}} 在边缘运行 JavaScript。');
    expect(firstData.translations[h2]).toBe('切片是 Go 中的关键数据类型。');
    expect(firstData.failed).toEqual([]);
    expect(firstData.cached).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // GET returns cached rows
    const getRes = await requestWithCookie(env, cookie, '/api/translations?path=clips/go.md&lang=zh');
    expect(getRes.status).toBe(200);
    const getData = (await getRes.json()) as { items: Record<string, string>; promptVersion: number };
    expect(getData.promptVersion).toBe(TRANSLATION_PROMPT_VERSION);
    expect(getData.items).toEqual({
      [h1]: 'Workers 使用 {{C0}} 在边缘运行 JavaScript。',
      [h2]: '切片是 Go 中的关键数据类型。',
    });

    // Second batch hits D1 cache and never calls upstream again
    const second = await requestWithCookie(env, cookie, '/api/translations/batch', {
      method: 'POST',
      headers: { ...ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        docPath: 'clips/go.md',
        targetLang: 'zh',
        items: [{ hash: h1, text: s1, kind: 'paragraph' }],
      }),
    });
    expect(second.status).toBe(200);
    const secondData = (await second.json()) as { translations: Record<string, string>; cached: string[] };
    expect(secondData.translations[h1]).toBe('Workers 使用 {{C0}} 在边缘运行 JavaScript。');
    expect(secondData.cached).toEqual([h1]);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // DELETE clears document cache
    const del = await requestWithCookie(env, cookie, '/api/translations?path=clips/go.md&lang=zh', {
      method: 'DELETE',
      headers: ORIGIN,
    });
    expect(del.status).toBe(200);
    const afterDel = await requestWithCookie(env, cookie, '/api/translations?path=clips/go.md&lang=zh');
    expect(await afterDel.json()).toMatchObject({ items: {}, promptVersion: TRANSLATION_PROMPT_VERSION });
  });

  it('reports partial failures when LLM omits an item and maps upstream errors to 502', async () => {
    const { env } = setup(true);
    const cookie = await loginCookie(env);
    const s1 = 'First paragraph in English.';
    const s2 = 'Second paragraph in English.';
    const h1 = hashTranslationSource(s1);
    const h2 = hashTranslationSource(s2);

    mockOpenAiJson(JSON.stringify({ translations: [{ id: h1, text: '第一段中文。' }] }));
    const partial = await requestWithCookie(env, cookie, '/api/translations/batch', {
      method: 'POST',
      headers: { ...ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        docPath: 'clips/partial.md',
        targetLang: 'zh',
        items: [
          { hash: h1, text: s1, kind: 'paragraph' },
          { hash: h2, text: s2, kind: 'paragraph' },
        ],
      }),
    });
    expect(partial.status).toBe(200);
    expect(await partial.json()).toEqual({
      translations: { [h1]: '第一段中文。' },
      failed: [h2],
      cached: [],
    });

    // Upstream 429 -> 502 with Chinese error
    mockOpenAiJson('', 429);
    const errRes = await requestWithCookie(env, cookie, '/api/translations/batch', {
      method: 'POST',
      headers: { ...ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        docPath: 'clips/partial.md',
        targetLang: 'zh',
        items: [{ hash: h2, text: s2, kind: 'paragraph' }],
      }),
    });
    expect(errRes.status).toBe(502);
    expect(((await errRes.json()) as { error: string }).error).toContain('频繁');
  });

  it('rejects oversized batches or invalid item shapes with 400', async () => {
    const { env } = setup(true);
    const cookie = await loginCookie(env);
    const tooMany = Array.from({ length: 11 }, (_, i) => ({ text: `Sentence number ${i}.`, kind: 'paragraph' }));
    const res = await requestWithCookie(env, cookie, '/api/translations/batch', {
      method: 'POST',
      headers: { ...ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ docPath: 'clips/a.md', targetLang: 'zh', items: tooMany }),
    });
    expect(res.status).toBe(400);
  });

  it('rejects dropped/altered placeholders and duplicate IDs without caching them, and parses fenced JSON inside prose', async () => {
    const { env } = setup(true);
    const cookie = await loginCookie(env);
    const sOk = 'Call {{C0}} before {{M0}} finishes.';
    const sDrop = 'Use {{C0}} with {{C1}} safely.';
    const sDup = 'Duplicate output paragraph.';
    const hOk = hashTranslationSource(sOk);
    const hDrop = hashTranslationSource(sDrop);
    const hDup = hashTranslationSource(sDup);

    // Prose containing {{C0}} braces outside a fenced JSON block; sOk reorders placeholders (valid),
    // sDrop drops {{C1}} (invalid), sDup appears twice (invalid).
    mockOpenAiJson(
      'Here is the JSON result (keeping {{C0}} intact):\n```json\n' +
        JSON.stringify({
          translations: [
            { id: hOk, text: '在 {{M0}} 结束前调用 {{C0}}。' },
            { id: hDrop, text: '安全使用 {{C0}}。' },
            { id: hDup, text: '第一次输出。' },
            { id: hDup, text: '第二次错位输出。' },
          ],
        }) +
        '\n```\nDone {ok}.',
    );

    const res = await requestWithCookie(env, cookie, '/api/translations/batch', {
      method: 'POST',
      headers: { ...ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        docPath: 'clips/validate.md',
        targetLang: 'zh',
        items: [
          { text: sOk, kind: 'paragraph' },
          { text: sDrop, kind: 'paragraph' },
          { text: sDup, kind: 'paragraph' },
        ],
      }),
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as { translations: Record<string, string>; failed: string[] };
    expect(data.translations).toEqual({ [hOk]: '在 {{M0}} 结束前调用 {{C0}}。' });
    expect(data.failed.sort()).toEqual([hDrop, hDup].sort());

    // Confirm broken/duplicate items were NOT cached in D1.
    const cached = await requestWithCookie(env, cookie, '/api/translations?path=clips/validate.md&lang=zh');
    expect(await cached.json()).toMatchObject({
      items: { [hOk]: '在 {{M0}} 结束前调用 {{C0}}。' },
      promptVersion: TRANSLATION_PROMPT_VERSION,
    });
  });

  it('supports incremental ?since= filtering on GET /api/translations', async () => {
    const { env } = setup(true);
    const cookie = await loginCookie(env);
    const s1 = 'First cached paragraph.';
    const s2 = 'Second newer paragraph.';
    const h1 = hashTranslationSource(s1);
    const h2 = hashTranslationSource(s2);

    mockOpenAiJson(JSON.stringify({ translations: [{ id: h1, text: '第一段。' }] }));
    await requestWithCookie(env, cookie, '/api/translations/batch', {
      method: 'POST',
      headers: { ...ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ docPath: 'clips/inc.md', targetLang: 'zh', items: [{ text: s1, kind: 'paragraph' }] }),
    });

    const firstGet = (await (
      await requestWithCookie(env, cookie, '/api/translations?path=clips/inc.md&lang=zh')
    ).json()) as { items: Record<string, string>; serverTime?: number };
    expect(firstGet.items).toEqual({ [h1]: '第一段。' });
    expect(typeof firstGet.serverTime).toBe('number');

    const cutoff = (firstGet.serverTime ?? Date.now()) + 10;
    await new Promise((r) => setTimeout(r, 15));

    mockOpenAiJson(JSON.stringify({ translations: [{ id: h2, text: '第二段。' }] }));
    await requestWithCookie(env, cookie, '/api/translations/batch', {
      method: 'POST',
      headers: { ...ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ docPath: 'clips/inc.md', targetLang: 'zh', items: [{ text: s2, kind: 'paragraph' }] }),
    });

    const incGet = (await (
      await requestWithCookie(env, cookie, `/api/translations?path=clips/inc.md&lang=zh&since=${cutoff}`)
    ).json()) as { items: Record<string, string> };
    expect(incGet.items).toEqual({ [h2]: '第二段。' });
  });
});
