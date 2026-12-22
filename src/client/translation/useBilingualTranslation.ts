import { useCallback, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { ActiveTranslationMode, TranslationMode } from '../../shared/translation';
import { deleteDocTranslations, fetchDocTranslations, translateDocBatch } from '../translationApi';
import { TranslationQueueController, type TranslationStats } from './controller';
import { clearTranslationDom, extractTranslatableSegments, type TranslatableSegment } from './segments';

const ACTIVE_MODE_KEY = 'any-reader:tr-active-mode';

export function readPreferredTranslationMode(): ActiveTranslationMode {
  try {
    const raw = window.localStorage.getItem(ACTIVE_MODE_KEY);
    if (raw === 'translated' || raw === 'bilingual') return raw;
  } catch {
    // ignore unavailable storage
  }
  return 'bilingual';
}

export function savePreferredTranslationMode(mode: ActiveTranslationMode): void {
  try {
    window.localStorage.setItem(ACTIVE_MODE_KEY, mode);
  } catch {
    // ignore unavailable storage
  }
}

export const EMPTY_TRANSLATION_STATS: TranslationStats = {
  total: 0,
  done: 0,
  loading: 0,
  failed: 0,
  busy: false,
  cacheLoaded: false,
  error: null,
};

export interface UseBilingualTranslationOptions {
  docPath: string;
  renderedHtml: string;
  contentRef: RefObject<HTMLDivElement | null>;
  mode: TranslationMode;
  enabled: boolean;
  onStatsChange?: (stats: TranslationStats) => void;
  onUnauthorized?: () => void;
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
  onStatsChange,
  onUnauthorized,
}: UseBilingualTranslationOptions): {
  stats: TranslationStats;
  retranslate: () => Promise<void>;
} {
  const [stats, setStats] = useState<TranslationStats>(EMPTY_TRANSLATION_STATS);
  const controllerRef = useRef<TranslationQueueController | null>(null);
  const segmentsRef = useRef<TranslatableSegment[]>([]);
  const onStatsRef = useRef(onStatsChange);
  onStatsRef.current = onStatsChange;
  const onUnauthorizedRef = useRef(onUnauthorized);
  onUnauthorizedRef.current = onUnauthorized;
  const modeRef = useRef(mode);
  modeRef.current = mode;

  // Rebuild segments & controller whenever docPath / renderedHtml / enabled changes.
  useEffect(() => {
    const container = contentRef.current;
    if (!container || !enabled) {
      controllerRef.current?.dispose();
      controllerRef.current = null;
      segmentsRef.current = [];
      setStats(EMPTY_TRANSLATION_STATS);
      onStatsRef.current?.(EMPTY_TRANSLATION_STATS);
      return;
    }

    const segments = extractTranslatableSegments(container);
    segmentsRef.current = segments;

    const handleStats = (next: TranslationStats) => {
      setStats(next);
      onStatsRef.current?.(next);
    };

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
      api: {
        fetchCache: fetchDocTranslations,
        translateBatch: translateDocBatch,
        deleteCache: deleteDocTranslations,
      },
      getViewportSegments: getLiveViewport,
      onStatsChange: handleStats,
      onUnauthorized: () => onUnauthorizedRef.current?.(),
    });
    controllerRef.current = controller;
    handleStats(controller.getStats());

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
        { root: scroller ?? null, rootMargin: '250px 0px 800px 0px', threshold: 0 },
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

  // React to mode switches without rebuilding DOM or re-running Mermaid.
  useEffect(() => {
    const controller = controllerRef.current;
    if (!controller) return;
    void controller.setMode(mode);
  }, [mode]);

  const retranslate = useCallback(async () => {
    await controllerRef.current?.retranslate();
  }, []);

  return { stats, retranslate };
}
