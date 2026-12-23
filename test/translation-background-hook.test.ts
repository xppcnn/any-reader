// @vitest-environment jsdom
import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hashTranslationSource, type TranslationJobSummary } from '../src/shared/translation';
import type { TranslationStats } from '../src/client/translation/controller';
import { useBilingualTranslation } from '../src/client/translation/useBilingualTranslation';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;

afterEach(() => {
  if (root) {
    act(() => root!.unmount());
    root = null;
  }
  document.body.innerHTML = '';
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function makeJob(overrides: Partial<TranslationJobSummary> = {}): TranslationJobSummary {
  const now = Date.now();
  return {
    id: 'job-12345678',
    docPath: 'clips/test.md',
    targetLang: 'zh',
    status: 'running',
    totalCount: 2,
    doneCount: 0,
    failedCount: 0,
    error: '',
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('useBilingualTranslation background job lifecycle', () => {
  it('checks job before pumping foreground, polls while active, pauses when hidden, refreshes on visible, and does not cancel on unmount', async () => {
    vi.useFakeTimers();
    const p1 = 'First paragraph about Cloudflare Queues.';
    const p2 = 'Second paragraph about D1 SQLite caching.';
    const h1 = hashTranslationSource(p1);
    const h2 = hashTranslationSource(p2);

    let jobPollCount = 0;
    let cancelCalled = false;
    let batchCalled = false;

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.startsWith('/api/translations/job?')) {
        jobPollCount += 1;
        if (jobPollCount === 1) {
          return new Response(JSON.stringify({ job: makeJob({ status: 'running', doneCount: 1, totalCount: 2 }) }), {
            status: 200,
          });
        }
        return new Response(JSON.stringify({ job: makeJob({ status: 'done', doneCount: 2, totalCount: 2 }) }), {
          status: 200,
        });
      }
      if (url.startsWith('/api/translations?')) {
        const items =
          jobPollCount <= 1
            ? { [h1]: '第一段队列译文。' }
            : { [h1]: '第一段队列译文。', [h2]: '第二段 D1 缓存译文。' };
        return new Response(JSON.stringify({ items, promptVersion: 1 }), { status: 200 });
      }
      if (url === '/api/translations/batch') {
        batchCalled = true;
        return new Response(JSON.stringify({ translations: {}, failed: [], cached: [] }), { status: 200 });
      }
      if (url.startsWith('/api/translations/jobs/') && method === 'DELETE') {
        cancelCalled = true;
        return new Response(JSON.stringify({ job: makeJob({ status: 'cancelled' }) }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const html = `<p>${p1}</p><p>${p2}</p>`;
    const latestStats: { current: TranslationStats | null } = { current: null };

    const container = document.createElement('div');
    container.className = 'md-content';
    container.innerHTML = html;
    document.body.appendChild(container);
    const contentRefObj = { current: container };

    function Harness({ barOpen }: { barOpen: boolean }) {
      const { stats } = useBilingualTranslation({
        docPath: 'clips/test.md',
        renderedHtml: html,
        contentRef: contentRefObj,
        mode: 'bilingual',
        enabled: true,
        barOpen,
      });
      latestStats.current = stats;
      return null;
    }

    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);

    await act(async () => {
      root!.render(createElement(Harness, { barOpen: true }));
      await Promise.resolve();
      await Promise.resolve();
    });

    // Foreground batch must NOT have fired because an active background job was detected
    expect(batchCalled).toBe(false);
    expect(latestStats.current?.backgroundJob?.status).toBe('running');
    expect(latestStats.current?.done).toBe(1);

    // Hide tab -> timer pauses and advancing 10s does NOT trigger extra polls
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(jobPollCount).toBe(1);

    // Return to visible -> immediately polls once, receives done job, and hydrates h2 into DOM
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(jobPollCount).toBe(2);
    expect(latestStats.current?.backgroundJob?.status).toBe('done');
    expect(latestStats.current?.done).toBe(2);
    expect(container.textContent).toContain('第二段 D1 缓存译文。');

    // Closing bar / unmounting must NEVER call DELETE /api/translations/jobs/:id
    await act(async () => {
      root!.unmount();
      root = null;
    });
    expect(cancelCalled).toBe(false);
  });

  it('refreshes D1 cache when closing and reopening TranslationBar on the same document after background completes', async () => {
    const p1 = 'Paragraph one for reopen cache check.';
    const p2 = 'Paragraph two completed while bar closed.';
    const h1 = hashTranslationSource(p1);
    const h2 = hashTranslationSource(p2);

    let phase: 'running' | 'done' = 'running';
    let batchCalled = false;

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/translations/job?')) {
        return new Response(
          JSON.stringify({
            job:
              phase === 'running'
                ? makeJob({ status: 'running', doneCount: 1, totalCount: 2 })
                : makeJob({ status: 'done', doneCount: 2, totalCount: 2 }),
          }),
          { status: 200 },
        );
      }
      if (url.startsWith('/api/translations?')) {
        const items = phase === 'running' ? { [h1]: '第一段。' } : { [h1]: '第一段。', [h2]: '第二段闭条后完成。' };
        return new Response(JSON.stringify({ items, promptVersion: 1 }), { status: 200 });
      }
      if (url === '/api/translations/batch') {
        batchCalled = true;
        return new Response(JSON.stringify({ translations: {}, failed: [], cached: [] }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const html = `<p>${p1}</p><p>${p2}</p>`;
    const container = document.createElement('div');
    container.className = 'md-content';
    container.innerHTML = html;
    document.body.appendChild(container);
    const contentRefObj = { current: container };
    let latestStats: TranslationStats | null = null;

    function Harness({ barOpen, mode }: { barOpen: boolean; mode: 'original' | 'bilingual' }) {
      const { stats } = useBilingualTranslation({
        docPath: 'clips/test.md',
        renderedHtml: html,
        contentRef: contentRefObj,
        mode,
        enabled: true,
        barOpen,
      });
      latestStats = stats;
      return null;
    }

    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);

    // Open bar while running
    await act(async () => {
      root!.render(createElement(Harness, { barOpen: true, mode: 'bilingual' }));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(latestStats!.done).toBe(1);

    // Close bar, background finishes while closed
    await act(async () => {
      root!.render(createElement(Harness, { barOpen: false, mode: 'original' }));
      await Promise.resolve();
    });
    phase = 'done';

    // Reopen bar -> must refresh cache from D1 and show 2/2 without calling /api/translations/batch
    await act(async () => {
      root!.render(createElement(Harness, { barOpen: true, mode: 'bilingual' }));
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(batchCalled).toBe(false);
    expect(latestStats!.done).toBe(2);
    expect(container.textContent).toContain('第二段闭条后完成。');
  });

  it('starts background job, ignores stale response after doc switch, and cancels explicitly via cancelBackground', async () => {
    const p1 = 'Alpha English paragraph.';
    const p2 = 'Beta English paragraph.';
    const h1 = hashTranslationSource(p1);
    let postedBody: unknown = null;
    let deletedUrl: string | null = null;
    let resolveDelayedStart: ((res: Response) => void) | null = null;
    let delayStart = false;

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.startsWith('/api/translations/job?')) {
        return new Response(JSON.stringify({ job: null }), { status: 200 });
      }
      if (url.startsWith('/api/translations?')) {
        return new Response(JSON.stringify({ items: { [h1]: '阿尔法译文。' }, promptVersion: 1 }), { status: 200 });
      }
      if (url === '/api/translations/jobs' && method === 'POST') {
        postedBody = JSON.parse(String(init?.body ?? '{}'));
        if (delayStart) {
          return new Promise<Response>((resolve) => {
            resolveDelayedStart = resolve;
          });
        }
        return new Response(
          JSON.stringify({
            job: makeJob({ id: 'job-start-1', status: 'queued', totalCount: 1, doneCount: 0 }),
            created: true,
            alreadyCached: false,
          }),
          { status: 201 },
        );
      }
      if (url === '/api/translations/jobs/job-start-1' && method === 'DELETE') {
        deletedUrl = url;
        return new Response(JSON.stringify({ job: makeJob({ id: 'job-start-1', status: 'cancelled' }) }), {
          status: 200,
        });
      }
      if (url === '/api/translations/batch') {
        return new Response(JSON.stringify({ translations: {}, failed: [], cached: [] }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const html = `<p>${p1}</p><p>${p2}</p>`;
    const container = document.createElement('div');
    container.className = 'md-content';
    container.innerHTML = html;
    document.body.appendChild(container);
    const contentRefObj = { current: container };

    let apiHandle: { startBackground: () => Promise<void>; cancelBackground: () => Promise<void> } | null = null;
    let latestStats: TranslationStats | null = null;

    function Harness({ docPath }: { docPath: string }) {
      const res = useBilingualTranslation({
        docPath,
        renderedHtml: html,
        contentRef: contentRefObj,
        mode: 'original',
        enabled: true,
        barOpen: true,
      });
      apiHandle = { startBackground: res.startBackground, cancelBackground: res.cancelBackground };
      latestStats = res.stats;
      return null;
    }

    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);

    await act(async () => {
      root!.render(createElement(Harness, { docPath: 'clips/test.md' }));
      await Promise.resolve();
      await Promise.resolve();
    });

    await act(async () => {
      await apiHandle!.startBackground();
    });

    expect(postedBody).toMatchObject({
      docPath: 'clips/test.md',
      targetLang: 'zh',
      items: [{ text: p2, kind: 'paragraph' }],
    });
    expect(latestStats!.backgroundJob?.id).toBe('job-start-1');

    await act(async () => {
      await apiHandle!.cancelBackground();
    });

    expect(deletedUrl).toBe('/api/translations/jobs/job-start-1');
    expect(latestStats!.backgroundJob).toBeNull();

    // Start on doc A, immediately navigate to doc B before POST resolves -> doc B must stay clean
    delayStart = true;
    let inflightStart!: Promise<void>;
    await act(async () => {
      inflightStart = apiHandle!.startBackground();
      await Promise.resolve();
    });
    await act(async () => {
      root!.render(createElement(Harness, { docPath: 'clips/other.md' }));
      await Promise.resolve();
      await Promise.resolve();
    });
    resolveDelayedStart!(
      new Response(
        JSON.stringify({
          job: makeJob({ id: 'job-stale-docA', docPath: 'clips/test.md', status: 'queued', totalCount: 1 }),
          created: true,
          alreadyCached: false,
        }),
        { status: 201 },
      ),
    );
    await act(async () => {
      await inflightStart;
    });
    expect(latestStats!.backgroundJob).toBeNull();
    expect(latestStats!.jobSubmitting).toBe(false);
  });
});
