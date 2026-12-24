import type { ProgressEntry, ProgressKind } from '../shared/types';

export const START_FRACTION = 0.05;

export function baseIndexFor(kind: ProgressKind): number {
  return kind === 'pdf' ? 1 : 0;
}

/** A record only counts as "started" when it moved past the top of the document. */
export function isProgressStarted(entry: Pick<ProgressEntry, 'kind' | 'index' | 'fraction'>): boolean {
  return entry.index > baseIndexFor(entry.kind) || entry.fraction >= START_FRACTION;
}

export interface BlockMetric {
  anchor: string;
  top: number;
  height: number;
}

export interface AnchorMeasurement {
  index: number;
  anchor: string;
  fraction: number;
}

/**
 * Pure anchor math: picks the block crossed by the reference line and the
 * fraction inside it. Gaps fall back to the previous block at fraction 1.
 */
export function computeAnchorFromMetrics(blocks: BlockMetric[], lineY: number): AnchorMeasurement {
  if (blocks.length === 0) return { index: 0, anchor: 'block-0', fraction: 0 };
  const first = blocks[0]!;
  if (lineY < first.top) return { index: 0, anchor: first.anchor, fraction: 0 };

  let candidateIndex = 0;
  for (let i = 0; i < blocks.length; i += 1) {
    if (blocks[i]!.top <= lineY) candidateIndex = i;
    else break;
  }
  const block = blocks[candidateIndex]!;
  const height = Math.max(1, block.height);
  const fraction = Math.min(1, Math.max(0, (lineY - block.top) / height));
  const rounded = Math.round(fraction * 100) / 100;
  return { index: candidateIndex, anchor: block.anchor, fraction: rounded };
}

/** Resolves the block to scroll to: anchor first, clamped block index as fallback. */
export function resolveAnchorIndex(blocks: Array<{ anchor: string }>, entry: Pick<ProgressEntry, 'anchor' | 'index'>): number {
  if (blocks.length === 0) return -1;
  const exact = blocks.findIndex((block) => block.anchor === entry.anchor);
  if (exact >= 0) return exact;
  return Math.min(blocks.length - 1, Math.max(0, entry.index));
}

/** Tags the direct children of a rendered Markdown container with stable block anchors, ignoring translation siblings. */
export function tagBlocks(container: HTMLElement): void {
  const seen = new Set<string>();
  let index = 0;
  for (const child of Array.from(container.children)) {
    if (!(child instanceof HTMLElement)) continue;
    if (child.hasAttribute('data-bilingual-tr')) continue;
    const headingId = /^H[1-6]$/.test(child.tagName) ? child.id : '';
    let anchor = headingId ? `h:${headingId}` : `block-${index}`;
    if (anchor.length > 120) anchor = anchor.slice(0, 120);
    while (seen.has(anchor)) anchor = `${anchor.slice(0, 110)}~${index}`;
    seen.add(anchor);
    child.setAttribute('data-block-id', anchor);
    index += 1;
  }
}

export function progressPercent(entry: Pick<ProgressEntry, 'kind' | 'index' | 'fraction' | 'total'>): number {
  const total = Math.max(1, entry.total || 1);
  const position = entry.kind === 'pdf' ? Math.max(0, entry.index - 1) + entry.fraction : entry.index + entry.fraction;
  return Math.min(100, Math.max(0, Math.round((position / total) * 100)));
}

export function progressText(entry: Pick<ProgressEntry, 'kind' | 'index' | 'fraction' | 'total'>): string {
  if (entry.kind === 'pdf') {
    const total = entry.total > 0 ? ` / ${entry.total}` : '';
    return `第 ${entry.index}${total} 页`;
  }
  const percent = progressPercent(entry);
  if (percent >= 100) return '已读完';
  return `已读 ${percent}%`;
}

export function singleMetaLabel(
  entry: Pick<ProgressEntry, 'kind' | 'index' | 'fraction' | 'total'> | null | undefined,
  sizeLabel: string,
): string {
  if (!entry || !isProgressStarted(entry)) return `单篇文档 · ${sizeLabel}`;
  return `单篇文档 · ${progressText(entry)}`;
}

export function formatRelativeTime(timestamp: number, now: number): string {
  const diff = Math.max(0, now - timestamp);
  const minute = 60_000;
  const hour = 3_600_000;
  const day = 86_400_000;
  if (diff < minute) return '刚刚';
  if (diff < hour) return `${Math.floor(diff / minute)} 分钟前`;
  if (diff < day) return `${Math.floor(diff / hour)} 小时前`;
  if (diff < 30 * day) return `${Math.floor(diff / day)} 天前`;
  const date = new Date(timestamp);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function isDirectChildDoc(path: string, folderPrefix: string): boolean {
  if (!folderPrefix.endsWith('/')) return false;
  if (!path.startsWith(folderPrefix)) return false;
  const rest = path.slice(folderPrefix.length);
  return rest.length > 0 && !rest.includes('/');
}

/** Matches direct or nested docs inside a book folder while ignoring hidden dot-segments (e.g. `.assets/`). */
export function isBookDescendantDoc(path: string, folderPrefix: string): boolean {
  if (!folderPrefix.endsWith('/')) return false;
  if (!path.startsWith(folderPrefix)) return false;
  const rest = path.slice(folderPrefix.length);
  if (!rest) return false;
  return rest.split('/').every((segment) => segment.length > 0 && !segment.startsWith('.'));
}

export interface FolderProgress {
  started: number;
  last: ProgressEntry;
}

/** Aggregates progress records of direct and nested documents inside one folder book. */
export function folderProgress(
  entries: ProgressEntry[],
  folderPrefix: string,
  _totalDocs?: number,
  _now?: number,
): FolderProgress | null {
  let started = 0;
  let last: ProgressEntry | null = null;
  for (const entry of entries) {
    if (!isBookDescendantDoc(entry.path, folderPrefix)) continue;
    if (!isProgressStarted(entry)) continue;
    started += 1;
    if (!last || entry.updatedAt > last.updatedAt) last = entry;
  }
  return last ? { started, last } : null;
}

export function folderMetaLabel(
  progress: FolderProgress | null,
  totalDocs: number,
  now: number,
  hasSubfolders = false,
): string | null {
  if (!progress) return null;
  const relative = formatRelativeTime(progress.last.updatedAt, now);
  const timeText = relative === '刚刚' ? '刚刚' : `上次 ${relative}`;
  if (hasSubfolders) {
    return `已读 ${progress.started} 篇 · ${timeText}`;
  }
  const total = Math.max(totalDocs, progress.started);
  return `已读 ${progress.started} / ${total} 篇 · ${timeText}`;
}

/** Picks the newest started document inside a folder book (direct or nested) to resume. */
export function selectResumeDoc(entries: ProgressEntry[], folderPrefix: string): string | null {
  const progress = folderProgress(entries, folderPrefix);
  return progress ? progress.last.path : null;
}

export interface ProgressMeasurement {
  kind: ProgressKind;
  anchor: string;
  index: number;
  fraction: number;
  total: number;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, Math.round(value * 100) / 100));
}

export function geometryTarget(element: HTMLElement): HTMLElement {
  if (element.getAttribute('data-tr-orig-hidden') === '1') {
    const next = element.nextElementSibling;
    if (next instanceof HTMLElement && next.hasAttribute('data-bilingual-tr') && !next.hidden) {
      return next;
    }
  }
  return element;
}

function isAtScrollBottom(scroller: HTMLElement): boolean {
  const maxScroll = scroller.scrollHeight - scroller.clientHeight;
  return maxScroll > 0 && maxScroll - scroller.scrollTop <= 16;
}

function relativeMetrics(scroller: HTMLElement, elements: HTMLElement[], anchorFor: (el: HTMLElement, i: number) => string): BlockMetric[] {
  const scrollerTop = scroller.getBoundingClientRect().top;
  return elements.map((element, i) => {
    const rect = geometryTarget(element).getBoundingClientRect();
    return { anchor: anchorFor(element, i), top: rect.top - scrollerTop, height: Math.max(1, rect.height) };
  });
}

function lineOffsetFor(scroller: HTMLElement): number {
  const height = scroller.clientHeight || 800;
  return Math.min(80, height * 0.1);
}

/** Measures the current reading position in the scroll container for any supported viewer kind. */
export function measureScroller(scroller: HTMLElement, kind: ProgressKind): ProgressMeasurement {
  if (kind === 'pdf') {
    const pages = Array.from(scroller.querySelectorAll<HTMLElement>('[data-pdf-page]'));
    const metrics = relativeMetrics(scroller, pages, (el, i) => `page-${el.dataset.pdfPage ?? i + 1}`);
    if (metrics.length === 0) return { kind, anchor: 'pdf', index: 1, fraction: 0, total: 0 };
    if (isAtScrollBottom(scroller)) {
      const lastPage = pages[pages.length - 1];
      const lastNumber = Number(lastPage?.dataset.pdfPage ?? pages.length);
      return { kind, anchor: 'pdf', index: lastNumber, fraction: 1, total: pages.length };
    }
    const found = computeAnchorFromMetrics(metrics, lineOffsetFor(scroller));
    const pageEl = pages[found.index];
    const pageNumber = Number(pageEl?.dataset.pdfPage ?? found.index + 1);
    return { kind, anchor: 'pdf', index: pageNumber, fraction: found.fraction, total: pages.length };
  }

  if (kind === 'text') {
    const maxScroll = scroller.scrollHeight - scroller.clientHeight;
    const fraction = maxScroll > 0 ? clamp01(scroller.scrollTop / maxScroll) : 0;
    return { kind, anchor: 'text', index: 0, fraction, total: 1 };
  }

  const content = scroller.querySelector<HTMLElement>('.md-content');
  if (!content) return { kind, anchor: 'block-0', index: 0, fraction: 0, total: 0 };
  tagBlocks(content);
  const blocks = Array.from(content.children).filter(
    (child): child is HTMLElement => child instanceof HTMLElement && !child.hasAttribute('data-bilingual-tr'),
  );
  const metrics = relativeMetrics(scroller, blocks, (el, i) => el.getAttribute('data-block-id') ?? `block-${i}`);
  if (metrics.length === 0) return { kind, anchor: 'block-0', index: 0, fraction: 0, total: 0 };
  if (isAtScrollBottom(scroller)) {
    const lastIndex = metrics.length - 1;
    return { kind, anchor: metrics[lastIndex]!.anchor, index: lastIndex, fraction: 1, total: metrics.length };
  }
  const found = computeAnchorFromMetrics(metrics, lineOffsetFor(scroller));
  return { kind, anchor: found.anchor, index: found.index, fraction: found.fraction, total: metrics.length };
}

/** Scrolls the container to a saved reading position. Returns false when there is nothing to restore. */
export function restoreScroller(scroller: HTMLElement, kind: ProgressKind, entry: ProgressEntry): boolean {
  if (kind === 'pdf') {
    const pages = Array.from(scroller.querySelectorAll<HTMLElement>('[data-pdf-page]'));
    if (pages.length === 0) return false;
    let target = pages.find((el) => Number(el.dataset.pdfPage) === entry.index);
    if (!target) {
      const fallback = Math.min(pages.length, Math.max(1, entry.index)) - 1;
      target = pages[fallback];
    }
    if (!target) return false;
    const scrollerTop = scroller.getBoundingClientRect().top;
    const rect = target.getBoundingClientRect();
    const blockTop = scroller.scrollTop + (rect.top - scrollerTop);
    const offset = lineOffsetFor(scroller);
    const targetScroll = blockTop - offset + clamp01(entry.fraction) * Math.max(1, rect.height);
    scroller.scrollTop = Math.max(0, targetScroll);
    return true;
  }

  if (kind === 'text') {
    const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    if (maxScroll === 0) return false;
    scroller.scrollTop = clamp01(entry.fraction) * maxScroll;
    return true;
  }

  const content = scroller.querySelector<HTMLElement>('.md-content');
  if (!content) return false;
  tagBlocks(content);
  const blocks = Array.from(content.children).filter(
    (child): child is HTMLElement => child instanceof HTMLElement && !child.hasAttribute('data-bilingual-tr'),
  );
  const metrics = relativeMetrics(scroller, blocks, (el, i) => el.getAttribute('data-block-id') ?? `block-${i}`);
  const index = resolveAnchorIndex(metrics, entry);
  if (index < 0) return false;
  const block = metrics[index]!;
  const offset = lineOffsetFor(scroller);
  const targetScroll = scroller.scrollTop + (block.top - offset) + clamp01(entry.fraction) * block.height;
  scroller.scrollTop = Math.max(0, targetScroll);
  return true;
}

export function detectDeviceLabel(): string {
  if (typeof navigator === 'undefined') return 'Web';
  const ua = navigator.userAgent;
  const os = /iPhone|iPad|iPod/.test(ua)
    ? 'iOS'
    : /Android/.test(ua)
      ? 'Android'
      : /Mac OS X|Macintosh/.test(ua)
        ? 'macOS'
        : /Windows/.test(ua)
          ? 'Windows'
          : /Linux/.test(ua)
            ? 'Linux'
            : 'Web';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Chrome\//.test(ua) && !/Chromium/.test(ua)
      ? 'Chrome'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Safari\//.test(ua)
          ? 'Safari'
          : 'Browser';
  return `${browser} · ${os}`;
}

export function getDeviceLabel(): string {
  return `${detectDeviceLabel()} · ${getDeviceId().slice(0, 6)}`;
}

export function getDeviceId(): string {
  const key = 'any-reader:device';
  try {
    const stored = window.localStorage.getItem(key);
    if (stored) return stored;
    const fresh =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `d-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
    window.localStorage.setItem(key, fresh);
    return fresh;
  } catch {
    return 'unknown';
  }
}
