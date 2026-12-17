// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  computeAnchorFromMetrics,
  folderMetaLabel,
  folderProgress,
  formatRelativeTime,
  isProgressStarted,
  progressPercent,
  progressText,
  resolveAnchorIndex,
  selectResumeDoc,
  singleMetaLabel,
  tagBlocks,
} from '../src/client/progress';
import type { ProgressEntry } from '../src/shared/types';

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
    entry({ path: 'other/01.md', index: 5, fraction: 0, updatedAt: 900 }),
  ];

  it('aggregates only direct child docs of the folder', () => {
    const progress = folderProgress(entries, 'book/', 51, 400);
    expect(progress).not.toBeNull();
    expect(progress!.started).toBe(2);
    expect(progress!.last?.path).toBe('book/02.md');
    expect(folderMetaLabel(progress, 51, 400)).toBe('已读 2 / 51 篇 · 刚刚');
  });

  it('returns null when nothing has been started in the folder', () => {
    expect(folderProgress(entries.filter((e) => e.path.startsWith('other/')), 'book/', 51, 400)).toBeNull();
    expect(folderMetaLabel(null, 51, 400)).toBeNull();
  });

  it('selects the newest started direct child doc for resume', () => {
    expect(selectResumeDoc(entries, 'book/')).toBe('book/02.md');
    expect(selectResumeDoc(entries, 'empty/')).toBeNull();
  });
});
