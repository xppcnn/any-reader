import { Download, Highlighter, Image as ImageIcon, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Annotation, AnnotationColor } from '../../shared/types';
import { ApiRequestError, deleteAnnotation, fetchAnnotations } from '../api';
import { ANNOTATION_COLORS } from '../annotations/colors';
import { buildAnnotationsMarkdown } from '../annotations/export';
import { AnnotationThumb } from './AnnotationThumb';

export interface GlobalAnnotationsViewProps {
  onOpenAnnotation: (annotation: Annotation) => void;
  onUnauthorized: () => void;
}

function matchesQuery(annotation: Annotation, query: string): boolean {
  if (!query) return true;
  const haystack = [
    annotation.quote,
    annotation.note,
    annotation.assetKey,
    annotation.docPath,
    ...annotation.qa.flatMap((turn) => [turn.question, turn.answer]),
  ]
    .join('\n')
    .toLowerCase();
  return haystack.includes(query);
}

export function GlobalAnnotationsView({ onOpenAnnotation, onUnauthorized }: GlobalAnnotationsViewProps) {
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [colorFilter, setColorFilter] = useState<AnnotationColor | 'all'>('all');
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    setError('');
    fetchAnnotations()
      .then((list) => {
        if (cancelled) return;
        setAnnotations(list);
        setStatus('ready');
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof ApiRequestError && err.status === 401) {
          onUnauthorized();
          return;
        }
        setError(err instanceof Error && err.message ? err.message : '摘录加载失败');
        setStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, [reloadToken, onUnauthorized]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return annotations.filter((item) => {
      if (colorFilter !== 'all' && (item.targetType !== 'text' || item.color !== colorFilter)) return false;
      return matchesQuery(item, needle);
    });
  }, [annotations, colorFilter, query]);

  const groups = useMemo(() => {
    const map = new Map<string, Annotation[]>();
    for (const item of filtered) {
      const list = map.get(item.docPath);
      if (list) list.push(item);
      else map.set(item.docPath, [item]);
    }
    return Array.from(map.entries());
  }, [filtered]);

  const docCount = new Set(filtered.map((item) => item.docPath)).size;

  const handleDelete = useCallback(
    async (annotation: Annotation) => {
      try {
        await deleteAnnotation(annotation.id);
        setAnnotations((prev) => prev.filter((item) => item.id !== annotation.id));
      } catch (err: unknown) {
        if (err instanceof ApiRequestError && err.status === 401) {
          onUnauthorized();
          return;
        }
        setError(err instanceof Error && err.message ? err.message : '删除失败');
      }
    },
    [onUnauthorized],
  );

  const handleExport = () => {
    const markdown = buildAnnotationsMarkdown(filtered);
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'any-reader-annotations.md';
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="shelf-wrap annotations-view">
      <div className="shelf-head annotations-view-head">
        <div>
          <h1 className="shelf-title">摘录</h1>
          <p className="shelf-sub">
            {filtered.length} 条摘录 · 来自 {docCount} 篇文档
          </p>
        </div>
        <div className="annotations-view-tools">
          <input
            className="annotations-search"
            type="search"
            aria-label="搜索摘录"
            placeholder="搜索引文、笔记或问答…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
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
          <button type="button" className="btn-ghost" onClick={handleExport} disabled={filtered.length === 0}>
            <Download size={15} aria-hidden="true" />
            导出 Markdown
          </button>
          <button type="button" className="icon-btn" aria-label="刷新摘录" title="刷新" onClick={() => setReloadToken((v) => v + 1)}>
            <Highlighter size={16} aria-hidden="true" />
          </button>
        </div>
      </div>

      {status === 'loading' ? <div className="doc-state">正在读取摘录…</div> : null}
      {status === 'error' ? (
        <div className="doc-state error-state">
          <p>{error}</p>
          <button type="button" className="btn-ghost" onClick={() => setReloadToken((v) => v + 1)}>
            重试
          </button>
        </div>
      ) : null}
      {status === 'ready' && error ? <p className="shelf-error">{error}</p> : null}
      {status === 'ready' && filtered.length === 0 ? (
        <div className="doc-state">
          {annotations.length === 0 ? '还没有摘录。阅读时选中文字或长按图片，点「收藏」即可。' : '没有匹配的摘录。'}
        </div>
      ) : null}

      {status === 'ready'
        ? groups.map(([docPath, items]) => (
            <section key={docPath} className="annotations-group">
              <h2 className="shelf-section-title">{docPath}</h2>
              <div className="annotations-grid">
                {items.map((annotation) => (
                  <article key={annotation.id} className="annotation-card">
                    <div className="annotation-card-head">
                      <span className="annotation-kind">
                        {annotation.targetType === 'text' ? (
                          <span className={`annotation-color-badge color-${annotation.color}`} aria-hidden="true" />
                        ) : null}
                        {annotation.targetType === 'text' ? (
                          <Highlighter size={12} aria-hidden="true" />
                        ) : (
                          <ImageIcon size={12} aria-hidden="true" />
                        )}
                        {annotation.targetType === 'text'
                          ? annotation.docKind === 'pdf'
                            ? 'PDF 摘录'
                            : '文字摘录'
                          : annotation.targetType === 'image'
                            ? '图片摘录'
                            : '图表摘录'}
                      </span>
                      <span className="annotation-time">
                        {new Date(annotation.updatedAt).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' })}
                      </span>
                    </div>
                    <AnnotationThumb annotation={annotation} onJump={() => onOpenAnnotation(annotation)} />
                    <button
                      type="button"
                      className="annotation-card-quote"
                      onClick={() => onOpenAnnotation(annotation)}
                      title="打开原文并定位"
                    >
                      {annotation.quote || annotation.assetKey || '（无原文）'}
                    </button>
                    {annotation.note ? <p className="annotation-note">{annotation.note}</p> : null}
                    {annotation.qa.length > 0 ? (
                      <p className="annotation-note annotation-qa-summary">含 AI 问答 · {annotation.qa.length} 轮</p>
                    ) : null}
                    <div className="annotation-card-actions">
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label="删除摘录"
                        title="删除摘录"
                        onClick={() => void handleDelete(annotation)}
                      >
                        <Trash2 size={14} aria-hidden="true" />
                      </button>
                      <span style={{ flex: 1 }} />
                      <button type="button" className="annotation-jump-btn" onClick={() => onOpenAnnotation(annotation)}>
                        打开原文
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            </section>
          ))
        : null}
    </div>
  );
}
