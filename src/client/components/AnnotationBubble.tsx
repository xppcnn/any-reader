import { Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Annotation, AnnotationColor } from '../../shared/types';
import { ANNOTATION_COLORS } from '../annotations/colors';

export interface AnnotationBubbleProps {
  annotation: Annotation;
  top: number;
  left: number;
  onSaveNote: (note: string) => Promise<void> | void;
  onChangeColor?: (color: AnnotationColor) => Promise<void> | void;
  onDelete: () => Promise<void> | void;
  onClose: () => void;
}

export function AnnotationBubble({
  annotation,
  top,
  left,
  onSaveNote,
  onChangeColor,
  onDelete,
  onClose,
}: AnnotationBubbleProps) {
  const [note, setNote] = useState(annotation.note);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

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

  const clampLeft = typeof window !== 'undefined' ? Math.max(180, Math.min(window.innerWidth - 180, left)) : left;
  const clampTop = typeof window !== 'undefined' ? Math.max(64, Math.min(window.innerHeight - 180, top)) : top;

  return (
    <div className="annotation-bubble" role="dialog" aria-label="摘录笔记" style={{ top: clampTop, left: clampLeft }}>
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
