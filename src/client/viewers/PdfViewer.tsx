import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Download, Image as ImageIcon, Minus, Plus, RotateCcw, Search, X } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, MouseEvent, RefObject } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { Annotation } from '../../shared/types';
import { applyAnnotationHighlights } from '../annotations/highlight';
import { clampZoom, computeFitScale, pageDisplaySize, topVisiblePage, type PageDimensions } from '../pdf/layout';
import { resolvePdfOutline, type PdfOutlineItem } from '../pdf/outline';
import {
  applySearchHighlights,
  cycleMatchIndex,
  findMatchesInPage,
  type PdfTextMatch,
  type SearchHighlightRange,
} from '../pdf/search';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

export interface PdfInfo {
  total: number;
  current: number;
}

export interface PdfController {
  gotoPage: (page: number) => void;
}

export interface PdfAskPageInput {
  page: number;
  imageDataUrl: string;
  pageText: string;
}

export interface PdfViewerProps {
  docPath: string;
  annotations?: Annotation[];
  onAnnotationClick?: (annotation: Annotation, element: HTMLElement) => void;
  aiEnabled?: boolean;
  onAskPage?: (input: PdfAskPageInput) => void;
  onReady?: () => void;
  onInfo?: (info: PdfInfo) => void;
  onOutline?: (outline: PdfOutlineItem[]) => void;
  onController?: (controller: PdfController | null) => void;
}

const EMPTY_HIGHLIGHTS: SearchHighlightRange[] = [];
const EMPTY_ANNOTATIONS: Annotation[] = [];

function findScroller(): HTMLElement | null {
  return document.querySelector<HTMLElement>('.article-scroll');
}

function scrollToPageNumber(scroller: HTMLElement, page: number): void {
  const element = scroller.querySelector<HTMLElement>(`[data-pdf-page="${page}"]`);
  if (!element) return;
  const top = scroller.scrollTop + element.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 8;
  scroller.scrollTop = Math.max(0, top);
}

interface PdfPageContentProps {
  pdf: PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  highlights: SearchHighlightRange[];
  annotations: Annotation[];
  onDimensions: (pageNumber: number, dims: PageDimensions) => void;
}

function PdfPageContent({ pdf, pageNumber, scale, highlights, annotations, onDimensions }: PdfPageContentProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);
  const highlightsRef = useRef(highlights);
  highlightsRef.current = highlights;
  const annotationsRef = useRef(annotations);
  annotationsRef.current = annotations;
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let renderTask: { cancel: () => void; promise: Promise<void> } | null = null;
    let textLayer: InstanceType<typeof pdfjsLib.TextLayer> | null = null;
    setFailed(false);
    const layerDiv = textLayerRef.current;
    if (layerDiv) layerDiv.replaceChildren();

    void (async () => {
      try {
        const page = await pdf.getPage(pageNumber);
        if (cancelled) return;
        const natural = page.getViewport({ scale: 1 });
        onDimensions(pageNumber, { width: natural.width, height: natural.height });
        const viewport = page.getViewport({ scale });
        const canvas = canvasRef.current;
        if (canvas) {
          const outputScale = Math.min(window.devicePixelRatio || 1, 2);
          const targetWidth = Math.max(1, Math.floor(viewport.width * outputScale));
          const targetHeight = Math.max(1, Math.floor(viewport.height * outputScale));
          const offscreen = document.createElement('canvas');
          offscreen.width = targetWidth;
          offscreen.height = targetHeight;
          const offContext = offscreen.getContext('2d');
          if (offContext) {
            const task = page.render({
              canvas: offscreen,
              canvasContext: offContext,
              viewport,
              transform: outputScale === 1 ? undefined : [outputScale, 0, 0, outputScale, 0, 0],
            });
            renderTask = task as unknown as { cancel: () => void; promise: Promise<void> };
            await task.promise;
            if (!cancelled) {
              canvas.width = targetWidth;
              canvas.height = targetHeight;
              canvas.style.width = `${Math.floor(viewport.width)}px`;
              canvas.style.height = `${Math.floor(viewport.height)}px`;
              const visibleCtx = canvas.getContext('2d');
              if (visibleCtx) visibleCtx.drawImage(offscreen, 0, 0);
            }
          }
        }
        if (cancelled) return;
        if (layerDiv) {
          layerDiv.style.setProperty('--total-scale-factor', String(scale));
          layerDiv.style.setProperty('--scale-round-x', '1px');
          layerDiv.style.setProperty('--scale-round-y', '1px');
          const textContent = await page.getTextContent();
          if (cancelled) return;
          textLayer = new pdfjsLib.TextLayer({ textContentSource: textContent, container: layerDiv, viewport });
          await textLayer.render();
          if (cancelled) return;
          applySearchHighlights(layerDiv, highlightsRef.current);
          applyAnnotationHighlights(layerDiv, annotationsRef.current);
        }
      } catch (error) {
        if (cancelled) return;
        const name = (error as { name?: string } | null)?.name;
        if (name === 'RenderingCancelledException') return;
        setFailed(true);
      }
    })();

    return () => {
      cancelled = true;
      try {
        renderTask?.cancel();
      } catch {
        // ignore cancellation errors
      }
      try {
        textLayer?.cancel();
      } catch {
        // ignore cancellation errors
      }
    };
  }, [pdf, pageNumber, scale, onDimensions]);

  useEffect(() => {
    applySearchHighlights(textLayerRef.current, highlights);
    applyAnnotationHighlights(textLayerRef.current, annotations);
  }, [highlights, annotations]);

  return (
    <div className="pdf-page-content">
      <canvas ref={canvasRef} className="pdf-canvas" aria-label={`第 ${pageNumber} 页`} />
      <div ref={textLayerRef} className="textLayer" />
      {failed ? <div className="pdf-page-failed">第 {pageNumber} 页渲染失败</div> : null}
    </div>
  );
}

export function PdfViewer({
  docPath,
  annotations = EMPTY_ANNOTATIONS,
  onAnnotationClick,
  aiEnabled = false,
  onAskPage,
  onReady,
  onInfo,
  onOutline,
  onController,
}: PdfViewerProps) {
  const viewerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef: RefObject<HTMLInputElement | null> = useRef<HTMLInputElement | null>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [loadPercent, setLoadPercent] = useState<number | null>(null);
  const [baseDims, setBaseDims] = useState<PageDimensions | null>(null);
  const [dims, setDims] = useState<Record<number, PageDimensions>>({});
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [containerWidth, setContainerWidth] = useState(0);
  const [visible, setVisible] = useState<Set<number>>(() => new Set([1, 2]));
  const [currentPage, setCurrentPage] = useState(1);
  const [pageInput, setPageInput] = useState('1');

  const [searchOpen, setSearchOpen] = useState(false);
  const [queryInput, setQueryInput] = useState('');
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState<PdfTextMatch[]>([]);
  const [matchIndex, setMatchIndex] = useState(-1);
  const [searching, setSearching] = useState(false);
  const [searchProgressPage, setSearchProgressPage] = useState(0);
  const searchTokenRef = useRef(0);
  const textCacheRef = useRef<Map<number, string>>(new Map());
  const zoomAnchorRef = useRef<{ page: number; fraction: number } | null>(null);

  const onReadyRef = useRef(onReady);
  const onInfoRef = useRef(onInfo);
  const onOutlineRef = useRef(onOutline);
  onReadyRef.current = onReady;
  onInfoRef.current = onInfo;
  onOutlineRef.current = onOutline;

  const updateZoom = useCallback((compute: (current: number) => number) => {
    const scroller = findScroller();
    if (scroller) {
      const pageEl = scroller.querySelector<HTMLElement>(`[data-pdf-page="${currentPage}"]`);
      if (pageEl) {
        const scrollerTop = scroller.getBoundingClientRect().top;
        const rect = pageEl.getBoundingClientRect();
        const line = Math.min(80, (scroller.clientHeight || 800) * 0.1);
        const fraction = Math.min(1, Math.max(0, (line - (rect.top - scrollerTop)) / Math.max(1, rect.height)));
        zoomAnchorRef.current = { page: currentPage, fraction };
      }
    }
    setZoom((prev) => clampZoom(compute(prev)));
  }, [currentPage]);

  useEffect(() => {
    let cancelled = false;
    let loadingTask: ReturnType<typeof pdfjsLib.getDocument> | null = null;
    setDoc(null);
    setLoadPercent(null);
    setBaseDims(null);
    setDims({});
    setError(null);
    setZoom(1);
    setCurrentPage(1);
    setPageInput('1');
    setVisible(new Set([1, 2]));
    setSearchOpen(false);
    setQueryInput('');
    setQuery('');
    setMatches([]);
    setMatchIndex(-1);
    setSearching(false);
    setSearchProgressPage(0);
    onOutlineRef.current?.([]);
    searchTokenRef.current += 1;
    textCacheRef.current.clear();
    const scroller = findScroller();
    if (scroller) scroller.scrollTop = 0;

    const url = `/api/file?path=${encodeURIComponent(docPath)}`;
    loadingTask = pdfjsLib.getDocument({
      url,
      withCredentials: true,
      rangeChunkSize: 262144,
      disableAutoFetch: true,
      disableStream: false,
      cMapUrl: '/pdf/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: '/pdf/standard_fonts/',
      wasmUrl: '/pdf/wasm/',
      iccUrl: '/pdf/iccs/',
    });
    loadingTask.onProgress = ({ loaded, total }: { loaded: number; total: number }) => {
      if (cancelled || !total || total <= 0) return;
      setLoadPercent(Math.min(100, Math.round((loaded / total) * 100)));
    };
    loadingTask.promise
      .then(async (pdf) => {
        if (cancelled) return;
        const firstPage = await pdf.getPage(1);
        if (cancelled) return;
        const viewport = firstPage.getViewport({ scale: 1 });
        setBaseDims({ width: viewport.width, height: viewport.height });
        setDoc(pdf);
        void resolvePdfOutline(pdf as unknown as Parameters<typeof resolvePdfOutline>[0]).then((items) => {
          if (!cancelled) onOutlineRef.current?.(items);
        });
      })
      .catch((loadError: unknown) => {
        if (cancelled) return;
        const name = (loadError as { name?: string } | null)?.name;
        if (name === 'PasswordException') {
          setError('该 PDF 受密码保护，暂不支持输入密码打开');
          return;
        }
        setError(loadError instanceof Error && loadError.message ? loadError.message : 'PDF 加载失败');
      });

    return () => {
      cancelled = true;
      void loadingTask?.destroy().catch(() => undefined);
    };
  }, [docPath, reloadToken]);

  useEffect(() => {
    const element = viewerRef.current;
    if (!element) return;
    let timer: number | null = null;
    const apply = () => setContainerWidth(element.clientWidth);
    const schedule = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        apply();
      }, 140);
    };
    apply();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', schedule);
      return () => {
        if (timer !== null) window.clearTimeout(timer);
        window.removeEventListener('resize', schedule);
      };
    }
    const observer = new ResizeObserver(schedule);
    observer.observe(element);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      observer.disconnect();
    };
  }, [doc]);

  useEffect(() => {
    if (doc && baseDims) onReadyRef.current?.();
  }, [doc, baseDims]);

  useEffect(() => {
    if (searchOpen) {
      window.setTimeout(() => searchInputRef.current?.focus(), 0);
    }
  }, [searchOpen]);

  const pageNumbers = useMemo(
    () => Array.from({ length: doc?.numPages ?? 0 }, (_, index) => index + 1),
    [doc],
  );

  const fitScale = baseDims ? computeFitScale(containerWidth, baseDims.width) : 1;
  const scale = fitScale * zoom;

  useLayoutEffect(() => {
    const anchor = zoomAnchorRef.current;
    if (!anchor) return;
    zoomAnchorRef.current = null;
    const scroller = findScroller();
    if (!scroller) return;
    const pageEl = scroller.querySelector<HTMLElement>(`[data-pdf-page="${anchor.page}"]`);
    if (!pageEl) return;
    const scrollerTop = scroller.getBoundingClientRect().top;
    const rect = pageEl.getBoundingClientRect();
    const blockTop = scroller.scrollTop + (rect.top - scrollerTop);
    const line = Math.min(80, (scroller.clientHeight || 800) * 0.1);
    scroller.scrollTop = Math.max(0, blockTop - line + anchor.fraction * Math.max(1, rect.height));
  }, [scale]);

  useEffect(() => {
    if (!doc) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        setSearchOpen(true);
        window.setTimeout(() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        }, 0);
        return;
      }
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) {
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === '+' || event.key === '=') {
        event.preventDefault();
        updateZoom((v) => v * 1.15);
      } else if (event.key === '-') {
        event.preventDefault();
        updateZoom((v) => v / 1.15);
      } else if (event.key === '0') {
        event.preventDefault();
        updateZoom(() => 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [doc, updateZoom]);

  // Track which pages are near the viewport and render only those.
  useEffect(() => {
    if (!doc || !baseDims) return;
    const scroller = findScroller();
    if (!scroller) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(new Set(pageNumbers));
      return;
    }
    const intersecting = new Set<number>();
    const pages = Array.from(scroller.querySelectorAll<HTMLElement>('[data-pdf-page]'));
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const page = Number((entry.target as HTMLElement).dataset.pdfPage);
          if (entry.isIntersecting) intersecting.add(page);
          else intersecting.delete(page);
        }
        setVisible(new Set(intersecting));
      },
      { root: scroller, rootMargin: '800px 0px', threshold: 0 },
    );
    for (const page of pages) observer.observe(page);
    return () => observer.disconnect();
  }, [doc, baseDims, pageNumbers]);

  const handleDimensions = useCallback((pageNumber: number, next: PageDimensions) => {
    setDims((prev) => {
      const existing = prev[pageNumber];
      if (existing && Math.abs(existing.width - next.width) < 0.5 && Math.abs(existing.height - next.height) < 0.5) {
        return prev;
      }
      return { ...prev, [pageNumber]: next };
    });
  }, []);

  // Report the top visible page and drive the page navigation controls.
  useEffect(() => {
    if (!doc || !baseDims) return;
    const scroller = findScroller();
    if (!scroller) return;
    let frame: number | null = null;
    const measure = () => {
      frame = null;
      const elements = Array.from(scroller.querySelectorAll<HTMLElement>('[data-pdf-page]'));
      const scrollerTop = scroller.getBoundingClientRect().top;
      const metrics = elements.map((element) => {
        const rect = element.getBoundingClientRect();
        return {
          page: Number(element.dataset.pdfPage ?? 0),
          top: rect.top - scrollerTop,
          height: Math.max(1, rect.height),
        };
      });
      const line = Math.min(80, (scroller.clientHeight || 800) * 0.1);
      const page = topVisiblePage(metrics, line);
      setCurrentPage(page);
      onInfoRef.current?.({ total: doc.numPages, current: page });
    };
    const onScroll = () => {
      if (frame !== null) return;
      frame = window.requestAnimationFrame(measure);
    };
    measure();
    scroller.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      if (frame !== null) window.cancelAnimationFrame(frame);
      scroller.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [doc, baseDims]);

  useEffect(() => {
    if (!doc) return;
    onController?.({
      gotoPage: (page: number) => {
        const target = Math.min(doc.numPages, Math.max(1, Math.round(page)));
        const scroller = findScroller();
        if (scroller) scrollToPageNumber(scroller, target);
        setCurrentPage(target);
        setPageInput(String(target));
      },
    });
    return () => onController?.(null);
  }, [doc, onController]);

  useEffect(() => {
    setPageInput(String(currentPage));
  }, [currentPage]);

  const loadPageText = useCallback(
    async (pageNumber: number): Promise<string> => {
      const cached = textCacheRef.current.get(pageNumber);
      if (cached !== undefined) return cached;
      if (!doc) return '';
      const page = await doc.getPage(pageNumber);
      const content = await page.getTextContent();
      const text = content.items.map((item) => ('str' in item ? item.str : '')).join('');
      textCacheRef.current.set(pageNumber, text);
      return text;
    },
    [doc],
  );

  const askCurrentPage = useCallback(async () => {
    if (!onAskPage || !doc) return;
    const pageNumber = currentPage;
    const scroller = findScroller();
    const capture = () =>
      scroller?.querySelector<HTMLCanvasElement>(`[data-pdf-page="${pageNumber}"] canvas.pdf-canvas`) ?? null;
    let canvas = capture();
    if (!canvas && scroller) {
      scrollToPageNumber(scroller, pageNumber);
      await new Promise((resolve) => setTimeout(resolve, 450));
      canvas = capture();
    }
    if (!canvas) return;
    const maxSide = 1536;
    const scale = Math.min(1, maxSide / Math.max(canvas.width || 1, canvas.height || 1));
    const off = document.createElement('canvas');
    off.width = Math.max(1, Math.round((canvas.width || 1) * scale));
    off.height = Math.max(1, Math.round((canvas.height || 1) * scale));
    const ctx = off.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(canvas, 0, 0, off.width, off.height);
    const imageDataUrl = off.toDataURL('image/jpeg', 0.82);
    let pageText = '';
    try {
      pageText = await loadPageText(pageNumber);
    } catch {
      pageText = '';
    }
    onAskPage({ page: pageNumber, imageDataUrl, pageText });
  }, [currentPage, doc, loadPageText, onAskPage]);

  const jumpToMatch = useCallback((list: PdfTextMatch[], index: number) => {
    const match = list[index];
    const scroller = findScroller();
    if (!match || !scroller) return;
    const selector = `mark.pdf-search-hit.is-current[data-match-index="${index}"]`;
    const locate = (attempt: number) => {
      const current = scroller.querySelector<HTMLElement>(selector);
      if (current) {
        const scrollerRect = scroller.getBoundingClientRect();
        const markRect = current.getBoundingClientRect();
        const top =
          scroller.scrollTop + markRect.top - scrollerRect.top - Math.min(160, Math.max(60, scroller.clientHeight * 0.3));
        scroller.scrollTop = Math.max(0, top);
        return;
      }
      if (attempt === 0) {
        scrollToPageNumber(scroller, match.page);
      }
      if (attempt < 50) window.setTimeout(() => locate(attempt + 1), 80);
    };
    // Let React apply the new current highlight before looking for its mark.
    window.setTimeout(() => locate(0), 40);
  }, []);

  const runSearch = useCallback(
    async (rawQuery: string, direction: 'next' | 'prev') => {
      if (!doc) return;
      const nextQuery = rawQuery.trim();
      const token = searchTokenRef.current + 1;
      searchTokenRef.current = token;
      setQuery(nextQuery);
      if (!nextQuery) {
        setMatches([]);
        setMatchIndex(-1);
        setSearching(false);
        return;
      }
      setSearching(true);
      setSearchProgressPage(0);
      const found: PdfTextMatch[] = [];
      try {
        for (let page = 1; page <= doc.numPages; page += 1) {
          if (searchTokenRef.current !== token) return;
          setSearchProgressPage(page);
          const text = await loadPageText(page);
          found.push(...findMatchesInPage(page, text, nextQuery));
        }
      } catch {
        // Keep partial matches when a page's text cannot be read.
      }
      if (searchTokenRef.current !== token) return;
      setSearching(false);
      setMatches(found);
      if (found.length === 0) {
        setMatchIndex(-1);
        return;
      }
      const targetIndex = direction === 'prev' ? found.length - 1 : 0;
      setMatchIndex(targetIndex);
      jumpToMatch(found, targetIndex);
    },
    [doc, jumpToMatch, loadPageText],
  );

  const clearSearch = useCallback(() => {
    searchTokenRef.current += 1;
    setSearchOpen(false);
    setQueryInput('');
    setQuery('');
    setMatches([]);
    setMatchIndex(-1);
    setSearching(false);
  }, []);

  const goToMatch = useCallback(
    (index: number) => {
      if (matches.length === 0) return;
      const next = cycleMatchIndex(index, matches.length, 0);
      setMatchIndex(next);
      jumpToMatch(matches, next);
    },
    [jumpToMatch, matches],
  );

  const submitSearch = useCallback(
    (direction: 'next' | 'prev') => {
      const nextQuery = queryInput.trim();
      if (!nextQuery) {
        clearSearch();
        return;
      }
      if (nextQuery.toLowerCase() === query.toLowerCase() && matches.length > 0) {
        goToMatch(cycleMatchIndex(matchIndex, matches.length, direction === 'prev' ? -1 : 1));
        return;
      }
      void runSearch(nextQuery, direction);
    },
    [clearSearch, goToMatch, matchIndex, matches.length, query, queryInput, runSearch],
  );

  const annotationsByPage = useMemo(() => {
    const map = new Map<number, Annotation[]>();
    for (const annotation of annotations) {
      if (annotation.targetType !== 'text') continue;
      const match = /^page-(\d+)$/.exec(annotation.blockAnchor);
      if (!match) continue;
      const page = Number(match[1]);
      const list = map.get(page);
      if (list) list.push(annotation);
      else map.set(page, [annotation]);
    }
    return map;
  }, [annotations]);

  const handleAnnotationClick = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target instanceof Element ? event.target : null;
    const mark = target?.closest<HTMLElement>('mark.reader-highlight[data-annotation-id]');
    const id = mark?.getAttribute('data-annotation-id');
    if (!mark || !id) return;
    const annotation = annotations.find((item) => item.id === id);
    if (annotation) onAnnotationClick?.(annotation, mark);
  };

  const highlightsByPage = useMemo(() => {
    const map = new Map<number, SearchHighlightRange[]>();
    matches.forEach((match, index) => {
      const list = map.get(match.page) ?? [];
      list.push({ start: match.start, end: match.end, current: index === matchIndex, matchIndex: index });
      map.set(match.page, list);
    });
    return map;
  }, [matches, matchIndex]);

  const searchStatus = searching
    ? doc && searchProgressPage > 0
      ? `搜索中 ${searchProgressPage} / ${doc.numPages} 页`
      : '搜索中…'
    : !query
      ? ''
      : matches.length === 0
        ? '无匹配'
        : `${matchIndex + 1} / ${matches.length}`;

  if (error) {
    return (
      <div className="pdf-viewer" ref={viewerRef}>
        <div className="doc-state error-state">
          <p>PDF 加载失败：{error}</p>
          <button type="button" className="btn-ghost" onClick={() => setReloadToken((value) => value + 1)}>
            重试
          </button>
        </div>
      </div>
    );
  }

  if (!doc || !baseDims) {
    return (
      <div className="pdf-viewer" ref={viewerRef}>
        <div className="doc-state">{loadPercent !== null ? `正在加载 PDF… ${loadPercent}%` : '正在加载 PDF…'}</div>
      </div>
    );
  }

  const stepPage = (delta: number) => {
    const next = Math.min(doc.numPages, Math.max(1, currentPage + delta));
    if (next === currentPage) return;
    const scroller = findScroller();
    if (scroller) scrollToPageNumber(scroller, next);
    setCurrentPage(next);
  };

  const commitPageInput = () => {
    const next = Number(pageInput);
    if (Number.isInteger(next) && next >= 1 && next <= doc.numPages) {
      const scroller = findScroller();
      if (scroller) scrollToPageNumber(scroller, next);
      setCurrentPage(next);
    } else {
      setPageInput(String(currentPage));
    }
  };

  return (
    <div className="pdf-viewer" ref={viewerRef} onClick={handleAnnotationClick}>
      <div className="pdf-toolbar" role="toolbar" aria-label="PDF 阅读控制">
        <div className="pdf-toolbar-group">
          <button
            className="icon-btn"
            type="button"
            aria-label="缩小"
            title="缩小（-）"
            onClick={() => updateZoom((value) => value / 1.15)}
          >
            <Minus size={16} aria-hidden="true" />
          </button>
          <span className="pdf-zoom" aria-live="polite">
            {Math.round(scale * 100)}%
          </span>
          <button
            className="icon-btn"
            type="button"
            aria-label="放大"
            title="放大（+）"
            onClick={() => updateZoom((value) => value * 1.15)}
          >
            <Plus size={16} aria-hidden="true" />
          </button>
          <button className="btn-ghost pdf-fit-btn" type="button" aria-label="适宽" title="适宽（0）" onClick={() => updateZoom(() => 1)}>
            <RotateCcw size={14} aria-hidden="true" />
            <span className="pdf-btn-label">适宽</span>
          </button>
        </div>
        <div className="pdf-toolbar-group">
          <button
            className="icon-btn"
            type="button"
            aria-label="上一页"
            title="上一页"
            disabled={currentPage <= 1}
            onClick={() => stepPage(-1)}
          >
            <ChevronLeft size={16} aria-hidden="true" />
          </button>
          <input
            className="pdf-page-input"
            type="number"
            min={1}
            max={doc.numPages}
            value={pageInput}
            aria-label="页码"
            onChange={(event) => setPageInput(event.target.value)}
            onBlur={commitPageInput}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur();
            }}
          />
          <span className="pdf-page-total">/ {doc.numPages}</span>
          <button
            className="icon-btn"
            type="button"
            aria-label="下一页"
            title="下一页"
            disabled={currentPage >= doc.numPages}
            onClick={() => stepPage(1)}
          >
            <ChevronRight size={16} aria-hidden="true" />
          </button>
          {aiEnabled && onAskPage ? (
            <button
              className="btn-ghost pdf-ask-btn"
              type="button"
              aria-label="问本页图"
              title="问本页图"
              onClick={() => void askCurrentPage()}
            >
              <ImageIcon size={15} aria-hidden="true" />
              <span className="pdf-btn-label">问本页图</span>
            </button>
          ) : null}
          <button
            className="icon-btn"
            type="button"
            aria-label="搜索 PDF"
            title="搜索 PDF"
            aria-pressed={searchOpen}
            onClick={() => (searchOpen ? clearSearch() : setSearchOpen(true))}
          >
            <Search size={16} aria-hidden="true" />
          </button>
          <a
            className="icon-btn"
            href={`/api/file?path=${encodeURIComponent(docPath)}`}
            download
            title="下载 PDF"
            aria-label="下载 PDF"
          >
            <Download size={16} aria-hidden="true" />
          </a>
        </div>

        {searchOpen ? (
          <div className="pdf-searchbar" role="search">
            <Search size={15} aria-hidden="true" />
            <input
              ref={searchInputRef}
              className="pdf-search-input"
              type="search"
              placeholder="搜索 PDF 文字"
              aria-label="搜索 PDF 文字"
              value={queryInput}
              onChange={(event) => setQueryInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  submitSearch(event.shiftKey ? 'prev' : 'next');
                } else if (event.key === 'Escape') {
                  clearSearch();
                }
              }}
            />
            <span className="pdf-search-status" aria-live="polite">
              {searchStatus}
            </span>
            <button
              type="button"
              className="icon-btn"
              aria-label="上一个匹配"
              title="上一个（Shift+Enter）"
              disabled={matches.length === 0}
              onClick={() => goToMatch(cycleMatchIndex(matchIndex, matches.length, -1))}
            >
              <ChevronUp size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-label="下一个匹配"
              title="下一个（Enter）"
              disabled={matches.length === 0}
              onClick={() => goToMatch(cycleMatchIndex(matchIndex, matches.length, 1))}
            >
              <ChevronDown size={16} aria-hidden="true" />
            </button>
            <button type="button" className="icon-btn" aria-label="关闭搜索" title="关闭搜索" onClick={clearSearch}>
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        ) : null}
      </div>

      <div className="pdf-pages">
        {pageNumbers.map((pageNumber) => {
          const pageDims = dims[pageNumber] ?? baseDims;
          const size = pageDisplaySize(pageDims, scale);
          const pageHighlights = highlightsByPage.get(pageNumber) ?? EMPTY_HIGHLIGHTS;
          const pageStyle = {
            width: size.width,
            height: size.height,
            '--total-scale-factor': String(scale),
            '--scale-round-x': '1px',
            '--scale-round-y': '1px',
          } as CSSProperties;
          return (
            <div
              key={pageNumber}
              className={`pdf-page${visible.has(pageNumber) ? ' is-visible' : ''}`}
              data-pdf-page={pageNumber}
              style={pageStyle}
            >
              {visible.has(pageNumber) ? (
                <PdfPageContent
                  pdf={doc}
                  pageNumber={pageNumber}
                  scale={scale}
                  highlights={pageHighlights}
                  annotations={annotationsByPage.get(pageNumber) ?? EMPTY_ANNOTATIONS}
                  onDimensions={handleDimensions}
                />
              ) : (
                <div className="pdf-page-placeholder">第 {pageNumber} 页</div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default PdfViewer;
