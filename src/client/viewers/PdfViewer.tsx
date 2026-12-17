import { Download, Minus, Plus, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { clampZoom, computeFitScale, pageDisplaySize, topVisiblePage, type PageDimensions } from '../pdf/layout';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

export interface PdfInfo {
  total: number;
  current: number;
}

export interface PdfController {
  gotoPage: (page: number) => void;
}

export interface PdfViewerProps {
  docPath: string;
  onReady?: () => void;
  onInfo?: (info: PdfInfo) => void;
  onController?: (controller: PdfController | null) => void;
}

function findScroller(): HTMLElement | null {
  return document.querySelector<HTMLElement>('.article-scroll');
}

function scrollToPageNumber(scroller: HTMLElement, page: number): void {
  const element = scroller.querySelector<HTMLElement>(`[data-pdf-page="${page}"]`);
  if (!element) return;
  const top = scroller.scrollTop + element.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 8;
  scroller.scrollTop = Math.max(0, top);
}

interface PdfPageCanvasProps {
  pdf: PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  onDimensions: (pageNumber: number, dims: PageDimensions) => void;
}

function PdfPageCanvas({ pdf, pageNumber, scale, onDimensions }: PdfPageCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let task: { cancel: () => void; promise: Promise<void> } | null = null;
    setFailed(false);

    void (async () => {
      try {
        const page = await pdf.getPage(pageNumber);
        if (cancelled) return;
        const natural = page.getViewport({ scale: 1 });
        onDimensions(pageNumber, { width: natural.width, height: natural.height });
        const viewport = page.getViewport({ scale });
        const canvas = canvasRef.current;
        if (!canvas) return;
        const outputScale = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.max(1, Math.floor(viewport.width * outputScale));
        canvas.height = Math.max(1, Math.floor(viewport.height * outputScale));
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;
        const context = canvas.getContext('2d');
        if (!context) return;
        const renderTask = page.render({
          canvas,
          canvasContext: context,
          viewport,
          transform: outputScale === 1 ? undefined : [outputScale, 0, 0, outputScale, 0, 0],
        });
        task = renderTask as unknown as { cancel: () => void; promise: Promise<void> };
        await task.promise;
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
        task?.cancel();
      } catch {
        // ignore cancellation errors
      }
    };
  }, [pdf, pageNumber, scale, onDimensions]);

  if (failed) return <div className="pdf-page-failed">第 {pageNumber} 页渲染失败</div>;
  return <canvas ref={canvasRef} className="pdf-canvas" aria-label={`第 ${pageNumber} 页`} />;
}

export function PdfViewer({ docPath, onReady, onInfo, onController }: PdfViewerProps) {
  const viewerRef = useRef<HTMLDivElement | null>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [baseDims, setBaseDims] = useState<PageDimensions | null>(null);
  const [dims, setDims] = useState<Record<number, PageDimensions>>({});
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [containerWidth, setContainerWidth] = useState(0);
  const [visible, setVisible] = useState<Set<number>>(() => new Set([1, 2]));
  const [currentPage, setCurrentPage] = useState(1);
  const [pageInput, setPageInput] = useState('1');

  const onReadyRef = useRef(onReady);
  const onInfoRef = useRef(onInfo);
  onReadyRef.current = onReady;
  onInfoRef.current = onInfo;

  useEffect(() => {
    let cancelled = false;
    let loadingTask: ReturnType<typeof pdfjsLib.getDocument> | null = null;
    setDoc(null);
    setBaseDims(null);
    setDims({});
    setError(null);
    setZoom(1);
    setCurrentPage(1);
    setPageInput('1');
    setVisible(new Set([1, 2]));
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
    loadingTask.promise
      .then(async (pdf) => {
        if (cancelled) return;
        const firstPage = await pdf.getPage(1);
        if (cancelled) return;
        const viewport = firstPage.getViewport({ scale: 1 });
        setBaseDims({ width: viewport.width, height: viewport.height });
        setDoc(pdf);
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
    const update = () => setContainerWidth(element.clientWidth);
    update();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [doc]);

  useEffect(() => {
    if (doc && baseDims) onReadyRef.current?.();
  }, [doc, baseDims]);

  const pageNumbers = useMemo(
    () => Array.from({ length: doc?.numPages ?? 0 }, (_, index) => index + 1),
    [doc],
  );

  const fitScale = baseDims ? computeFitScale(containerWidth, baseDims.width) : 1;
  const scale = fitScale * zoom;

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
        <div className="doc-state">正在加载 PDF…</div>
      </div>
    );
  }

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
    <div className="pdf-viewer" ref={viewerRef}>
      <div className="pdf-toolbar" role="toolbar" aria-label="PDF 阅读控制">
        <div className="pdf-toolbar-group">
          <button
            className="icon-btn"
            type="button"
            aria-label="缩小"
            title="缩小"
            onClick={() => setZoom((value) => clampZoom(value / 1.15))}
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
            title="放大"
            onClick={() => setZoom((value) => clampZoom(value * 1.15))}
          >
            <Plus size={16} aria-hidden="true" />
          </button>
          <button className="btn-ghost pdf-fit-btn" type="button" onClick={() => setZoom(1)}>
            <RotateCcw size={14} aria-hidden="true" />
            适宽
          </button>
        </div>
        <div className="pdf-toolbar-group">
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
      </div>

      <div className="pdf-pages">
        {pageNumbers.map((pageNumber) => {
          const pageDims = dims[pageNumber] ?? baseDims;
          const size = pageDisplaySize(pageDims, scale);
          return (
            <div
              key={pageNumber}
              className={`pdf-page${visible.has(pageNumber) ? ' is-visible' : ''}`}
              data-pdf-page={pageNumber}
              style={{ width: size.width, height: size.height }}
            >
              {visible.has(pageNumber) ? (
                <PdfPageCanvas pdf={doc} pageNumber={pageNumber} scale={scale} onDimensions={handleDimensions} />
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
