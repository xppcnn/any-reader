import { Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Annotation, AnnotationColor } from '../../shared/types';
import { ANNOTATION_COLORS } from '../annotations/colors';

export interface BubblePositionInput {
  anchorBottom: number;
  anchorTop?: number;
  anchorLeft: number;
  bubbleWidth: number;
  bubbleHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  topMargin?: number;
  edgeMargin?: number;
  gap?: number;
}

/**
 * Computes fixed viewport coordinates for AnnotationBubble:
 * prefers below the highlight, flips above when below would overflow,
 * and falls back to clamping strictly inside the visible viewport.
 */
export function computeBubblePosition({
  anchorBottom,
  anchorTop,
  anchorLeft,
  bubbleWidth,
  bubbleHeight,
  viewportWidth,
  viewportHeight,
  topMargin = 60,
  edgeMargin = 12,
  gap = 8,
}: BubblePositionInput): { top: number; left: number } {
  const halfW = bubbleWidth / 2;
  const minLeft = edgeMargin + halfW;
  const maxLeft = Math.max(minLeft, viewportWidth - edgeMargin - halfW);
  const left = Math.max(minLeft, Math.min(maxLeft, anchorLeft));

  const maxTop = Math.max(topMargin, viewportHeight - edgeMargin - bubbleHeight);
  const belowTop = anchorBottom + gap;
  if (belowTop <= maxTop) {
    return { top: Math.max(topMargin, belowTop), left };
  }
  if (typeof anchorTop === 'number') {
    const aboveTop = anchorTop - gap - bubbleHeight;
    if (aboveTop >= topMargin) {
      return { top: aboveTop, left };
    }
  }
  return { top: Math.max(topMargin, Math.min(maxTop, belowTop)), left };
}

export interface AnnotationBubbleProps {
  annotation: Annotation;
  top: number;
  anchorTop?: number;
  left: number;
  onSaveNote: (note: string) => Promise<void> | void;
  onChangeColor?: (color: AnnotationColor) => Promise<void> | void;
  onDelete: () => Promise<void> | void;
  onClose: () => void;
}

const DEFAULT_WIDTH = 320;
const DEFAULT_HEIGHT = 280;

export function AnnotationBubble({
  annotation,
  top,
  anchorTop,
  left,
  onSaveNote,
  onChangeColor,
  onDelete,
  onClose,
}: AnnotationBubbleProps) {
  const [note, setNote] = useState(annotation.note);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const bubbleRef = useRef<HTMLDivElement | null>(null);

  const computeInitial = () => {
    if (typeof window === 'undefined') return { top, left };
    return computeBubblePosition({
      anchorBottom: top - 8,
      anchorTop,
      anchorLeft: left,
      bubbleWidth: Math.min(DEFAULT_WIDTH, Math.max(200, window.innerWidth - 24)),
      bubbleHeight: DEFAULT_HEIGHT,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
    });
  };

  const [pos, setPos] = useState<{ top: number; left: number }>(computeInitial);

  const measureAndPosition = useCallback(() => {
    if (typeof window === 'undefined') return;
    const el = bubbleRef.current;
    const rect = el?.getBoundingClientRect();
    const width = rect && rect.width > 0 ? rect.width : Math.min(DEFAULT_WIDTH, Math.max(200, window.innerWidth - 24));
    const height = rect && rect.height > 0 ? rect.height : DEFAULT_HEIGHT;
    const next = computeBubblePosition({
      anchorBottom: top - 8,
      anchorTop,
      anchorLeft: left,
      bubbleWidth: width,
      bubbleHeight: height,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
    });
    setPos((prev) => (prev.top === next.top && prev.left === next.left ? prev : next));
  }, [anchorTop, left, top]);

  useLayoutEffect(() => {
    measureAndPosition();
  }, [measureAndPosition, annotation.id, confirmDelete]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    window.addEventListener('resize', measureAndPosition);
    const el = bubbleRef.current;
    let observer: ResizeObserver | null = null;
    if (el && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(measureAndPosition);
      observer.observe(el);
    }
    return () => {
      window.removeEventListener('resize', measureAndPosition);
      observer?.disconnect();
    };
  }, [measureAndPosition]);

  useEffect(() => {
    setNote(annotation.note);
    setSaving(false);
    setConfirmDelete(false);
  }, [annotation.id, annotation.note]);

  useEffect(() => {
    if (!confirmDelete) return;
    const timer = window.setTimeout(() => setConfirmDelete(false), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmDelete]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const save = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await onSaveNote(note.trim());
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const changeColor = async (color: AnnotationColor) => {
    if (saving || color === annotation.color || !onChangeColor) return;
    setSaving(true);
    try {
      await onChangeColor(color);
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await onDelete();
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      ref={bubbleRef}
      className="annotation-bubble"
      role="dialog"
      aria-label="摘录笔记"
      style={{ top: pos.top, left: pos.left }}
    >
      <div className="annotation-bubble-head">
        <span className="annotation-bubble-label">{annotation.targetType === 'text' ? '摘录' : '图片摘录'}</span>
        {annotation.targetType === 'text' && onChangeColor ? (
          <div className="highlight-color-dots" role="group" aria-label="切换高亮颜色">
            {ANNOTATION_COLORS.map((item) => (
              <button
                key={item.value}
                type="button"
                className={`highlight-color-dot color-${item.value}${annotation.color === item.value ? ' is-active' : ''}`}
                aria-label={`${item.label}高亮`}
                aria-pressed={annotation.color === item.value}
                title={`${item.label}高亮`}
                disabled={saving}
                onClick={() => void changeColor(item.value)}
              />
            ))}
          </div>
        ) : null}
        <button className="icon-btn annotation-bubble-close" type="button" aria-label="关闭" onClick={onClose}>
          <X size={15} aria-hidden="true" />
        </button>
      </div>
      <p className="annotation-bubble-quote">{annotation.quote || annotation.assetKey || '已收藏内容'}</p>
      <textarea
        className="annotation-bubble-input"
        aria-label="摘录笔记"
        placeholder="写一句笔记（可选，⌘+Enter 保存）"
        rows={2}
        value={note}
        onChange={(event) => setNote(event.target.value)}
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
            event.preventDefault();
            void save();
          }
        }}
      />
      <div className="annotation-bubble-actions">
        {confirmDelete ? (
          <button
            className="btn-ghost annotation-delete-btn is-confirm"
            type="button"
            onClick={() => void remove()}
            disabled={saving}
          >
            确认删除
          </button>
        ) : (
          <button
            className="btn-ghost annotation-delete-btn"
            type="button"
            onClick={() => setConfirmDelete(true)}
            disabled={saving}
          >
            <Trash2 size={14} aria-hidden="true" />
            删除
          </button>
        )}
        <span style={{ flex: 1 }} />
        <button className="btn-primary annotation-save-btn" type="button" onClick={() => void save()} disabled={saving}>
          {saving ? '保存中…' : '保存笔记'}
        </button>
      </div>
    </div>
  );
}
