import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RefObject } from 'react';
import {
  isActiveTranslationJobStatus,
  MAX_TRANSLATION_JOB_ITEMS,
  TRANSLATION_TARGET_LANG,
  type TranslationJobSummary,
  type TranslationMode,
} from '../../shared/translation';
import { ApiRequestError } from '../api';
import {
  cancelBackgroundTranslation,
  deleteDocTranslations,
  fetchDocTranslations,
  fetchTranslationJob,
  startBackgroundTranslation,
  translateDocBatch,
} from '../translationApi';
import { TranslationQueueController, type TranslationStats } from './controller';
import { EMPTY_TRANSLATION_STATS, readPreferredTranslationMode, savePreferredTranslationMode } from './prefs';
import { clearTranslationDom, extractTranslatableSegments, type TranslatableSegment } from './segments';

export { EMPTY_TRANSLATION_STATS, readPreferredTranslationMode, savePreferredTranslationMode };

const JOB_POLL_INTERVAL_MS = 4000;

export interface UseBilingualTranslationOptions {
  docPath: string;
  renderedHtml: string;
  contentRef: RefObject<HTMLDivElement | null>;
  mode: TranslationMode;
  enabled: boolean;
  barOpen?: boolean;
  onStatsChange?: (stats: TranslationStats) => void;
  onUnauthorized?: () => void;
}

function isAbortError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && (error as { name?: string }).name === 'AbortError');
}

function classifyViewportSegments(scroller: HTMLElement | null, segments: TranslatableSegment[]): {
  visible: string[];
  prefetch: string[];
} {
  const visible: string[] = [];
  const prefetch: string[] = [];
  const viewTop = scroller ? scroller.getBoundingClientRect().top : 0;
  const viewBottom = scroller ? scroller.getBoundingClientRect().bottom : window.innerHeight || 800;

  for (const seg of segments) {
    const rect = seg.sourceEl.getBoundingClientRect();
    if (rect.height === 0 && rect.width === 0) continue;
    if (rect.bottom >= viewTop - 40 && rect.top <= viewBottom + 40) {
      visible.push(seg.id);
    } else if (rect.bottom >= viewTop - 250 && rect.top <= viewBottom + 800) {
      prefetch.push(seg.id);
    }
  }
  return { visible, prefetch };
}

export function useBilingualTranslation({
  docPath,
  renderedHtml,
  contentRef,
  mode,
  enabled,
  barOpen,
  onStatsChange,
  onUnauthorized,
}: UseBilingualTranslationOptions): {
  stats: TranslationStats;
  retranslate: () => Promise<void>;
  retryFailed: () => void;
  startBackground: () => Promise<void>;
  cancelBackground: () => Promise<void>;
} {
  const effectiveBarOpen = Boolean(barOpen || mode !== 'original');
  const [baseStats, setBaseStats] = useState<TranslationStats>(EMPTY_TRANSLATION_STATS);
  const [backgroundJob, setBackgroundJob] = useState<TranslationJobSummary | null>(null);
  const [dismissedJobId, setDismissedJobId] = useState<string | null>(null);
  const [jobSubmitting, setJobSubmitting] = useState(false);
  const [jobNotice, setJobNotice] = useState<string | null>(null);

  const controllerRef = useRef<TranslationQueueController | null>(null);
  const segmentsRef = useRef<TranslatableSegment[]>([]);
  const onStatsRef = useRef(onStatsChange);
  onStatsRef.current = onStatsChange;
  const onUnauthorizedRef = useRef(onUnauthorized);
  onUnauthorizedRef.current = onUnauthorized;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const backgroundJobRef = useRef<TranslationJobSummary | null>(backgroundJob);
  backgroundJobRef.current = backgroundJob;
  const lastSeenDoneRef = useRef(0);
  const lastSyncSinceRef = useRef<number | undefined>(undefined);
  const jobSubmittingRef = useRef(false);

  const visibleJob = useMemo(() => {
    if (!backgroundJob) return null;
    if (dismissedJobId && backgroundJob.id === dismissedJobId && !isActiveTranslationJobStatus(backgroundJob.status)) {
      return null;
    }
    return backgroundJob;
  }, [backgroundJob, dismissedJobId]);

  const stats = useMemo<TranslationStats>(
    () => ({
      ...baseStats,
      backgroundJob: visibleJob,
      jobSubmitting,
      jobNotice,
    }),
    [baseStats, visibleJob, jobSubmitting, jobNotice],
  );

  useEffect(() => {
    onStatsRef.current?.(stats);
  }, [stats]);

  // Rebuild segments & controller whenever docPath / renderedHtml / enabled changes.
  useEffect(() => {
    const container = contentRef.current;
    setBackgroundJob(null);
    setDismissedJobId(null);
    setJobSubmitting(false);
    jobSubmittingRef.current = false;
    setJobNotice(null);
    lastSeenDoneRef.current = 0;
    lastSyncSinceRef.current = undefined;

    if (!container || !enabled) {
      controllerRef.current?.dispose();
      controllerRef.current = null;
      segmentsRef.current = [];
      setBaseStats(EMPTY_TRANSLATION_STATS);
      return;
    }

    const segments = extractTranslatableSegments(container);
    segmentsRef.current = segments;

    const scroller = container.closest<HTMLElement>('.article-scroll');
    const getLiveViewport = () => {
      const snap = classifyViewportSegments(scroller, segments);
      if (snap.visible.length === 0 && snap.prefetch.length === 0 && segments.length > 0) {
        return { visible: segments.slice(0, 6).map((s) => s.id), prefetch: [] };
      }
      return snap;
    };

    const controller = new TranslationQueueController({
      docPath,
      container,
      segments,
      initialJobCheckPending: true,
      api: {
        fetchCache: fetchDocTranslations,
        translateBatch: translateDocBatch,
        deleteCache: deleteDocTranslations,
      },
      getViewportSegments: getLiveViewport,
      onStatsChange: (next) => setBaseStats(next),
      onUnauthorized: () => onUnauthorizedRef.current?.(),
      onBackgroundJobDetected: (job) => {
        // Keep lastSeenDoneRef below job.doneCount so the next poll immediately hydrates already-translated items.
        lastSeenDoneRef.current = -1;
        setDismissedJobId(null);
        setJobNotice(null);
        setBackgroundJob(job);
      },
      onForegroundProgress: () => {
        const current = backgroundJobRef.current;
        if (current && !isActiveTranslationJobStatus(current.status)) {
          setDismissedJobId(current.id);
        }
        setJobNotice(null);
      },
    });
    controllerRef.current = controller;
    setBaseStats(controller.getStats());

    const elToId = new Map<Element, string>();
    for (const seg of segments) elToId.set(seg.sourceEl, seg.id);

    let observer: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== 'undefined' && segments.length > 0) {
      observer = new IntersectionObserver(
        (entries) => {
          const viewTop = scroller ? scroller.getBoundingClientRect().top : 0;
          const viewBottom = scroller ? scroller.getBoundingClientRect().bottom : window.innerHeight || 800;
          const visibleIds: string[] = [];
          const prefetchIds: string[] = [];
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            const id = elToId.get(entry.target);
            if (!id) continue;
            const rect = entry.boundingClientRect;
            if (rect.bottom >= viewTop - 40 && rect.top <= viewBottom + 40) visibleIds.push(id);
            else prefetchIds.push(id);
          }
          if (visibleIds.length > 0) controller.markIntersecting(visibleIds, 'visible');
          if (prefetchIds.length > 0) controller.markIntersecting(prefetchIds, 'prefetch');
        },
        { root: scroller ?? null, rootMargin: '0px 0px 800px 0px', threshold: 0 },
      );
      for (const seg of segments) observer.observe(seg.sourceEl);
    }

    if (modeRef.current !== 'original') {
      void controller.setMode(modeRef.current);
    }

    return () => {
      observer?.disconnect();
      controller.dispose();
      controllerRef.current = null;
      segmentsRef.current = [];
      clearTranslationDom(container);
    };
  }, [docPath, renderedHtml, enabled, contentRef]);

  // Check background job status whenever the translation bar opens on a document.
  useEffect(() => {
    const controller = controllerRef.current;
    if (!controller || !enabled) return;

    if (!effectiveBarOpen) {
      controller.setInitialJobCheckPending(true);
      return;
    }

    let cancelled = false;
    const ac = new AbortController();
    controller.setInitialJobCheckPending(true);

    (async () => {
      try {
        const res = await fetchTranslationJob(docPath, ac.signal);
        if (cancelled) return;
        const job = res.job ?? null;
        const active = Boolean(job && isActiveTranslationJobStatus(job.status));
        const shouldRefreshCache = modeRef.current === 'original' || controller.getStats().cacheLoaded;

        if (shouldRefreshCache) {
          try {
            const cache = await fetchDocTranslations(docPath, ac.signal);
            if (cancelled) return;
            controller.mergeTranslations(cache.items);
            if (typeof cache.serverTime === 'number') lastSyncSinceRef.current = cache.serverTime;
          } catch (cacheErr: unknown) {
            if (cancelled || isAbortError(cacheErr)) return;
            if (cacheErr instanceof ApiRequestError && cacheErr.status === 401) {
              onUnauthorizedRef.current?.();
              return;
            }
          }
        }

        if (cancelled) return;
        if (active && job) {
          lastSeenDoneRef.current = job.doneCount;
          setDismissedJobId(null);
          setBackgroundJob(job);
          controller.setBackgroundActive(true);
          controller.setInitialJobCheckPending(false);
        } else {
          setJobNotice(null);
          setBackgroundJob(job);
          controller.setBackgroundActive(false);
          controller.setInitialJobCheckPending(false);
        }
      } catch (error: unknown) {
        if (cancelled || isAbortError(error)) return;
        if (error instanceof ApiRequestError && error.status === 401) {
          onUnauthorizedRef.current?.();
          return;
        }
        // Fail open so foreground translation still works if job status lookup fails.
        controller.setInitialJobCheckPending(false);
      }
    })();

    return () => {
      cancelled = true;
      ac.abort();
    };
  }, [docPath, renderedHtml, enabled, effectiveBarOpen]);

  // React to mode switches without rebuilding DOM or re-running Mermaid.
  useEffect(() => {
    const controller = controllerRef.current;
    if (!controller) return;
    void controller.setMode(mode);
  }, [mode]);

  // Low-frequency polling while an active background job is running and the translation bar is open.
  const activeJobId =
    enabled && effectiveBarOpen && backgroundJob && isActiveTranslationJobStatus(backgroundJob.status)
      ? backgroundJob.id
      : null;

  useEffect(() => {
    if (!activeJobId) return;
    const controller = controllerRef.current;
    if (!controller) return;

    let stopped = false;
    let timerId: number | null = null;
    let ac: AbortController | null = null;

    const clearTimer = () => {
      if (timerId !== null) {
        window.clearTimeout(timerId);
        timerId = null;
      }
    };

    const scheduleNext = () => {
      if (stopped) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      clearTimer();
      timerId = window.setTimeout(() => {
        timerId = null;
        void pollOnce();
      }, JOB_POLL_INTERVAL_MS);
    };

    const pollOnce = async () => {
      if (stopped) return;
      ac?.abort();
      const nextAc = new AbortController();
      ac = nextAc;
      try {
        const res = await fetchTranslationJob(docPath, nextAc.signal);
        if (stopped) return;
        const job = res.job ?? null;
        if (!job) {
          setJobNotice(null);
          setBackgroundJob(null);
          controller.setBackgroundActive(false);
          return;
        }
        const active = isActiveTranslationJobStatus(job.status);
        const progressAdvanced = job.doneCount > lastSeenDoneRef.current;
        if (progressAdvanced || !active) {
          try {
            const since = active ? lastSyncSinceRef.current : undefined;
            const cache = await fetchDocTranslations(docPath, nextAc.signal, since);
            if (!stopped) {
              controller.mergeTranslations(cache.items);
              if (typeof cache.serverTime === 'number') lastSyncSinceRef.current = cache.serverTime;
              lastSeenDoneRef.current = job.doneCount;
            }
          } catch (cacheErr: unknown) {
            if (!stopped && cacheErr instanceof ApiRequestError && cacheErr.status === 401) {
              onUnauthorizedRef.current?.();
              return;
            }
          }
        }
        if (stopped) return;
        if (!active) {
          setJobNotice(null);
        }
        setBackgroundJob(job);
        if (!active) {
          const snapshot = controller.getStats();
          controller.setBackgroundActive(false, { resumeForeground: snapshot.done < snapshot.total });
          return;
        }
        scheduleNext();
      } catch (error: unknown) {
        if (stopped || isAbortError(error)) return;
        if (error instanceof ApiRequestError && error.status === 401) {
          onUnauthorizedRef.current?.();
          return;
        }
        scheduleNext();
      }
    };

    const onVisibilityChange = () => {
      if (stopped) return;
      if (document.visibilityState === 'hidden') {
        clearTimer();
      } else {
        clearTimer();
        void pollOnce();
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }
    scheduleNext();

    return () => {
      stopped = true;
      clearTimer();
      ac?.abort();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
    };
  }, [activeJobId, docPath]);

  const retranslate = useCallback(async () => {
    setBackgroundJob(null);
    setDismissedJobId(null);
    setJobNotice(null);
    lastSeenDoneRef.current = 0;
    lastSyncSinceRef.current = undefined;
    controllerRef.current?.setBackgroundActive(false);
    await controllerRef.current?.retranslate();
  }, []);

  const retryFailed = useCallback(() => {
    setJobNotice(null);
    controllerRef.current?.retryFailed();
  }, []);

  const startBackground = useCallback(async () => {
    const controller = controllerRef.current;
    if (!controller || jobSubmittingRef.current) return;
    if (backgroundJobRef.current && isActiveTranslationJobStatus(backgroundJobRef.current.status)) return;

    const collected = controller.collectBackgroundItems(MAX_TRANSLATION_JOB_ITEMS);
    if (collected.items.length === 0) return;

    jobSubmittingRef.current = true;
    setJobSubmitting(true);
    setJobNotice(null);
    setDismissedJobId(null);
    // Immediately pause foreground batch pumping before submitting to avoid concurrent upstream AI calls.
    controller.setBackgroundActive(true);

    try {
      const res = await startBackgroundTranslation({
        docPath,
        targetLang: TRANSLATION_TARGET_LANG,
        items: collected.items,
      });
      if (controllerRef.current !== controller) return;
      if (res.alreadyCached) {
        const cache = await fetchDocTranslations(docPath);
        if (controllerRef.current !== controller) return;
        controller.mergeTranslations(cache.items);
        setBackgroundJob(null);
        controller.setBackgroundActive(false);
        return;
      }
      if (res.job) {
        lastSeenDoneRef.current = res.job.doneCount;
        setBackgroundJob(res.job);
        if (collected.truncated) {
          setJobNotice(`已提交前 ${collected.items.length} 段后台翻译`);
        }
        if (!isActiveTranslationJobStatus(res.job.status)) {
          controller.setBackgroundActive(false);
        }
      } else {
        controller.setBackgroundActive(false);
      }
    } catch (error: unknown) {
      if (controllerRef.current !== controller) return;
      controller.setBackgroundActive(false);
      if (error instanceof ApiRequestError && error.status === 401) {
        onUnauthorizedRef.current?.();
        return;
      }
      setJobNotice(error instanceof Error && error.message ? error.message : '启动后台翻译失败');
    } finally {
      if (controllerRef.current === controller) {
        jobSubmittingRef.current = false;
        setJobSubmitting(false);
      }
    }
  }, [docPath]);

  const cancelBackground = useCallback(async () => {
    const controller = controllerRef.current;
    const current = backgroundJobRef.current;
    if (!controller || !current || !isActiveTranslationJobStatus(current.status) || jobSubmittingRef.current) return;

    jobSubmittingRef.current = true;
    setJobSubmitting(true);
    setJobNotice(null);

    try {
      await cancelBackgroundTranslation(current.id);
      if (controllerRef.current !== controller) return;
      setBackgroundJob(null);
      setDismissedJobId(null);
      controller.setBackgroundActive(false, { resumeForeground: true });
    } catch (error: unknown) {
      if (controllerRef.current !== controller) return;
      if (error instanceof ApiRequestError && error.status === 401) {
        onUnauthorizedRef.current?.();
        return;
      }
      setJobNotice(error instanceof Error && error.message ? error.message : '取消后台翻译失败');
    } finally {
      if (controllerRef.current === controller) {
        jobSubmittingRef.current = false;
        setJobSubmitting(false);
      }
    }
  }, []);

  return { stats, retranslate, retryFailed, startBackground, cancelBackground };
}
