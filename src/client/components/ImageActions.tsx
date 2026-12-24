import { Bookmark, Check, Download, Maximize2, Minus, Plus, RotateCcw, Sparkles, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Annotation, AnnotationTargetType } from '../../shared/types';

const IMAGE_SELECTOR = '.md-content img[data-r2-key], .md-content .mermaid-block[data-mermaid-hash]';
const LONG_PRESS_MS = 450;
const MOVE_CANCEL_PX = 10;

export interface ImageCollectInput {
  targetType: Extract<AnnotationTargetType, 'image' | 'mermaid'>;
  blockAnchor: string;
  assetKey: string;
  quote: string;
}

export interface ImageAskInput extends ImageCollectInput {
  element: Element;
}

export interface ImageActionsProps {
  annotations: Annotation[];
  onCollect: (input: ImageCollectInput) => Promise<void> | void;
  aiEnabled?: boolean;
  onAsk?: (input: ImageAskInput) => void;
  onToast: (message: string) => void;
  onError: (message: string) => void;
  onActiveChange?: (active: boolean) => void;
}

interface TargetInfo extends ImageCollectInput {
  element: Element;
}

function targetInfo(element: Element): TargetInfo | null {
  if (element.matches('img[data-r2-key]')) {
    const assetKey = element.getAttribute('data-r2-key') ?? '';
    if (!assetKey) return null;
    return {
      element,
      targetType: 'image',
      blockAnchor: element.closest('[data-block-id]')?.getAttribute('data-block-id') ?? 'block-0',
      assetKey,
      quote: element.getAttribute('alt') ?? '图片',
    };
  }
  if (element.matches('.mermaid-block[data-mermaid-hash]')) {
    const assetKey = element.getAttribute('data-mermaid-hash') ?? '';
    if (!assetKey) return null;
    return {
      element,
      targetType: 'mermaid',
      blockAnchor: element.closest('[data-block-id]')?.getAttribute('data-block-id') ?? 'block-0',
      assetKey,
      quote: 'Mermaid 图表',
    };
  }
  return null;
}

function isCoarsePointer(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  try {
    return window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 768;
  } catch {
    return false;
  }
}

export function ImageActions({
  annotations,
  onCollect,
  aiEnabled = false,
  onAsk,
  onToast,
  onError,
  onActiveChange,
}: ImageActionsProps) {
  const [hover, setHover] = useState<{ info: TargetInfo; rect: DOMRect } | null>(null);
  const [sheet, setSheet] = useState<TargetInfo | null>(null);
  const [lightbox, setLightbox] = useState<TargetInfo | null>(null);
  const [zoom, setZoom] = useState(1);
  const [lightboxBaseWidth, setLightboxBaseWidth] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const hoverRef = useRef<Element | null>(null);
  const longPressRef = useRef<{ timer: number; x: number; y: number; element: Element } | null>(null);
  const suppressNextClickRef = useRef(false);

  useEffect(() => {
    onActiveChange?.(sheet !== null || lightbox !== null);
  }, [lightbox, onActiveChange, sheet]);

  useEffect(() => () => onActiveChange?.(false), [onActiveChange]);

  const collectedKeys = new Set(
    annotations
      .filter((item) => item.targetType === 'image' || item.targetType === 'mermaid')
      .map((item) => `${item.targetType}:${item.assetKey}`),
  );

  const openLightbox = useCallback((info: TargetInfo) => {
    const rect = info.element.getBoundingClientRect();
    const imgEl = info.element instanceof HTMLImageElement ? info.element : null;
    const base = imgEl && imgEl.naturalWidth > 0 ? Math.min(imgEl.naturalWidth, window.innerWidth * 0.92) : rect.width > 0 ? Math.min(rect.width, window.innerWidth * 0.92) : null;
    setLightboxBaseWidth(base && base > 40 ? base : null);
    setZoom(1);
    setLightbox(info);
    setSheet(null);
    hoverRef.current = null;
    setHover(null);
  }, []);

  // Single click / tap on an image or Mermaid diagram opens the lightbox directly.
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (suppressNextClickRef.current) {
        suppressNextClickRef.current = false;
        return;
      }
      const target = event.target instanceof Element ? event.target : null;
      if (!target || !target.closest('.md-content')) return;
      if (target.closest('a, button, .image-actions-bar')) return;
      const selection = window.getSelection();
      if (selection && !selection.isCollapsed && selection.toString().trim()) return;
      const el = target.closest(IMAGE_SELECTOR);
      if (!el) return;
      const info = targetInfo(el);
      if (!info) return;
      openLightbox(info);
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, [openLightbox]);

  // Keyboard shortcuts while lightbox is open (Escape / + / - / 0).
  useEffect(() => {
    if (!lightbox) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setLightbox(null);
      } else if (event.key === '+' || event.key === '=') {
        event.preventDefault();
        setZoom((z) => Math.min(3, Math.round((z + 0.25) * 100) / 100));
      } else if (event.key === '-') {
        event.preventDefault();
        setZoom((z) => Math.max(0.5, Math.round((z - 0.25) * 100) / 100));
      } else if (event.key === '0') {
        event.preventDefault();
        setZoom(1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightbox]);
  // Desktop: hover corner toolbar over images / mermaid diagrams.
  useEffect(() => {
    if (isCoarsePointer()) return;
    const onMove = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('.image-actions-bar')) return;
      const el = target?.closest(IMAGE_SELECTOR) ?? null;
      if (el === hoverRef.current) return;
      hoverRef.current = el;
      if (!el) {
        setHover(null);
        return;
      }
      const info = targetInfo(el);
      setHover(info ? { info, rect: el.getBoundingClientRect() } : null);
    };
    const hide = () => {
      hoverRef.current = null;
      setHover(null);
    };
    document.addEventListener('mousemove', onMove);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    return () => {
      document.removeEventListener('mousemove', onMove);
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
    };
  }, []);

  // Touch: long press (450ms, cancelled by >10px movement) opens the bottom action sheet.
  useEffect(() => {
    const clear = () => {
      if (longPressRef.current) window.clearTimeout(longPressRef.current.timer);
      longPressRef.current = null;
    };
    const onPointerDown = (event: PointerEvent) => {
      if (event.pointerType === 'mouse') return;
      const target = event.target instanceof Element ? event.target : null;
      if (!target?.closest('.md-content')) return;
      const el = target.closest(IMAGE_SELECTOR);
      if (!el) return;
      const info = targetInfo(el);
      if (!info) return;
      clear();
      longPressRef.current = {
        element: el,
        x: event.clientX,
        y: event.clientY,
        timer: window.setTimeout(() => {
          longPressRef.current = null;
          suppressNextClickRef.current = true;
          try {
            navigator.vibrate?.(10);
          } catch {
            // vibration is optional
          }
          setSheet(info);
        }, LONG_PRESS_MS),
      };
    };
    const onPointerMove = (event: PointerEvent) => {
      const state = longPressRef.current;
      if (!state) return;
      if (Math.hypot(event.clientX - state.x, event.clientY - state.y) > MOVE_CANCEL_PX) clear();
    };
    const onPointerEnd = () => clear();
    const onContextMenu = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest(IMAGE_SELECTOR)) {
        // Keep the browser menu for desktop; suppress it on touch long-press targets.
        if (isCoarsePointer()) event.preventDefault();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('pointermove', onPointerMove, { passive: true });
    document.addEventListener('pointerup', onPointerEnd);
    document.addEventListener('pointercancel', onPointerEnd);
    document.addEventListener('contextmenu', onContextMenu);
    return () => {
      clear();
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('pointerup', onPointerEnd);
      document.removeEventListener('pointercancel', onPointerEnd);
      document.removeEventListener('contextmenu', onContextMenu);
    };
  }, []);

  const collect = useCallback(
    async (info: TargetInfo) => {
      if (busy) return;
      const key = `${info.targetType}:${info.assetKey}`;
      if (collectedKeys.has(key)) {
        onToast('已在摘录中');
        setSheet(null);
        return;
      }
      setBusy(true);
      try {
        await onCollect({
          targetType: info.targetType,
          blockAnchor: info.blockAnchor,
          assetKey: info.assetKey,
          quote: info.quote,
        });
        onToast('已收藏');
        setSheet(null);
      } catch (error: unknown) {
        onError(error instanceof Error && error.message ? error.message : '收藏失败');
      } finally {
        setBusy(false);
      }
    },
    [busy, collectedKeys, onCollect, onError, onToast],
  );

  const hoverInfo = hover?.info ?? null;
  const hoverCollected = hoverInfo ? collectedKeys.has(`${hoverInfo.targetType}:${hoverInfo.assetKey}`) : false;
  const sheetCollected = sheet ? collectedKeys.has(`${sheet.targetType}:${sheet.assetKey}`) : false;
  const lightboxCollected = lightbox ? collectedKeys.has(`${lightbox.targetType}:${lightbox.assetKey}`) : false;

  return (
    <>
      {hover && hoverInfo && hoverInfo.element.isConnected ? (
        <div
          className="image-actions-bar"
          role="toolbar"
          aria-label="图片操作"
          style={{
            top: Math.max(8, hover.rect.top + 8),
            left: Math.max(8, Math.min(window.innerWidth - 148, hover.rect.right - 140)),
          }}
        >
          {aiEnabled && onAsk ? (
            <button
              type="button"
              className="image-actions-btn image-actions-ask"
              aria-label="问 AI"
              title="问 AI"
              onClick={() => {
                const info = hoverInfo;
                hoverRef.current = null;
                setHover(null);
                onAsk({ ...info, element: info.element });
              }}
            >
              <Sparkles size={15} aria-hidden="true" />
            </button>
          ) : null}
          <button
            type="button"
            className="image-actions-btn"
            aria-label={hoverCollected ? '已收藏此图' : '收藏此图'}
            title={hoverCollected ? '已收藏' : '收藏'}
            onClick={() => void collect(hoverInfo)}
            disabled={busy}
          >
            {hoverCollected ? <Check size={15} aria-hidden="true" /> : <Bookmark size={15} aria-hidden="true" />}
          </button>
          <button
            type="button"
            className="image-actions-btn"
            aria-label="看大图"
            title="看大图"
            onClick={() => openLightbox(hoverInfo)}
          >
            <Maximize2 size={15} aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {sheet ? (
        <>
          <div className="image-sheet-backdrop" onClick={() => setSheet(null)} />
          <div className="image-sheet" role="dialog" aria-label="图片操作">
            <div className="image-sheet-handle" aria-hidden="true" />
            <div className="image-sheet-preview">
              {sheet.targetType === 'image' ? (
                <img src={sheet.element.getAttribute('src') ?? ''} alt="" />
              ) : (
                <span className="image-sheet-mermaid">Mermaid 图表</span>
              )}
              <div className="image-sheet-meta">
                <div className="image-sheet-title">{sheet.quote || '图片'}</div>
                <div className="image-sheet-sub">
                  {sheet.targetType === 'mermaid' ? '图表' : '图片'} · 长按图片触发
                </div>
              </div>
            </div>
            <div className="image-sheet-actions">
              {aiEnabled && onAsk ? (
                <button
                  type="button"
                  className="image-sheet-action"
                  onClick={() => {
                    const info = sheet;
                    setSheet(null);
                    onAsk({ ...info, element: info.element });
                  }}
                >
                  <Sparkles size={20} aria-hidden="true" />
                  问 AI
                </button>
              ) : null}
              <button type="button" className="image-sheet-action" onClick={() => void collect(sheet)} disabled={busy}>
                {sheetCollected ? <Check size={20} aria-hidden="true" /> : <Bookmark size={20} aria-hidden="true" />}
                {sheetCollected ? '已收藏' : '收藏此图'}
              </button>
              <button type="button" className="image-sheet-action" onClick={() => openLightbox(sheet)}>
                <Maximize2 size={20} aria-hidden="true" />
                看大图
              </button>
            </div>
          </div>
        </>
      ) : null}

      {lightbox ? (
        <div className="image-lightbox" role="dialog" aria-modal="true" aria-label="看大图">
          <div className="image-lightbox-backdrop" onClick={() => setLightbox(null)} />
          <div className="image-lightbox-stage" onClick={(event) => event.stopPropagation()}>
            <div className="image-lightbox-toolbar">
              <button
                type="button"
                className="icon-btn"
                aria-label="缩小"
                title="缩小（-）"
                onClick={() => setZoom((z) => Math.max(0.5, Math.round((z - 0.25) * 100) / 100))}
              >
                <Minus size={17} aria-hidden="true" />
              </button>
              <span className="image-lightbox-zoom">{Math.round(zoom * 100)}%</span>
              <button
                type="button"
                className="icon-btn"
                aria-label="放大"
                title="放大（+）"
                onClick={() => setZoom((z) => Math.min(3, Math.round((z + 0.25) * 100) / 100))}
              >
                <Plus size={17} aria-hidden="true" />
              </button>
              {zoom !== 1 ? (
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="重置缩放"
                  title="重置缩放（0）"
                  onClick={() => setZoom(1)}
                >
                  <RotateCcw size={15} aria-hidden="true" />
                </button>
              ) : null}
              <span style={{ flex: 1 }} />
              {aiEnabled && onAsk ? (
                <button
                  type="button"
                  className="btn-ghost image-lightbox-ask"
                  onClick={() => {
                    const info = lightbox;
                    setLightbox(null);
                    onAsk({ ...info, element: info.element });
                  }}
                >
                  <Sparkles size={15} aria-hidden="true" />
                  问这张图
                </button>
              ) : null}
              <button
                type="button"
                className="icon-btn"
                aria-label={lightboxCollected ? '已收藏此图' : '收藏此图'}
                title={lightboxCollected ? '已收藏' : '收藏'}
                disabled={busy}
                onClick={() => void collect(lightbox)}
              >
                {lightboxCollected ? <Check size={16} aria-hidden="true" /> : <Bookmark size={16} aria-hidden="true" />}
              </button>
              {lightbox.targetType === 'image' ? (
                <a
                  className="icon-btn"
                  href={lightbox.element.getAttribute('src') ?? '#'}
                  aria-label="下载原图"
                  title="下载原图"
                  download
                >
                  <Download size={16} aria-hidden="true" />
                </a>
              ) : null}
              <button type="button" className="icon-btn" aria-label="关闭大图" title="关闭（Esc）" onClick={() => setLightbox(null)}>
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            <div
              className="image-lightbox-content"
              onClick={(event) => {
                if (event.target === event.currentTarget) setLightbox(null);
              }}
            >
              {lightbox.targetType === 'image' ? (
                <img
                  src={lightbox.element.getAttribute('src') ?? ''}
                  alt={lightbox.quote}
                  style={
                    zoom === 1
                      ? undefined
                      : {
                          width: lightboxBaseWidth ? `${Math.round(lightboxBaseWidth * zoom)}px` : `${Math.round(zoom * 100)}%`,
                          maxWidth: 'none',
                          maxHeight: 'none',
                        }
                  }
                />
              ) : (
                <div
                  className="image-lightbox-mermaid"
                  style={
                    zoom === 1
                      ? undefined
                      : {
                          width: lightboxBaseWidth ? `${Math.round(lightboxBaseWidth * zoom)}px` : `${Math.round(zoom * 92)}vw`,
                          maxWidth: 'none',
                          maxHeight: 'none',
                        }
                  }
                  dangerouslySetInnerHTML={{ __html: lightbox.element.innerHTML }}
                />
              )}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
