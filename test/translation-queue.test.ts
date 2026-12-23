// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import type { TranslateBatchRequest, TranslateBatchResponse } from '../src/shared/translation';
import { hashTranslationSource } from '../src/shared/translation';
import { ApiRequestError } from '../src/client/api';
import { BackgroundJobActiveError } from '../src/client/translationApi';
import { TranslationQueueController } from '../src/client/translation/controller';
import { extractTranslatableSegments } from '../src/client/translation/segments';

function makeDoc(paragraphs: string[]): { content: HTMLElement; segments: ReturnType<typeof extractTranslatableSegments> } {
  document.body.innerHTML = `<div class="md-content">${paragraphs.map((p) => `<p>${p}</p>`).join('')}</div>`;
  const content = document.querySelector<HTMLElement>('.md-content')!;
  const segments = extractTranslatableSegments(content);
  return { content, segments };
}

describe('TranslationQueueController', () => {
  it('hydrates D1 cache first and only sends uncached visible segments, splitting batches by count and char limits', async () => {
    const paragraphs = Array.from({ length: 8 }, (_, i) => `Paragraph ${i + 1} explains Cloudflare Workers edge caching.`);
    const { content, segments } = makeDoc(paragraphs);
    const cachedHash = hashTranslationSource(paragraphs[0]!);

    const batches: TranslateBatchRequest[] = [];
    const fetchCache = vi.fn(async () => ({ items: { [cachedHash]: '第 1 段缓存译文。' }, promptVersion: 1 }));
    const translateBatch = vi.fn(async (req: TranslateBatchRequest): Promise<TranslateBatchResponse> => {
      batches.push(req);
      const translations: Record<string, string> = {};
      for (const item of req.items) {
        translations[item.hash!] = `译文:${item.text.slice(0, 12)}`;
      }
      return { translations, failed: [], cached: [] };
    });
    const deleteCache = vi.fn(async () => undefined);

    const ctrl = new TranslationQueueController({
      docPath: 'clips/a.md',
      container: content,
      segments,
      api: { fetchCache, translateBatch, deleteCache },
    });

    await ctrl.setMode('bilingual');
    // Mark all 8 segments as visible; paragraph 0 is already cached, so 7 remain -> split into 6 + 1.
    ctrl.markIntersecting(segments.map((s) => s.id), 'visible');
    await ctrl.waitForIdle();

    expect(fetchCache).toHaveBeenCalledTimes(1);
    expect(batches).toHaveLength(2);
    expect(batches[0]!.items).toHaveLength(6);
    expect(batches[1]!.items).toHaveLength(1);
    expect(segments[0]!.hostEl.textContent).toBe('第 1 段缓存译文。');
    expect(segments[7]!.hostEl.textContent).toContain('译文:Paragraph 8');
    expect(ctrl.getStats()).toMatchObject({ total: 8, done: 8, failed: 0, loading: 0 });
  });

  it('prioritizes visible segments ahead of prefetch segments and aborts cleanly when switched back to original', async () => {
    const paragraphs = [
      'First prefetch paragraph about routing.',
      'Second visible paragraph about storage.',
      'Third visible paragraph about caching.',
    ];
    const { content, segments } = makeDoc(paragraphs);

    let releaseFirst!: () => void;
    let firstAborted = false;
    const seenOrder: string[] = [];

    const translateBatch = vi.fn(
      (req: TranslateBatchRequest, signal: AbortSignal) =>
        new Promise<TranslateBatchResponse>((resolve, reject) => {
          seenOrder.push(...req.items.map((i) => i.text));
          signal.addEventListener('abort', () => {
            firstAborted = true;
            reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
          });
          releaseFirst = () => {
            const translations: Record<string, string> = {};
            for (const item of req.items) translations[item.hash!] = `中:${item.text}`;
            resolve({ translations, failed: [], cached: [] });
          };
        }),
    );

    const ctrl = new TranslationQueueController({
      docPath: 'clips/b.md',
      container: content,
      segments,
      api: {
        fetchCache: async () => ({ items: {}, promptVersion: 1 }),
        translateBatch,
        deleteCache: async () => undefined,
      },
    });

    await ctrl.setMode('bilingual');
    ctrl.markIntersecting([segments[0]!.id], 'prefetch');
    ctrl.markIntersecting([segments[1]!.id], 'visible');

    // Wait a microtask for queue pump to fire.
    await Promise.resolve();
    expect(translateBatch).toHaveBeenCalledTimes(1);
    // Visible segment (index 1) must be ordered ahead of prefetch segment (index 0).
    expect(seenOrder[0]).toBe(paragraphs[1]);

    // Switching back to original immediately aborts the in-flight request and clears loading state.
    await ctrl.setMode('original');
    expect(firstAborted).toBe(true);
    expect(segments[1]!.hostEl.hidden).toBe(true);
    expect(ctrl.getStats().loading).toBe(0);
    // Avoid unused warning
    expect(typeof releaseFirst).toBe('function');
  });

  it('supports single-segment retry after failure and per-document retranslate clearing cache', async () => {
    const paragraphs = ['Alpha paragraph in English.', 'Beta paragraph in English.'];
    const { content, segments } = makeDoc(paragraphs);
    let failSecond = true;

    const deleteCache = vi.fn(async () => undefined);
    const translateBatch = vi.fn(async (req: TranslateBatchRequest): Promise<TranslateBatchResponse> => {
      const translations: Record<string, string> = {};
      const failed: string[] = [];
      for (const item of req.items) {
        if (failSecond && item.text.includes('Beta')) failed.push(item.hash!);
        else translations[item.hash!] = `译:${item.text}`;
      }
      return { translations, failed, cached: [] };
    });

    const ctrl = new TranslationQueueController({
      docPath: 'clips/c.md',
      container: content,
      segments,
      api: {
        fetchCache: async () => ({ items: {}, promptVersion: 1 }),
        translateBatch,
        deleteCache,
      },
    });

    await ctrl.setMode('bilingual');
    ctrl.markIntersecting(segments.map((s) => s.id), 'visible');
    await ctrl.waitForIdle();

    expect(ctrl.getStats()).toMatchObject({ total: 2, done: 1, failed: 1 });
    expect(segments[1]!.hostEl.dataset.trStatus).toBe('error');

    // Retry only the failed segment.
    failSecond = false;
    ctrl.retrySegment(segments[1]!);
    await ctrl.waitForIdle();
    expect(ctrl.getStats()).toMatchObject({ total: 2, done: 2, failed: 0 });
    expect(segments[1]!.hostEl.textContent).toBe('译:Beta paragraph in English.');

    // Retranslate clears D1 cache and re-fetches visible segments.
    await ctrl.retranslate();
    await ctrl.waitForIdle();
    expect(deleteCache).toHaveBeenCalledTimes(1);
    expect(ctrl.getStats()).toMatchObject({ total: 2, done: 2, failed: 0 });
  });

  it('splits batches by CLIENT_BATCH_MAX_CHARS (2400) and marks >3000-char segments non-retryable without API calls', async () => {
    const p1 = 'Word '.repeat(300).trim(); // ~1500 chars
    const p2 = 'Edge '.repeat(300).trim(); // ~1500 chars -> p1 + p2 > 2400 -> 2 batches
    const huge = 'Long '.repeat(650).trim(); // >3000 chars -> rejected locally
    const { content, segments } = makeDoc([p1, p2, huge]);

    const batches: TranslateBatchRequest[] = [];
    const ctrl = new TranslationQueueController({
      docPath: 'clips/long.md',
      container: content,
      segments,
      api: {
        fetchCache: async () => ({ items: {}, promptVersion: 1 }),
        translateBatch: async (req) => {
          batches.push(req);
          return {
            translations: Object.fromEntries(req.items.map((i) => [i.hash!, '已译'])),
            failed: [],
            cached: [],
          };
        },
        deleteCache: async () => undefined,
      },
    });

    await ctrl.setMode('bilingual');
    ctrl.markIntersecting(segments.map((s) => s.id), 'visible');
    await ctrl.waitForIdle();

    expect(batches).toHaveLength(2);
    expect(batches[0]!.items).toHaveLength(1);
    expect(batches[1]!.items).toHaveLength(1);
    expect(segments[2]!.hostEl.dataset.trStatus).toBe('error');
    expect(segments[2]!.hostEl.querySelector('.md-tr-retry')).toBeNull();
  });

  it('recovers cleanly from rapid bilingual->original->bilingual abort during cache GET, avoids DELETE/GET race, and retranslates live viewport only', async () => {
    const paragraphs = ['Top paragraph one.', 'Middle paragraph two.', 'Bottom paragraph three.'];
    const { content, segments } = makeDoc(paragraphs);
    const h2 = hashTranslationSource(paragraphs[1]!);

    let cacheCalls = 0;
    let rejectFirstCache!: () => void;
    const fetchCache = vi.fn((_path: string, signal?: AbortSignal) => {
      cacheCalls += 1;
      if (cacheCalls === 1) {
        return new Promise<{ items: Record<string, string>; promptVersion: number }>((_resolve, reject) => {
          rejectFirstCache = () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
          signal?.addEventListener('abort', rejectFirstCache);
        });
      }
      return Promise.resolve({ items: { [h2]: '第二段缓存译文。' }, promptVersion: 1 });
    });

    let liveViewport = { visible: [segments[1]!.id], prefetch: [] as string[] };
    const batches: TranslateBatchRequest[] = [];
    const translateBatch = vi.fn(async (req: TranslateBatchRequest): Promise<TranslateBatchResponse> => {
      batches.push(req);
      return {
        translations: Object.fromEntries(req.items.map((i) => [i.hash!, `译:${i.text}`])),
        failed: [],
        cached: [],
      };
    });

    let resolveDelete!: () => void;
    const deleteCache = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveDelete = resolve;
        }),
    );

    const ctrl = new TranslationQueueController({
      docPath: 'clips/race.md',
      container: content,
      segments,
      getViewportSegments: () => liveViewport,
      api: { fetchCache, translateBatch, deleteCache },
    });

    // Rapid bilingual -> original -> bilingual while first GET is still pending
    const pFirst = ctrl.setMode('bilingual');
    await ctrl.setMode('original');
    await pFirst;
    await ctrl.setMode('bilingual');
    await ctrl.waitForIdle();

    // Must have re-run GET cache hydration instead of leaving cacheLoaded=false and calling translateBatch for h2
    expect(fetchCache).toHaveBeenCalledTimes(2);
    expect(segments[1]!.hostEl.textContent).toBe('第二段缓存译文。');
    expect(batches).toHaveLength(0);

    // Retranslate when user scrolled to bottom (liveViewport only has index 2): must NOT re-translate off-screen index 0/1,
    // and switching mode concurrently with DELETE must NOT start a competing GET.
    liveViewport = { visible: [segments[2]!.id], prefetch: [] };
    const retranslatePromise = ctrl.retranslate();
    const modePromise = ctrl.setMode('bilingual');
    resolveDelete();
    await Promise.all([retranslatePromise, modePromise]);
    await ctrl.waitForIdle();

    expect(fetchCache).toHaveBeenCalledTimes(2); // no extra GET raced against DELETE
    expect(batches).toHaveLength(1);
    expect(batches[0]!.items.map((i) => i.text)).toEqual([paragraphs[2]]);
  });

  it('invokes onUnauthorized on 401 responses without marking segments as errored', async () => {
    const { content, segments } = makeDoc(['Unauthorized test paragraph.']);
    const onUnauthorized = vi.fn();
    const ctrl = new TranslationQueueController({
      docPath: 'clips/unauth.md',
      container: content,
      segments,
      api: {
        fetchCache: async () => ({ items: {}, promptVersion: 1 }),
        translateBatch: async () => {
          throw new ApiRequestError('未登录', 401);
        },
        deleteCache: async () => undefined,
      },
      onUnauthorized,
    });
    await ctrl.setMode('bilingual');
    ctrl.markIntersecting([segments[0]!.id], 'visible');
    await ctrl.waitForIdle();
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(ctrl.getStats().failed).toBe(0);
  });

  it('collects missing background items viewport-first (visible -> below -> above), deduplicates, and merges updates without clobbering done segments', async () => {
    const paragraphs = [
      'Above viewport zero.',
      'Above viewport one.',
      'Visible paragraph two.',
      'Below viewport three.',
      'Below viewport three.', // duplicate of #3
    ];
    const { content, segments } = makeDoc(paragraphs);
    const ctrl = new TranslationQueueController({
      docPath: 'clips/bg.md',
      container: content,
      segments,
      getViewportSegments: () => ({ visible: [segments[2]!.id], prefetch: [] }),
      api: {
        fetchCache: async () => ({ items: {}, promptVersion: 1 }),
        translateBatch: async () => ({ translations: {}, failed: [], cached: [] }),
        deleteCache: async () => undefined,
      },
    });

    const collected = ctrl.collectBackgroundItems(3);
    expect(collected.truncated).toBe(true);
    expect(collected.totalMissing).toBe(4);
    expect(collected.items.map((i) => i.text)).toEqual([
      'Visible paragraph two.',
      'Below viewport three.',
      'Above viewport zero.',
    ]);

    // Merge translations while in original mode -> tracks done state and renders immediately upon switching to bilingual
    const h2 = hashTranslationSource(paragraphs[2]!);
    ctrl.mergeTranslations({ [h2]: '可见第二段译文。' });
    expect(ctrl.getStats().done).toBe(1);
    expect(segments[2]!.hostEl.hidden).toBe(true);
    expect(ctrl.collectBackgroundItems(10).totalMissing).toBe(3);

    await ctrl.setMode('bilingual');
    expect(segments[2]!.hostEl.hidden).toBe(false);
    expect(segments[2]!.hostEl.textContent).toBe('可见第二段译文。');

    // Byte-size budget cap truncates even when item count is below maxItems
    const byteCapped = ctrl.collectBackgroundItems(100, 120);
    expect(byteCapped.truncated).toBe(true);
    expect(byteCapped.items.length).toBeLessThan(3);
    expect(byteCapped.items.length).toBeGreaterThanOrEqual(1);
  });

  it('switches smoothly into background mode on 409 BackgroundJobActiveError without marking segments failed', async () => {
    const { content, segments } = makeDoc(['Concurrent tab paragraph.']);
    const onBackgroundJobDetected = vi.fn();
    const activeJob = {
      id: 'job-conflict-1',
      docPath: 'clips/conflict.md',
      targetLang: 'zh' as const,
      status: 'running' as const,
      totalCount: 5,
      doneCount: 1,
      failedCount: 0,
      error: '',
      createdAt: 1,
      updatedAt: 2,
    };

    const ctrl = new TranslationQueueController({
      docPath: 'clips/conflict.md',
      container: content,
      segments,
      onBackgroundJobDetected,
      api: {
        fetchCache: async () => ({ items: {}, promptVersion: 1 }),
        translateBatch: async () => {
          throw new BackgroundJobActiveError('后台全篇翻译正在进行中', activeJob);
        },
        deleteCache: async () => undefined,
      },
    });

    await ctrl.setMode('bilingual');
    ctrl.markIntersecting([segments[0]!.id], 'visible');
    await ctrl.waitForIdle();

    expect(onBackgroundJobDetected).toHaveBeenCalledWith(activeJob);
    expect(ctrl.getStats().failed).toBe(0);
    expect(ctrl.getStats().error).toBeNull();
    expect(segments[0]!.hostEl.dataset.trStatus).toBe('idle');
  });
});
