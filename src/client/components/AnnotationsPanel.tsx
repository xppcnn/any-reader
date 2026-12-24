import { Highlighter, Image as ImageIcon, Pencil, PanelRight, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { Annotation, AnnotationColor } from '../../shared/types';
import { ANNOTATION_COLORS } from '../annotations/colors';
import { AnnotationThumb } from './AnnotationThumb';

export interface AnnotationsPanelProps {
  annotations: Annotation[];
  unresolvedIds?: ReadonlySet<string>;
  onJump: (annotation: Annotation) => void;
  onUpdateNote: (id: string, note: string) => Promise<void> | void;
  onDelete: (id: string) => Promise<void> | void;
  showHeader?: boolean;
  onClose?: () => void;
}

function kindLabel(annotation: Annotation): string {
  if (annotation.targetType === 'image') return '图片摘录';
  if (annotation.targetType === 'mermaid') return '图表摘录';
  if (annotation.targetType === 'pdf_page') return 'PDF 页面';
  return annotation.docKind === 'pdf' ? 'PDF 摘录' : '文字摘录';
}

function shortTime(timestamp: number): string {
  try {
    return new Date(timestamp).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' });
  } catch {
    return '';
  }
}

interface AnnotationCardProps {
  annotation: Annotation;
  unresolved: boolean;
  onJump: (annotation: Annotation) => void;
  onUpdateNote: (id: string, note: string) => Promise<void> | void;
  onDelete: (id: string) => Promise<void> | void;
}

function AnnotationCard({ annotation, unresolved, onJump, onUpdateNote, onDelete }: AnnotationCardProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(annotation.note);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onUpdateNote(annotation.id, draft.trim());
      setEditing(false);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onDelete(annotation.id);
      setEditing(false);
    } finally {
      setBusy(false);
    }
  };

  const isImageKind = annotation.targetType !== 'text';

  return (
    <article className={`annotation-card${unresolved ? ' is-unresolved' : ''}`}>
      <div className="annotation-card-head">
        <span className="annotation-kind">
          {!isImageKind ? <span className={`annotation-color-badge color-${annotation.color}`} aria-hidden="true" /> : null}
          {isImageKind ? <ImageIcon size={12} aria-hidden="true" /> : <Highlighter size={12} aria-hidden="true" />}
          {kindLabel(annotation)}
        </span>
        {unresolved ? <span className="annotation-stale">原文已变更</span> : null}
        <span className="annotation-time">{shortTime(annotation.createdAt)}</span>
      </div>
      <AnnotationThumb annotation={annotation} onJump={() => onJump(annotation)} />
      <button type="button" className="annotation-card-quote" onClick={() => onJump(annotation)} title="定位到原文">
        {annotation.quote || annotation.assetKey || '（无原文）'}
      </button>
      {editing ? (
        <div className="annotation-note-editor">
          <textarea
            className="annotation-note-input"
            aria-label="摘录笔记"
            placeholder="写一句笔记（可选）"
            rows={2}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
          <div className="annotation-note-actions">
            <button type="button" className="btn-ghost" onClick={() => setEditing(false)} disabled={busy}>
              取消
            </button>
            <button type="button" className="btn-primary" onClick={() => void save()} disabled={busy}>
              {busy ? '保存中…' : '保存'}
            </button>
          </div>
        </div>
      ) : annotation.note ? (
        <p className="annotation-note">{annotation.note}</p>
      ) : null}
      <div className="annotation-card-actions">
        <button
          type="button"
          className="icon-btn"
          aria-label="编辑笔记"
          title="编辑笔记"
          onClick={() => {
            setDraft(annotation.note);
            setEditing((value) => !value);
          }}
        >
          <Pencil size={14} aria-hidden="true" />
        </button>
        <button type="button" className="icon-btn" aria-label="删除摘录" title="删除摘录" onClick={() => void remove()} disabled={busy}>
          <Trash2 size={14} aria-hidden="true" />
        </button>
        <span style={{ flex: 1 }} />
        <button type="button" className="annotation-jump-btn" onClick={() => onJump(annotation)}>
          定位原文
        </button>
      </div>
    </article>
  );
}

export function AnnotationsPanel({
  annotations,
  unresolvedIds,
  onJump,
  onUpdateNote,
  onDelete,
  showHeader = true,
  onClose,
}: AnnotationsPanelProps) {
  const [colorFilter, setColorFilter] = useState<AnnotationColor | 'all'>('all');
  const hasTextAnnotations = useMemo(
    () => annotations.some((annotation) => annotation.targetType === 'text'),
    [annotations],
  );
  const filtered = useMemo(() => {
    if (colorFilter === 'all') return annotations;
    return annotations.filter((item) => item.targetType === 'text' && item.color === colorFilter);
  }, [annotations, colorFilter]);

  const body = (
    <nav className="toc-body annotations-body" aria-label="本文摘录">
      {hasTextAnnotations ? (
        <div className="annotation-color-filters" role="group" aria-label="按高亮颜色筛选">
          <button
            type="button"
            className={`annotation-filter-chip${colorFilter === 'all' ? ' is-active' : ''}`}
            aria-pressed={colorFilter === 'all'}
            onClick={() => setColorFilter('all')}
          >
            全部
          </button>
          {ANNOTATION_COLORS.map((item) => (
            <button
              key={item.value}
              type="button"
              className={`annotation-filter-chip${colorFilter === item.value ? ' is-active' : ''}`}
              aria-label={`仅看${item.label}高亮`}
              aria-pressed={colorFilter === item.value}
              onClick={() => setColorFilter((prev) => (prev === item.value ? 'all' : item.value))}
            >
              <span className={`annotation-color-badge color-${item.value}`} aria-hidden="true" />
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
      {annotations.length === 0 ? (
        <p className="toc-empty">还没有摘录。选中文字或长按图片后点「收藏」，就会出现在这里。</p>
      ) : filtered.length === 0 ? (
        <p className="toc-empty">该颜色下还没有摘录。</p>
      ) : (
        <div className="annotation-list">
          {filtered.map((annotation) => (
            <AnnotationCard
              key={annotation.id}
              annotation={annotation}
              unresolved={Boolean(unresolvedIds?.has(annotation.id))}
              onJump={onJump}
              onUpdateNote={onUpdateNote}
              onDelete={onDelete}
            />
          ))}
        </div>
      )}
    </nav>
  );

  if (!showHeader) {
    return <aside className="toc toc-embedded annotations-panel">{body}</aside>;
  }
  return (
    <aside className="toc annotations-panel">
      <div className="toc-head">
        <span className="toc-label">摘录（{annotations.length}）</span>
        {onClose ? (
          <button className="icon-btn" type="button" aria-label="关闭摘录" title="关闭摘录" onClick={onClose}>
            <PanelRight size={17} aria-hidden="true" />
          </button>
        ) : null}
      </div>
      {body}
    </aside>
  );
}
