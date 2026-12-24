import {
  CLIENT_BATCH_MAX_CHARS,
  CLIENT_BATCH_MAX_ITEMS,
  MAX_TRANSLATE_ITEM_CHARS,
  MAX_TRANSLATION_JOB_BODY_BYTES,
  MAX_TRANSLATION_JOB_ITEMS,
  TRANSLATION_TARGET_LANG,
  type TranslateBatchItemInput,
  type TranslateBatchRequest,
  type TranslateBatchResponse,
  type TranslationJobSummary,
  type TranslationMode,
  type TranslationsGetResponse,
} from '../../shared/translation';
import { ApiRequestError } from '../api';
import { geometryTarget } from '../progress';
import { BackgroundJobActiveError } from '../translationApi';
import {
  renderSegmentTranslation,
  setTranslationDisplayMode,
  type SegmentRenderState,
  type TranslatableSegment,
} from './segments';

export type QueuePriorityTier = 'visible' | 'prefetch';

export interface TranslationApiClient {
  fetchCache: (docPath: string, signal?: AbortSignal) => Promise<TranslationsGetResponse>;
  translateBatch: (body: TranslateBatchRequest, signal: AbortSignal) => Promise<TranslateBatchResponse>;
  deleteCache: (docPath: string, signal?: AbortSignal) => Promise<void>;
}

export interface TranslationStats {
  total: number;
  done: number;
  loading: number;
  failed: number;
  busy: boolean;
  cacheLoaded: boolean;
  error: string | null;
  backgroundJob?: TranslationJobSummary | null;
  jobSubmitting?: boolean;
  jobNotice?: string | null;
}

export interface TranslationControllerOptions {
  docPath: string;
  container: HTMLElement;
  segments: TranslatableSegment[];
  api: TranslationApiClient;
  initialJobCheckPending?: boolean;
  getViewportSegments?: () => { visible: string[]; prefetch: string[] };
  onStatsChange?: (stats: TranslationStats) => void;
  onUnauthorized?: () => void;
  onBackgroundJobDetected?: (job: TranslationJobSummary) => void;
  onForegroundProgress?: () => void;
}

function captureScrollAnchor(container: HTMLElement): {
  scroller: HTMLElement;
  el: HTMLElement;
  offsetTop: number;
} | null {
  const scroller = container.closest<HTMLElement>('.article-scroll');
  if (!scroller || scroller.scrollTop <= 0) return null;
  const scrollerTop = scroller.getBoundingClientRect().top;
  const blocks = Array.from(container.querySelectorAll<HTMLElement>('[data-block-id]'));
  for (const el of blocks) {
    const rect = geometryTarget(el).getBoundingClientRect();
    if (rect.height <= 0) continue;
    if (rect.bottom > scrollerTop + 8) {
      return { scroller, el, offsetTop: rect.top - scrollerTop };
    }
  }
  return null;
}

function restoreScrollAnchor(anchor: { scroller: HTMLElement; el: HTMLElement; offsetTop: number } | null): void {
  if (!anchor || !anchor.el.isConnected) return;
  const scrollerTop = anchor.scroller.getBoundingClientRect().top;
  const afterOffset = geometryTarget(anchor.el).getBoundingClientRect().top - scrollerTop;
  const delta = afterOffset - anchor.offsetTop;
  if (Math.abs(delta) >= 2) {
    anchor.scroller.scrollTop = Math.max(0, anchor.scroller.scrollTop + delta);
  }
}

function isAbortError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && (error as { name?: string }).name === 'AbortError');
}

export class TranslationQueueController {
  private readonly docPath: string;
  private readonly container: HTMLElement;
  private readonly segments: TranslatableSegment[];
  private readonly segmentById = new Map<string, TranslatableSegment>();
  private readonly segmentsByHash = new Map<string, TranslatableSegment[]>();
  private readonly segmentOrder = new Map<string, number>();
  private readonly api: TranslationApiClient;
  private readonly getViewportSegments?: () => { visible: string[]; prefetch: string[] };
  private readonly onStatsChange?: (stats: TranslationStats) => void;
  private readonly onUnauthorized?: () => void;
  private readonly onBackgroundJobDetected?: (job: TranslationJobSummary) => void;
  private readonly onForegroundProgress?: () => void;

  private mode: TranslationMode = 'original';
  private cacheLoaded = false;
  private cachePromise: Promise<void> | null = null;
  private deletePromise: Promise<void> | null = null;
  private readonly states = new Map<string, SegmentRenderState>();
  private readonly pendingTier = new Map<string, QueuePriorityTier>();
  private readonly lastSeenTier = new Map<string, QueuePriorityTier>();

  private inFlight: AbortController | null = null;
  private inFlightKind: 'cache' | 'delete' | 'batch' | null = null;
  private backgroundActive = false;
  private initialJobCheckPending = false;
  private pumpScheduled = false;
  private disposed = false;
  private generation = 0;
  private lastError: string | null = null;
  private idleResolvers: Array<() => void> = [];

  constructor(options: TranslationControllerOptions) {
    this.docPath = options.docPath;
    this.container = options.container;
    this.segments = options.segments;
    this.api = options.api;
    this.initialJobCheckPending = Boolean(options.initialJobCheckPending);
    this.getViewportSegments = options.getViewportSegments;
    this.onStatsChange = options.onStatsChange;
    this.onUnauthorized = options.onUnauthorized;
    this.onBackgroundJobDetected = options.onBackgroundJobDetected;
    this.onForegroundProgress = options.onForegroundProgress;

    options.segments.forEach((seg, index) => {
      this.segmentById.set(seg.id, seg);
      this.segmentOrder.set(seg.id, index);
      const list = this.segmentsByHash.get(seg.hash);
      if (list) list.push(seg);
      else this.segmentsByHash.set(seg.hash, [seg]);
      this.states.set(seg.id, { status: 'idle' });
    });
  }

  getStats(): TranslationStats {
    let done = 0;
    let loading = 0;
    let failed = 0;
    for (const seg of this.segments) {
      const status = this.states.get(seg.id)?.status ?? 'idle';
      if (status === 'done') done += 1;
      else if (status === 'loading') loading += 1;
      else if (status === 'error') failed += 1;
    }
    return {
      total: this.segments.length,
      done,
      loading,
      failed,
      busy: this.inFlight !== null || this.pendingTier.size > 0 || this.cachePromise !== null || this.deletePromise !== null,
      cacheLoaded: this.cacheLoaded,
      error: this.lastError,
    };
  }

  private emitStats(): void {
    this.onStatsChange?.(this.getStats());
    if (!this.inFlight && !this.pumpScheduled && this.pendingTier.size === 0 && !this.cachePromise && !this.deletePromise) {
      const resolvers = this.idleResolvers;
      this.idleResolvers = [];
      for (const resolve of resolvers) resolve();
    }
  }

  waitForIdle(): Promise<void> {
    if (!this.inFlight && !this.pumpScheduled && this.pendingTier.size === 0 && !this.cachePromise && !this.deletePromise) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.idleResolvers.push(resolve);
    });
  }

  private applySegmentState(segment: TranslatableSegment, state: SegmentRenderState, retryable = true): void {
    const scroller = this.mode !== 'original' ? this.container.closest<HTMLElement>('.article-scroll') : null;
    const scrollerTop = scroller ? scroller.getBoundingClientRect().top : 0;
    const sourceRect = scroller ? geometryTarget(segment.sourceEl).getBoundingClientRect() : null;
    const isAboveViewport = Boolean(
      scroller && scroller.scrollTop > 0 && sourceRect && sourceRect.height > 0 && sourceRect.bottom < scrollerTop,
    );
    const beforeHostHeight = isAboveViewport ? segment.hostEl.getBoundingClientRect().height : 0;

    this.states.set(segment.id, state);
    renderSegmentTranslation(segment, state, this.mode, retryable ? (seg) => this.retrySegment(seg) : undefined);

    if (isAboveViewport && scroller) {
      const afterHostHeight = segment.hostEl.getBoundingClientRect().height;
      const delta = afterHostHeight - beforeHostHeight;
      if (Math.abs(delta) >= 1) {
        scroller.scrollTop = Math.max(0, scroller.scrollTop + delta);
      }
    }
  }

  private abortInFlight(): void {
    this.generation += 1;
    this.cachePromise = null;
    this.deletePromise = null;
    if (this.inFlight) {
      this.inFlight.abort();
      this.inFlight = null;
      this.inFlightKind = null;
    }
    for (const seg of this.segments) {
      if (this.states.get(seg.id)?.status === 'loading') {
        this.applySegmentState(seg, { status: 'idle' });
      }
    }
    this.pendingTier.clear();
  }

  private abortInFlightBatchOnly(): void {
    if (this.inFlight && this.inFlightKind === 'batch') {
      this.inFlight.abort();
      this.inFlight = null;
      this.inFlightKind = null;
    }
    for (const seg of this.segments) {
      if (this.states.get(seg.id)?.status === 'loading') {
        this.applySegmentState(seg, { status: 'idle' });
      }
    }
    this.pendingTier.clear();
  }

  setInitialJobCheckPending(pending: boolean): void {
    if (this.disposed) return;
    this.initialJobCheckPending = pending;
    if (!pending && !this.backgroundActive && this.mode !== 'original' && this.cacheLoaded) {
      this.enqueueLiveViewport();
      this.schedulePump();
    }
    this.emitStats();
  }

  setBackgroundActive(active: boolean, options: { resumeForeground?: boolean } = {}): void {
    if (this.disposed) return;
    this.backgroundActive = active;
    if (active) {
      this.abortInFlightBatchOnly();
      this.emitStats();
      return;
    }
    if (options.resumeForeground && !this.initialJobCheckPending && this.mode !== 'original' && this.cacheLoaded) {
      this.enqueueLiveViewport();
      this.schedulePump();
    }
    this.emitStats();
  }

  mergeTranslations(items: Record<string, string>): void {
    if (this.disposed) return;
    this.cacheLoaded = true;
    for (const [hash, translated] of Object.entries(items ?? {})) {
      const matching = this.segmentsByHash.get(hash);
      if (!matching) continue;
      for (const seg of matching) {
        if ((this.states.get(seg.id)?.status ?? 'idle') === 'done') continue;
        this.applySegmentState(seg, { status: 'done', translated });
        this.pendingTier.delete(seg.id);
      }
    }
    this.emitStats();
  }

  collectBackgroundItems(
    maxItems = MAX_TRANSLATION_JOB_ITEMS,
    maxBytes = MAX_TRANSLATION_JOB_BODY_BYTES - 8192,
  ): {
    items: TranslateBatchItemInput[];
    truncated: boolean;
    totalMissing: number;
  } {
    const snap = this.getViewportSegments ? this.getViewportSegments() : { visible: [], prefetch: [] };
    const visibleSet = new Set(snap.visible);
    let pivot = 0;
    if (visibleSet.size > 0) {
      let minOrder = Number.POSITIVE_INFINITY;
      for (const id of visibleSet) {
        const order = this.segmentOrder.get(id);
        if (order !== undefined && order < minOrder) minOrder = order;
      }
      if (Number.isFinite(minOrder)) pivot = minOrder;
    }

    const candidates = this.segments
      .map((seg, order) => {
        const bucket = visibleSet.has(seg.id) ? 0 : order >= pivot ? 1 : 2;
        return { seg, order, bucket };
      })
      .filter(({ seg }) => {
        const status = this.states.get(seg.id)?.status ?? 'idle';
        return status !== 'done' && seg.sourceText.length > 0 && seg.sourceText.length <= MAX_TRANSLATE_ITEM_CHARS;
      });

    candidates.sort((a, b) => (a.bucket !== b.bucket ? a.bucket - b.bucket : a.order - b.order));

    const seenHashes = new Set<string>();
    const deduped: TranslateBatchItemInput[] = [];
    for (const { seg } of candidates) {
      if (seenHashes.has(seg.hash)) continue;
      seenHashes.add(seg.hash);
      deduped.push({ hash: seg.hash, text: seg.sourceText, kind: seg.kind });
    }

    const encoder = new TextEncoder();
    const selected: TranslateBatchItemInput[] = [];
    let usedBytes = 0;
    for (const item of deduped) {
      if (selected.length >= maxItems) break;
      const entryBytes = encoder.encode(JSON.stringify(item)).byteLength + 1;
      if (selected.length > 0 && usedBytes + entryBytes > maxBytes) break;
      selected.push(item);
      usedBytes += entryBytes;
    }

    return {
      items: selected,
      truncated: selected.length < deduped.length,
      totalMissing: deduped.length,
    };
  }

  private enqueueLiveViewport(): void {
    if (this.getViewportSegments) {
      const snap = this.getViewportSegments();
      for (const id of snap.prefetch) {
        if ((this.states.get(id)?.status ?? 'idle') === 'idle') this.pendingTier.set(id, 'prefetch');
      }
      for (const id of snap.visible) {
        if ((this.states.get(id)?.status ?? 'idle') === 'idle') this.pendingTier.set(id, 'visible');
      }
      return;
    }
    for (const [id, tier] of this.lastSeenTier) {
      if ((this.states.get(id)?.status ?? 'idle') === 'idle') this.pendingTier.set(id, tier);
    }
  }

  private async ensureCacheLoaded(): Promise<void> {
    if (this.cacheLoaded || this.disposed) return;
    if (this.deletePromise) {
      await this.deletePromise;
      return;
    }
    if (this.cachePromise) return this.cachePromise;
    const gen = this.generation;
    const ac = new AbortController();
    this.inFlight = ac;
    this.inFlightKind = 'cache';
    this.lastError = null;
    this.emitStats();

    let promise: Promise<void> | null = null;
    promise = (async () => {
      try {
        const res = await this.api.fetchCache(this.docPath, ac.signal);
        if (this.disposed || this.generation !== gen) return;
        this.cacheLoaded = true;
        for (const [hash, translated] of Object.entries(res.items ?? {})) {
          const matching = this.segmentsByHash.get(hash);
          if (!matching) continue;
          for (const seg of matching) {
            this.applySegmentState(seg, { status: 'done', translated });
            this.pendingTier.delete(seg.id);
          }
        }
      } catch (error: unknown) {
        if (this.disposed || isAbortError(error) || this.generation !== gen) return;
        if (error instanceof ApiRequestError && error.status === 401) {
          this.onUnauthorized?.();
          return;
        }
        // Cache read failure shouldn't block live translation; proceed cleanly.
        this.cacheLoaded = true;
      } finally {
        if (this.inFlight === ac) {
          this.inFlight = null;
          this.inFlightKind = null;
        }
        if (this.cachePromise === promise) this.cachePromise = null;
        this.emitStats();
      }
    })();

    this.cachePromise = promise;
    await promise;
  }

  async setMode(nextMode: TranslationMode): Promise<void> {
    if (this.disposed) return;
    const anchor = captureScrollAnchor(this.container);
    this.mode = nextMode;

    if (nextMode === 'original') {
      this.abortInFlight();
      setTranslationDisplayMode(this.container, this.segments, 'original');
      restoreScrollAnchor(anchor);
      this.emitStats();
      return;
    }

    setTranslationDisplayMode(this.container, this.segments, nextMode);
    for (const seg of this.segments) {
      const state = this.states.get(seg.id);
      if (state?.status === 'done' && seg.hostEl.childNodes.length === 0) {
        renderSegmentTranslation(seg, state, nextMode, (s) => this.retrySegment(s));
      }
    }
    restoreScrollAnchor(anchor);
    if (this.deletePromise) {
      await this.deletePromise;
      if (this.disposed || this.mode === 'original') return;
    } else {
      await this.ensureCacheLoaded();
      if (this.disposed || this.mode === 'original') return;
    }

    this.enqueueLiveViewport();
    this.schedulePump();
    this.emitStats();
  }

  markIntersecting(segmentIds: string[], tier: QueuePriorityTier): void {
    if (this.disposed || this.mode === 'original') return;
    let added = false;
    for (const id of segmentIds) {
      if (!this.segmentById.has(id)) continue;
      const existingLast = this.lastSeenTier.get(id);
      if (!existingLast || tier === 'visible') this.lastSeenTier.set(id, tier);

      const status = this.states.get(id)?.status ?? 'idle';
      if (status !== 'idle') continue;
      const existingPending = this.pendingTier.get(id);
      if (!existingPending || tier === 'visible') {
        this.pendingTier.set(id, tier);
        added = true;
      }
    }
    if (added) {
      this.schedulePump();
    }
  }

  retrySegment(segment: TranslatableSegment): void {
    if (this.disposed || this.mode === 'original' || this.backgroundActive) return;
    this.lastError = null;
    this.onForegroundProgress?.();
    this.applySegmentState(segment, { status: 'idle' });
    this.pendingTier.set(segment.id, 'visible');
    this.schedulePump();
    this.emitStats();
  }

  retryFailed(): void {
    if (this.disposed || this.mode === 'original' || this.backgroundActive) return;
    let queued = 0;
    for (const seg of this.segments) {
      if (this.states.get(seg.id)?.status !== 'error') continue;
      if (seg.sourceText.length > MAX_TRANSLATE_ITEM_CHARS) continue;
      this.applySegmentState(seg, { status: 'idle' });
      this.pendingTier.set(seg.id, 'visible');
      queued += 1;
    }
    if (queued > 0) {
      this.lastError = null;
      this.onForegroundProgress?.();
      this.schedulePump();
      this.emitStats();
    }
  }

  async retranslate(): Promise<void> {
    if (this.disposed) return;
    this.abortInFlight();
    // Mark cacheLoaded upfront so concurrent setMode() calls await deletePromise instead of racing a stale GET.
    this.cacheLoaded = true;
    this.lastError = null;
    const gen = this.generation;
    const ac = new AbortController();
    this.inFlight = ac;
    this.inFlightKind = 'delete';

    let delPromise: Promise<void> | null = null;
    delPromise = (async () => {
      try {
        await this.api.deleteCache(this.docPath, ac.signal);
      } catch (error: unknown) {
        if (this.disposed || isAbortError(error) || this.generation !== gen) return;
        if (error instanceof ApiRequestError && error.status === 401) {
          this.onUnauthorized?.();
          return;
        }
        this.lastError = error instanceof Error ? error.message : '清空缓存失败';
        return;
      } finally {
        if (this.inFlight === ac) {
          this.inFlight = null;
          this.inFlightKind = null;
        }
        if (this.deletePromise === delPromise) this.deletePromise = null;
      }

      if (this.disposed || this.generation !== gen) return;

      for (const seg of this.segments) {
        this.applySegmentState(seg, { status: 'idle' });
      }

      if (this.mode !== 'original') {
        this.enqueueLiveViewport();
        this.schedulePump();
      }
    })();

    this.deletePromise = delPromise;
    this.emitStats();
    await delPromise;
    this.emitStats();
  }

  private schedulePump(): void {
    if (
      this.pumpScheduled ||
      this.disposed ||
      this.mode === 'original' ||
      this.backgroundActive ||
      this.initialJobCheckPending
    ) {
      return;
    }
    this.pumpScheduled = true;
    queueMicrotask(() => {
      this.pumpScheduled = false;
      void this.pump();
    });
  }

  private pickNextBatch(): TranslatableSegment[] {
    const candidates = Array.from(this.pendingTier.entries())
      .map(([id, tier]) => ({ seg: this.segmentById.get(id), tier, order: this.segmentOrder.get(id) ?? 0 }))
      .filter((entry): entry is { seg: TranslatableSegment; tier: QueuePriorityTier; order: number } => Boolean(entry.seg))
      .filter((entry) => (this.states.get(entry.seg.id)?.status ?? 'idle') === 'idle');

    candidates.sort((a, b) => {
      if (a.tier !== b.tier) return a.tier === 'visible' ? -1 : 1;
      return a.order - b.order;
    });

    const chosen: TranslatableSegment[] = [];
    const seenHashes = new Set<string>();
    let totalChars = 0;

    for (const { seg } of candidates) {
      if (seg.sourceText.length > MAX_TRANSLATE_ITEM_CHARS) {
        this.pendingTier.delete(seg.id);
        this.applySegmentState(seg, { status: 'error', error: '该段超过单段翻译字数上限' }, false);
        continue;
      }
      if (seenHashes.has(seg.hash)) {
        this.pendingTier.delete(seg.id);
        continue;
      }
      const len = seg.sourceText.length;
      if (chosen.length >= CLIENT_BATCH_MAX_ITEMS) break;
      if (chosen.length > 0 && totalChars + len > CLIENT_BATCH_MAX_CHARS) break;
      chosen.push(seg);
      seenHashes.add(seg.hash);
      totalChars += len;
      this.pendingTier.delete(seg.id);
    }

    return chosen;
  }

  private async pump(): Promise<void> {
    if (
      this.disposed ||
      this.mode === 'original' ||
      this.backgroundActive ||
      this.initialJobCheckPending ||
      this.inFlight ||
      this.cachePromise ||
      this.deletePromise
    ) {
      return;
    }
    if (this.pendingTier.size === 0) {
      this.emitStats();
      return;
    }

    const batch = this.pickNextBatch();
    if (batch.length === 0) {
      this.emitStats();
      return;
    }

    const gen = this.generation;
    const ac = new AbortController();
    this.inFlight = ac;
    this.inFlightKind = 'batch';
    this.lastError = null;

    // Mark every segment sharing a hash in this batch as loading.
    const batchHashes = batch.map((s) => s.hash);
    const affectedSegments: TranslatableSegment[] = [];
    for (const hash of batchHashes) {
      for (const seg of this.segmentsByHash.get(hash) ?? []) {
        if ((this.states.get(seg.id)?.status ?? 'idle') !== 'done') {
          affectedSegments.push(seg);
          this.applySegmentState(seg, { status: 'loading' });
        }
      }
    }
    this.emitStats();

    try {
      const res = await this.api.translateBatch(
        {
          docPath: this.docPath,
          targetLang: TRANSLATION_TARGET_LANG,
          items: batch.map((seg) => ({ hash: seg.hash, text: seg.sourceText, kind: seg.kind })),
        },
        ac.signal,
      );

      if (this.disposed || this.generation !== gen) return;

      let anySucceeded = false;
      for (const seg of affectedSegments) {
        const translated = res.translations?.[seg.hash];
        if (translated) {
          anySucceeded = true;
          this.applySegmentState(seg, { status: 'done', translated });
        } else {
          this.applySegmentState(seg, { status: 'error', error: '该段翻译失败' });
        }
      }
      if (anySucceeded) this.onForegroundProgress?.();
    } catch (error: unknown) {
      if (this.disposed || isAbortError(error) || this.generation !== gen) return;
      if (error instanceof BackgroundJobActiveError) {
        for (const seg of affectedSegments) {
          if (this.states.get(seg.id)?.status === 'loading') {
            this.applySegmentState(seg, { status: 'idle' });
          }
        }
        this.backgroundActive = true;
        this.pendingTier.clear();
        this.onBackgroundJobDetected?.(error.job);
        return;
      }
      if (error instanceof ApiRequestError && error.status === 401) {
        for (const seg of affectedSegments) this.applySegmentState(seg, { status: 'idle' });
        this.onUnauthorized?.();
        return;
      }
      const message = error instanceof Error && error.message ? error.message : '翻译失败';
      this.lastError = message;
      for (const seg of affectedSegments) {
        this.applySegmentState(seg, { status: 'error', error: message });
      }
    } finally {
      if (this.inFlight === ac) {
        this.inFlight = null;
        this.inFlightKind = null;
      }
      this.emitStats();
      if (
        !this.disposed &&
        (this.mode as TranslationMode) !== 'original' &&
        !this.backgroundActive &&
        !this.initialJobCheckPending &&
        this.pendingTier.size > 0
      ) {
        this.schedulePump();
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    this.abortInFlight();
    this.emitStats();
  }
}
