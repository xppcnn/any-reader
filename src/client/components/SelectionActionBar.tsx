import { Copy, Highlighter, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import type { AnnotationColor, ProgressKind } from '../../shared/types';
import {
  ANNOTATION_COLORS,
  readPreferredHighlightColor,
  savePreferredHighlightColor,
} from '../annotations/colors';
import { prefersBottomActionBar, readSelection, type SelectionInfo, type SelectionPayload } from '../annotations/selection';

export interface SelectionActionBarProps {
  docKind: ProgressKind;
  onCreate: (payload: SelectionPayload, color?: AnnotationColor) => Promise<void> | void;
  askEnabled?: boolean;
  onAsk?: (payload: SelectionPayload) => void;
  onToast?: (message: string) => void;
  onError?: (message: string) => void;
  onActiveChange?: (active: boolean) => void;
}

function isInsideBar(node: Node | null): boolean {
  if (!node) return false;
  const element = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
  return Boolean(element?.closest('.selection-bar'));
}

/**
 * Desktop: compact ink toolbar floating beside the selection.
 * Touch / narrow screens: bottom-docked action bar that avoids the native selection menu.
 */
export function SelectionActionBar({
  docKind,
  onCreate,
  askEnabled = false,
  onAsk,
  onToast,
  onError,
  onActiveChange,
}: SelectionActionBarProps) {
  const [info, setInfo] = useState<SelectionInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [preferredColor, setPreferredColor] = useState<AnnotationColor>(readPreferredHighlightColor);

  useEffect(() => {
    let timer: number | null = null;
    let pointerDown = false;

    const cancel = () => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
    };

    const isBarNode = (node: Node | null): boolean => {
      if (!node) return false;
      const element = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
      return Boolean(element?.closest('.selection-bar'));
    };

    const evaluate = () => {
      const selection = window.getSelection();
      if (selection && isInsideBar(selection.anchorNode)) return;
      const next = readSelection(docKind);
      setInfo((prev) => {
        if (!next) return null;
        if (
          prev &&
          prev.payload.blockAnchor === next.payload.blockAnchor &&
          prev.payload.startOffset === next.payload.startOffset &&
          prev.payload.endOffset === next.payload.endOffset &&
          prev.rect.top === next.rect.top &&
          prev.rect.left === next.rect.left &&
          prev.rect.width === next.rect.width
        ) {
          return prev;
        }
        return next;
      });
    };

    const selectionIsEmpty = (): boolean => {
      const selection = window.getSelection();
      if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return true;
      const range = selection.getRangeAt(0);
      return range.collapsed || selection.toString().trim() === '';
    };

    // Wait until the selection gesture has settled: reset the debounce on every
    // selectionchange and stay hidden while a pointer is held down (drag-select,
    // double click, or mobile selection handles being dragged).
    const schedule = (delay: number) => {
      if (pointerDown) return;
      cancel();
      timer = window.setTimeout(() => {
        timer = null;
        if (pointerDown) return;
        evaluate();
      }, delay);
    };

    const onSelectionChange = () => {
      const selection = window.getSelection();
      if (selection && isInsideBar(selection.anchorNode)) return;
      if (selectionIsEmpty()) {
        cancel();
        setInfo(null);
        return;
      }
      if (pointerDown) {
        cancel();
        setInfo(null);
        return;
      }
      schedule(160);
    };

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target instanceof Node ? event.target : null;
      if (isBarNode(target)) return;
      pointerDown = true;
      cancel();
      setInfo(null);
      // Only a gesture that starts on text may produce a new selection. Clicking an
      // image, diagram, toolbar or empty background dismisses any existing text selection
      // (some browsers keep it alive after clicking an image, which used to reopen the bar).
      const element = target instanceof Element ? target : target?.parentElement ?? null;
      const interactive = element?.closest(
        'img, .mermaid-block, picture, video, svg, canvas, button, a, input, textarea, select, [role="button"]',
      );
      const textHost = interactive
        ? null
        : element?.closest(
            '.md-content :is(p, li, h1, h2, h3, h4, h5, h6, blockquote, td, th, pre, figcaption, [data-bilingual-tr]), .plain-code, .textLayer',
          );
      if (!textHost) {
        window.getSelection()?.removeAllRanges();
        pointerDown = false;
      }
    };

    const onPointerUp = () => {
      if (!pointerDown) return;
      pointerDown = false;
      if (!selectionIsEmpty()) schedule(120);
    };

    const onPointerCancel = () => {
      pointerDown = false;
      schedule(120);
    };

    document.addEventListener('selectionchange', onSelectionChange);
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', onPointerCancel, true);
    return () => {
      document.removeEventListener('selectionchange', onSelectionChange);
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('pointerup', onPointerUp, true);
      window.removeEventListener('pointercancel', onPointerCancel, true);
      cancel();
    };
  }, [docKind]);

  useEffect(() => {
    setInfo(null);
  }, [docKind]);

  useEffect(() => {
    onActiveChange?.(info !== null);
  }, [info, onActiveChange]);

  useEffect(() => () => onActiveChange?.(false), [onActiveChange]);

  if (!info) return null;

  const mobile = prefersBottomActionBar();
  const clearSelection = () => {
    window.getSelection()?.removeAllRanges();
    setInfo(null);
  };

  const handleCollect = async (color: AnnotationColor = preferredColor) => {
    if (busy) return;
    setPreferredColor(color);
    savePreferredHighlightColor(color);
    setBusy(true);
    try {
      await onCreate(info.payload, color);
      clearSelection();
      onToast?.('已收藏');
    } catch (error: unknown) {
      onError?.(error instanceof Error && error.message ? error.message : '收藏失败');
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = () => {
    void navigator.clipboard?.writeText(info.payload.quote).catch(() => undefined);
    clearSelection();
    onToast?.('已复制');
  };

  let style: CSSProperties;
  let placement = '';
  if (mobile) {
    style = {};
  } else {
    const center = info.rect.left + info.rect.width / 2;
    const clampedLeft = Math.max(120, Math.min(window.innerWidth - 120, center));
    const below = info.rect.top < 84;
    placement = below ? ' is-below' : '';
    style = below
      ? { top: info.rect.bottom + 12, left: clampedLeft, transform: 'translateX(-50%)' }
      : { top: info.rect.top - 10, left: clampedLeft, transform: 'translate(-50%, -100%)' };
  }

  return (
    <div
      className={`selection-bar${mobile ? ' is-mobile' : ` is-desktop${placement}`}`}
      role="toolbar"
      aria-label="划词操作"
      style={style}
      onMouseDown={(event) => event.preventDefault()}
      onPointerDown={(event) => event.preventDefault()}
    >
      {info.canCollect ? (
        <>
          <button type="button" className="selection-bar-btn" onClick={() => void handleCollect()} disabled={busy}>
            <Highlighter size={16} aria-hidden="true" />
            {busy ? '收藏中…' : '收藏'}
          </button>
          <div className="selection-bar-colors" role="group" aria-label="高亮颜色">
            {ANNOTATION_COLORS.map((item) => (
              <button
                key={item.value}
                type="button"
                className={`highlight-color-dot color-${item.value}${preferredColor === item.value ? ' is-active' : ''}`}
                aria-label={`${item.label}高亮`}
                title={`${item.label}高亮`}
                disabled={busy}
                onClick={() => void handleCollect(item.value)}
              />
            ))}
          </div>
        </>
      ) : null}
      {askEnabled && onAsk ? (
        <>
          {info.canCollect ? <span className="selection-bar-sep" aria-hidden="true" /> : null}
          <button
            type="button"
            className="selection-bar-btn selection-bar-ask"
            onClick={() => {
              const payload = info.payload;
              clearSelection();
              onAsk(payload);
            }}
          >
            <Sparkles size={16} aria-hidden="true" />
            问 AI
          </button>
        </>
      ) : null}
      {info.canCollect || (askEnabled && onAsk) ? <span className="selection-bar-sep" aria-hidden="true" /> : null}
      <button type="button" className="selection-bar-btn" onClick={handleCopy}>
        <Copy size={16} aria-hidden="true" />
        复制
      </button>
    </div>
  );
}
