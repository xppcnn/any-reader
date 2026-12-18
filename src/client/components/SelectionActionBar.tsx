import { Copy, Highlighter } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import type { ProgressKind } from '../../shared/types';
import { prefersBottomActionBar, readSelection, type SelectionInfo, type SelectionPayload } from '../annotations/selection';

export interface SelectionActionBarProps {
  docKind: ProgressKind;
  onCreate: (payload: SelectionPayload) => Promise<void> | void;
  onToast?: (message: string) => void;
  onError?: (message: string) => void;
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
export function SelectionActionBar({ docKind, onCreate, onToast, onError }: SelectionActionBarProps) {
  const [info, setInfo] = useState<SelectionInfo | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let timer: number | null = null;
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
    const schedule = () => {
      if (timer !== null) return;
      timer = window.setTimeout(() => {
        timer = null;
        evaluate();
      }, 70);
    };
    document.addEventListener('selectionchange', schedule);
    return () => {
      document.removeEventListener('selectionchange', schedule);
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [docKind]);

  useEffect(() => {
    setInfo(null);
  }, [docKind]);

  if (!info) return null;

  const mobile = prefersBottomActionBar();
  const clearSelection = () => {
    window.getSelection()?.removeAllRanges();
    setInfo(null);
  };

  const handleCollect = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onCreate(info.payload);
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
      <button type="button" className="selection-bar-btn" onClick={() => void handleCollect()} disabled={busy}>
        <Highlighter size={16} aria-hidden="true" />
        {busy ? '收藏中…' : '收藏'}
      </button>
      <span className="selection-bar-sep" aria-hidden="true" />
      <button type="button" className="selection-bar-btn" onClick={handleCopy}>
        <Copy size={16} aria-hidden="true" />
        复制
      </button>
    </div>
  );
}
