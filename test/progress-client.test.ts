// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import {
  computeAnchorFromMetrics,
  folderMetaLabel,
  folderProgress,
  formatRelativeTime,
  isProgressStarted,
  measureScroller,
  progressPercent,
  progressText,
  resolveAnchorIndex,
  selectResumeDoc,
  singleMetaLabel,
  tagBlocks,
} from '../src/client/progress';
import { useReadingProgress } from '../src/client/useReadingProgress';
import type { ProgressEntry } from '../src/shared/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

const entry = (over: Partial<ProgressEntry> = {}): ProgressEntry => ({
  path: 'book/01.md',
  kind: 'markdown',
  anchor: 'block-3',
  index: 3,
  fraction: 0.5,
  total: 10,
  updatedAt: 1_700_000_000_000,
  device: 'Test',
  ...over,
});

describe('computeAnchorFromMetrics', () => {
  const blocks = [
    { anchor: 'block-0', top: 0, height: 100 },
    { anchor: 'block-1', top: 100, height: 200 },
    { anchor: 'block-2', top: 300, height: 100 },
  ];

  it('returns the block under the line and the fraction inside it', () => {
    expect(computeAnchorFromMetrics(blocks, 150)).toEqual({ index: 1, anchor: 'block-1', fraction: 0.25 });
    expect(computeAnchorFromMetrics(blocks, 380)).toEqual({ index: 2, anchor: 'block-2', fraction: 0.8 });
  });

  it('clamps before the first block and past the last block', () => {
    expect(computeAnchorFromMetrics(blocks, -20)).toEqual({ index: 0, anchor: 'block-0', fraction: 0 });
    expect(computeAnchorFromMetrics(blocks, 500)).toEqual({ index: 2, anchor: 'block-2', fraction: 1 });
  });

  it('falls back to the previous block when the line sits in a gap', () => {
    const spaced = [
      { anchor: 'a', top: 0, height: 50 },
      { anchor: 'b', top: 120, height: 50 },
    ];
    expect(computeAnchorFromMetrics(spaced, 80)).toEqual({ index: 0, anchor: 'a', fraction: 1 });
  });

  it('returns a zero state for an empty block list', () => {
    expect(computeAnchorFromMetrics([], 80)).toEqual({ index: 0, anchor: 'block-0', fraction: 0 });
  });
});

describe('resolveAnchorIndex', () => {
  const blocks = [{ anchor: 'h:first' }, { anchor: 'block-1' }, { anchor: 'block-2' }];
  it('matches anchors first and falls back to a clamped index', () => {
    expect(resolveAnchorIndex(blocks, entry({ anchor: 'block-2', index: 9 }))).toBe(2);
    expect(resolveAnchorIndex(blocks, entry({ anchor: 'gone', index: 1 }))).toBe(1);
    expect(resolveAnchorIndex(blocks, entry({ anchor: 'gone', index: 99 }))).toBe(2);
    expect(resolveAnchorIndex([], entry())).toBe(-1);
  });
});

describe('tagBlocks', () => {
  it('uses heading ids for heading anchors and block indexes elsewhere', () => {
    const container = document.createElement('div');
    container.innerHTML = '<h2 id="第一代">标题</h2><p>段落</p><h2 id="第二代">标题二</h2><ul><li>x</li></ul>';
    tagBlocks(container);
    const ids = Array.from(container.children).map((el) => el.getAttribute('data-block-id'));
    expect(ids).toEqual(['h:第一代', 'block-1', 'h:第二代', 'block-3']);
  });
});

describe('started predicate and labels', () => {
  it('treats top-of-document records as not started', () => {
    expect(isProgressStarted(entry({ index: 0, fraction: 0.04 }))).toBe(false);
    expect(isProgressStarted(entry({ index: 0, fraction: 0.05 }))).toBe(true);
    expect(isProgressStarted(entry({ index: 1, fraction: 0 }))).toBe(true);
    expect(isProgressStarted(entry({ kind: 'pdf', index: 1, fraction: 0.04 }))).toBe(false);
    expect(isProgressStarted(entry({ kind: 'pdf', index: 1, fraction: 0.05 }))).toBe(true);
    expect(isProgressStarted(entry({ kind: 'pdf', index: 2, fraction: 0 }))).toBe(true);
  });

  it('computes percentages and texts for markdown, text and pdf', () => {
    expect(progressPercent(entry({ index: 3, fraction: 0.5, total: 10 }))).toBe(35);
    expect(progressText(entry({ index: 3, fraction: 0.5, total: 10 }))).toBe('已读 35%');
    expect(progressText(entry({ index: 9, fraction: 1, total: 10 }))).toBe('已读完');
    expect(progressText(entry({ kind: 'pdf', index: 3, fraction: 0, total: 12 }))).toBe('第 3 / 12 页');
    expect(progressPercent(entry({ kind: 'text', index: 0, fraction: 0.4, total: 1 }))).toBe(40);
  });

  it('builds single-doc labels with a size fallback when untouched', () => {
    expect(singleMetaLabel(null, '962 B')).toBe('单篇文档 · 962 B');
    expect(singleMetaLabel(entry({ index: 0, fraction: 0 }), '962 B')).toBe('单篇文档 · 962 B');
    expect(singleMetaLabel(entry(), '962 B')).toBe('单篇文档 · 已读 35%');
    expect(singleMetaLabel(entry({ kind: 'pdf', index: 3, fraction: 0, total: 12 }), '1 MB')).toBe('单篇文档 · 第 3 / 12 页');
  });

  it('formats relative times in Chinese', () => {
    const now = 1_700_000_000_000;
    expect(formatRelativeTime(now - 20_000, now)).toBe('刚刚');
    expect(formatRelativeTime(now - 5 * 60_000, now)).toBe('5 分钟前');
    expect(formatRelativeTime(now - 3 * 3_600_000, now)).toBe('3 小时前');
    expect(formatRelativeTime(now - 4 * 86_400_000, now)).toBe('4 天前');
    expect(formatRelativeTime(now - 45 * 86_400_000, now)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe('folder progress aggregation', () => {
  const entries = [
    entry({ path: 'book/01.md', index: 2, fraction: 0, updatedAt: 100 }),
    entry({ path: 'book/02.md', index: 0, fraction: 0.5, updatedAt: 300 }),
    entry({ path: 'book/03.md', index: 0, fraction: 0.01, updatedAt: 400 }),
    entry({ path: 'book/sub/04.md', index: 5, fraction: 0, updatedAt: 500 }),
    entry({ path: 'book/.assets/hidden.md', index: 5, fraction: 0, updatedAt: 800 }),
    entry({ path: 'other/01.md', index: 5, fraction: 0, updatedAt: 900 }),
  ];

  it('aggregates direct and nested docs of the folder while ignoring hidden paths', () => {
    const progress = folderProgress(entries, 'book/', 51, 400);
    expect(progress).not.toBeNull();
    expect(progress!.started).toBe(3);
    expect(progress!.last?.path).toBe('book/sub/04.md');
    expect(folderMetaLabel(progress, 51, 500)).toBe('已读 3 / 51 篇 · 刚刚');
    expect(folderMetaLabel(progress, 0, 500, true)).toBe('已读 3 篇 · 刚刚');
  });

  it('returns null when nothing has been started in the folder', () => {
    expect(folderProgress(entries.filter((e) => e.path.startsWith('other/')), 'book/', 51, 400)).toBeNull();
    expect(folderMetaLabel(null, 51, 400)).toBeNull();
  });

  it('selects the newest started nested or direct doc for resume', () => {
    expect(selectResumeDoc(entries, 'book/')).toBe('book/sub/04.md');
    expect(selectResumeDoc(entries, 'empty/')).toBeNull();
  });
});

describe('bottom-of-scroll completion measurement', () => {
  it('marks markdown as 100% completed when scrolled to the bottom even if top reference line sits on an earlier block', () => {
    const scroller = document.createElement('div');
    scroller.innerHTML = '<div class="md-content"><p>p0</p><p>p1</p><p>p2</p><p>p3</p></div>';
    document.body.appendChild(scroller);
    Object.defineProperty(scroller, 'clientHeight', { value: 600, configurable: true });
    Object.defineProperty(scroller, 'scrollHeight', { value: 1200, configurable: true });
    Object.defineProperty(scroller, 'scrollTop', { value: 595, configurable: true });
    scroller.getBoundingClientRect = () => ({ top: 0, bottom: 600, left: 0, right: 800, width: 800, height: 600, x: 0, y: 0, toJSON: () => ({}) });
    const blocks = Array.from(scroller.querySelectorAll('.md-content > p'));
    blocks.forEach((el, idx) => {
      el.getBoundingClientRect = () => ({
        top: idx * 300 - 595,
        bottom: (idx + 1) * 300 - 595,
        left: 0,
        right: 800,
        width: 800,
        height: 300,
        x: 0,
        y: idx * 300 - 595,
        toJSON: () => ({}),
      });
    });

    const m = measureScroller(scroller, 'markdown');
    expect(m.index).toBe(3);
    expect(m.fraction).toBe(1);
    expect(progressPercent(m)).toBe(100);
    expect(progressText(m)).toBe('已读完');
  });

  it('marks pdf as 100% completed when scrolled to the bottom', () => {
    const scroller = document.createElement('div');
    scroller.innerHTML = '<div data-pdf-page="1"></div><div data-pdf-page="2"></div><div data-pdf-page="3"></div>';
    document.body.appendChild(scroller);
    Object.defineProperty(scroller, 'clientHeight', { value: 800, configurable: true });
    Object.defineProperty(scroller, 'scrollHeight', { value: 2400, configurable: true });
    Object.defineProperty(scroller, 'scrollTop', { value: 1600, configurable: true });
    scroller.getBoundingClientRect = () => ({ top: 0, bottom: 800, left: 0, right: 800, width: 800, height: 800, x: 0, y: 0, toJSON: () => ({}) });
    const pages = Array.from(scroller.querySelectorAll('[data-pdf-page]'));
    pages.forEach((el, idx) => {
      el.getBoundingClientRect = () => ({
        top: idx * 800 - 1600,
        bottom: (idx + 1) * 800 - 1600,
        left: 0,
        right: 800,
        width: 800,
        height: 800,
        x: 0,
        y: idx * 800 - 1600,
        toJSON: () => ({}),
      });
    });

    const m = measureScroller(scroller, 'pdf');
    expect(m.index).toBe(3);
    expect(m.fraction).toBe(1);
    expect(progressPercent(m)).toBe(100);
  });
});

describe('useReadingProgress', () => {
  it('flushes last measured progress on unmount even if scroller.scrollTop collapses to 0 during teardown', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('/api/progress') && (!init?.method || init.method === 'GET')) {
        return new Response(JSON.stringify({ progress: null }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true, updatedAt: Date.now() }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const scroller = document.createElement('div');
    scroller.className = 'article-scroll';
    scroller.innerHTML = '<div class="md-content"><p>p0</p><p>p1</p><p>p2</p></div>';
    document.body.appendChild(scroller);

    let scrollTopVal = 0;
    Object.defineProperty(scroller, 'clientHeight', { value: 400, configurable: true });
    Object.defineProperty(scroller, 'scrollHeight', { value: 1200, configurable: true });
    Object.defineProperty(scroller, 'scrollTop', {
      get: () => scrollTopVal,
      set: (v: number) => {
        scrollTopVal = v;
      },
      configurable: true,
    });
    scroller.getBoundingClientRect = () => ({ top: 0, bottom: 400, left: 0, right: 800, width: 800, height: 400, x: 0, y: 0, toJSON: () => ({}) });
    const blocks = Array.from(scroller.querySelectorAll('.md-content > p'));
    blocks.forEach((el, idx) => {
      el.getBoundingClientRect = () => ({
        top: idx * 400 - scrollTopVal,
        bottom: (idx + 1) * 400 - scrollTopVal,
        left: 0,
        right: 800,
        width: 800,
        height: 400,
        x: 0,
        y: idx * 400 - scrollTopVal,
        toJSON: () => ({}),
      });
    });

    const noop = () => {};
    function Harness({ docPath, suppressRestore = false }: { docPath: string | null; suppressRestore?: boolean }) {
      useReadingProgress({ docPath, kind: 'markdown', ready: true, hasHash: false, suppressRestore, onUnauthorized: noop });
      return null;
    }

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(createElement(Harness, { docPath: 'book/ch1.md' }));
    });

    // User scrolls down, then immediately unmounts before 800ms debounce while DOM collapses scrollTop to 0.
    scrollTopVal = 450;
    await act(async () => {
      scroller.dispatchEvent(new Event('scroll'));
    });
    // Simulate DOM collapse right before cleanup runs.
    scroller.innerHTML = '<div class="doc-state">loading</div>';
    scrollTopVal = 0;

    await act(async () => {
      root.unmount();
    });

    const putCalls = fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT');
    expect(putCalls.length).toBe(1);
    const body = JSON.parse(String(putCalls[0]![1]?.body)) as { path: string; index: number };
    expect(body.path).toBe('book/ch1.md');
    expect(body.index).toBe(1);
  });

  it('skips initial restore when suppressRestore is true', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          progress: entry({ path: 'book/ch1.md', anchor: 'block-2', index: 2, fraction: 0.5, total: 3 }),
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const scroller = document.createElement('div');
    scroller.className = 'article-scroll';
    scroller.innerHTML = '<div class="md-content"><p>p0</p><p>p1</p><p>p2</p></div>';
    document.body.appendChild(scroller);
    let scrollTopVal = 0;
    Object.defineProperty(scroller, 'clientHeight', { value: 400, configurable: true });
    Object.defineProperty(scroller, 'scrollHeight', { value: 1200, configurable: true });
    Object.defineProperty(scroller, 'scrollTop', {
      get: () => scrollTopVal,
      set: (v: number) => {
        scrollTopVal = v;
      },
      configurable: true,
    });

    const noop = () => {};
    let notice = false;
    function Harness() {
      const state = useReadingProgress({
        docPath: 'book/ch1.md',
        kind: 'markdown',
        ready: true,
        hasHash: false,
        suppressRestore: true,
        onUnauthorized: noop,
      });
      notice = state.restoredNotice;
      return null;
    }

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(createElement(Harness));
    });
    expect(scrollTopVal).toBe(0);
    expect(notice).toBe(false);
    await act(async () => {
      root.unmount();
    });
  });
});
