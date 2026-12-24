import { useCallback, useEffect, useRef, useState } from 'react';
import type { ProgressEntry, ProgressKind } from '../shared/types';
import { ApiRequestError, deleteProgress, fetchProgress, saveProgress } from './api';
import { getDeviceLabel, isProgressStarted, measureScroller, restoreScroller } from './progress';

export type TrackableKind = ProgressKind | 'image' | 'unsupported';

export interface UseReadingProgressOptions {
  docPath: string | null;
  kind: TrackableKind | null;
  ready: boolean;
  hasHash: boolean;
  suppressRestore?: boolean;
  onUnauthorized: () => void;
}

interface SavedSnapshot {
  anchor: string;
  index: number;
  fraction: number;
  total: number;
}

function snapshotFromEntry(entry: Pick<ProgressEntry, 'anchor' | 'index' | 'fraction' | 'total'>): SavedSnapshot {
  return { anchor: entry.anchor, index: entry.index, fraction: entry.fraction, total: entry.total };
}

export function useReadingProgress({
  docPath,
  kind,
  ready,
  hasHash,
  suppressRestore = false,
  onUnauthorized,
}: UseReadingProgressOptions) {
  const [restoredNotice, setRestoredNotice] = useState(false);
  const lastSavedRef = useRef<SavedSnapshot | null>(null);
  const userInteractedRef = useRef(false);

  useEffect(() => {
    if (!restoredNotice) return;
    const timer = window.setTimeout(() => setRestoredNotice(false), 6000);
    return () => window.clearTimeout(timer);
  }, [restoredNotice]);

  useEffect(() => {
    if (!docPath || !ready || !kind || kind === 'unsupported' || kind === 'image') {
      lastSavedRef.current = null;
      setRestoredNotice(false);
      return;
    }
    const trackKind: ProgressKind = kind;
    const scroller = document.querySelector<HTMLElement>('.article-scroll');
    if (!scroller) return;

    let cancelled = false;
    let timer: number | null = null;
    let lastCurrent: (SavedSnapshot & { kind: ProgressKind }) | null = null;
    let lastScrollTop = 0;
    const cleanups: Array<() => void> = [];
    lastSavedRef.current = null;
    setRestoredNotice(false);

    const measure = () => {
      const m = measureScroller(scroller, trackKind);
      if (m.total > 0) {
        lastCurrent = m;
        if (scroller.scrollHeight > scroller.clientHeight) {
          lastScrollTop = scroller.scrollTop;
        }
      }
      return m;
    };

    const flush = (keepalive = false) => {
      if (!lastCurrent) return;
      // Reading at the very top never creates or overwrites progress.
      if (lastScrollTop <= 24) return;
      const m = lastCurrent;
      if (!isProgressStarted({ kind: m.kind, index: m.index, fraction: m.fraction })) return;
      const prev = lastSavedRef.current;
      if (
        prev &&
        prev.anchor === m.anchor &&
        prev.index === m.index &&
        prev.total === m.total &&
        Math.abs(prev.fraction - m.fraction) < 0.01
      ) {
        return;
      }
      lastSavedRef.current = snapshotFromEntry(m);
      void saveProgress(
        {
          path: docPath,
          kind: m.kind,
          anchor: m.anchor,
          index: m.index,
          fraction: m.fraction,
          total: m.total,
          device: getDeviceLabel(),
        },
        { keepalive },
      ).catch((error: unknown) => {
        if (error instanceof ApiRequestError && error.status === 401) {
          onUnauthorized();
          return;
        }
        lastSavedRef.current = prev;
      });
    };

    const schedule = () => {
      if (timer !== null) return;
      timer = window.setTimeout(() => {
        timer = null;
        measure();
        flush();
      }, 800);
    };

    const onScroll = () => {
      measure();
      schedule();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        measure();
        flush(true);
      }
    };
    const onPageHide = () => {
      measure();
      flush(true);
    };
    userInteractedRef.current = false;
    const markInteracted = () => {
      userInteractedRef.current = true;
    };

    const finishSetup = (entry: ProgressEntry | null) => {
      if (cancelled) return;
      if (entry && !hasHash && !suppressRestore && isProgressStarted(entry)) {
        const ok = restoreScroller(scroller, trackKind, entry);
        if (ok) {
          lastSavedRef.current = snapshotFromEntry(entry);
          setRestoredNotice(true);
          const recorrect = () => {
            if (!cancelled && !userInteractedRef.current) restoreScroller(scroller, trackKind, entry);
          };
          const timerA = window.setTimeout(recorrect, 600);
          const timerB = window.setTimeout(recorrect, 1600);
          cleanups.push(() => window.clearTimeout(timerA));
          cleanups.push(() => window.clearTimeout(timerB));
          for (const img of Array.from(scroller.querySelectorAll('img'))) {
            if (!img.complete) {
              img.addEventListener('load', recorrect, { once: true });
              cleanups.push(() => img.removeEventListener('load', recorrect));
            }
          }
        }
      }
      scroller.addEventListener('scroll', onScroll, { passive: true });
      window.addEventListener('pagehide', onPageHide);
      scroller.addEventListener('wheel', markInteracted, { passive: true });
      scroller.addEventListener('touchmove', markInteracted, { passive: true });
      scroller.addEventListener('pointerdown', markInteracted, { passive: true });
      scroller.addEventListener('keydown', markInteracted);
      document.addEventListener('visibilitychange', onVisibility);
      cleanups.push(() => scroller.removeEventListener('scroll', onScroll));
      cleanups.push(() => window.removeEventListener('pagehide', onPageHide));
      cleanups.push(() => scroller.removeEventListener('wheel', markInteracted));
      cleanups.push(() => scroller.removeEventListener('touchmove', markInteracted));
      cleanups.push(() => scroller.removeEventListener('pointerdown', markInteracted));
      cleanups.push(() => scroller.removeEventListener('keydown', markInteracted));
      cleanups.push(() => document.removeEventListener('visibilitychange', onVisibility));
    };

    fetchProgress(docPath)
      .then((response) => finishSetup(response.progress))
      .catch((error: unknown) => {
        if (cancelled) return;
        if (error instanceof ApiRequestError && error.status === 401) {
          onUnauthorized();
          return;
        }
        finishSetup(null);
      });

    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
      if (scroller.scrollHeight > scroller.clientHeight && scroller.scrollTop > 0) {
        measure();
      }
      flush(true);
      for (const cleanup of cleanups) cleanup();
    };
  }, [docPath, kind, ready, hasHash, suppressRestore, onUnauthorized]);

  const dismissNotice = useCallback(() => setRestoredNotice(false), []);

  const resetToTop = useCallback(() => {
    const scroller = document.querySelector<HTMLElement>('.article-scroll');
    userInteractedRef.current = true;
    scroller?.scrollTo({ top: 0, behavior: 'auto' });
    setRestoredNotice(false);
    lastSavedRef.current = null;
    if (docPath) {
      void deleteProgress(docPath).catch((error: unknown) => {
        if (error instanceof ApiRequestError && error.status === 401) onUnauthorized();
      });
    }
  }, [docPath, onUnauthorized]);

  return { restoredNotice, dismissNotice, resetToTop };
}
