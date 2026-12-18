import { Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Annotation } from '../../shared/types';

export interface AnnotationBubbleProps {
  annotation: Annotation;
  top: number;
  left: number;
  onSaveNote: (note: string) => Promise<void> | void;
  onDelete: () => Promise<void> | void;
  onClose: () => void;
}

export function AnnotationBubble({ annotation, top, left, onSaveNote, onDelete, onClose }: AnnotationBubbleProps) {
  const [note, setNote] = useState(annotation.note);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setNote(annotation.note);
    setSaving(false);
  }, [annotation.id, annotation.note]);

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
        <button className="icon-btn annotation-bubble-close" type="button" aria-label="关闭" onClick={onClose}>
          <X size={15} aria-hidden="true" />
        </button>
      </div>
      <p className="annotation-bubble-quote">{annotation.quote || annotation.assetKey || '已收藏内容'}</p>
      <textarea
        className="annotation-bubble-input"
        aria-label="摘录笔记"
        placeholder="写一句笔记（可选）"
        rows={2}
        value={note}
        onChange={(event) => setNote(event.target.value)}
      />
      <div className="annotation-bubble-actions">
        <button className="btn-ghost annotation-delete-btn" type="button" onClick={() => void remove()} disabled={saving}>
          <Trash2 size={14} aria-hidden="true" />
          删除
        </button>
        <span style={{ flex: 1 }} />
        <button className="btn-primary annotation-save-btn" type="button" onClick={() => void save()} disabled={saving}>
          {saving ? '保存中…' : '保存笔记'}
        </button>
      </div>
    </div>
  );
}
