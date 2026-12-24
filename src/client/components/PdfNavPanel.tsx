import { PanelRight } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { PdfOutlineItem } from '../pdf/outline';

export interface PdfNavPanelProps {
  total: number;
  current: number;
  outline?: PdfOutlineItem[];
  onSelect: (page: number) => void;
  onClose?: () => void;
  showHeader?: boolean;
}

export function PdfNavPanel({ total, current, outline = [], onSelect, onClose, showHeader = true }: PdfNavPanelProps) {
  const hasOutline = outline.length > 0;
  const [tab, setTab] = useState<'outline' | 'pages'>(() => (hasOutline ? 'outline' : 'pages'));
  const bodyRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    setTab(hasOutline ? 'outline' : 'pages');
  }, [hasOutline]);

  const activeOutlineId = useMemo(() => {
    if (!hasOutline) return null;
    let candidate: string | null = outline[0]?.id ?? null;
    for (const item of outline) {
      if (item.page <= current) candidate = item.id;
      else break;
    }
    return candidate;
  }, [current, hasOutline, outline]);

  useEffect(() => {
    const active = bodyRef.current?.querySelector<HTMLElement>('button.active');
    if (active && typeof active.scrollIntoView === 'function') {
      active.scrollIntoView({ block: 'nearest' });
    }
  }, [current, tab, activeOutlineId]);

  const pages = Array.from({ length: Math.max(0, total) }, (_, i) => i + 1);
  const activeTab: 'outline' | 'pages' = hasOutline ? tab : 'pages';

  return (
    <aside className={`toc${showHeader ? '' : ' toc-embedded'}`}>
      {showHeader ? (
        <div className="toc-head">
          <span className="toc-label">{hasOutline ? 'PDF 导航' : '页导航'}</span>
          {onClose ? (
            <button className="icon-btn" type="button" aria-label="折叠页导航" title="折叠页导航" onClick={onClose}>
              <PanelRight size={17} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      ) : null}
      {hasOutline ? (
        <div className="pdf-nav-tabs" role="tablist" aria-label="PDF 导航方式">
          <div className="seg">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'outline'}
              aria-pressed={activeTab === 'outline'}
              onClick={() => setTab('outline')}
            >
              目录
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'pages'}
              aria-pressed={activeTab === 'pages'}
              onClick={() => setTab('pages')}
            >
              页码
            </button>
          </div>
        </div>
      ) : null}
      <nav ref={bodyRef} className="toc-body pdf-nav-body" aria-label="PDF 导航">
        {activeTab === 'outline' ? (
          <ul className="pdf-outline-list">
            {outline.map((item) => {
              const active = item.id === activeOutlineId;
              return (
                <li key={item.id} className={`pdf-outline-level-${Math.min(item.level, 2)}`}>
                  <button
                    type="button"
                    className={active ? 'active' : undefined}
                    aria-current={active ? 'location' : undefined}
                    onClick={() => onSelect(item.page)}
                    title={`${item.title}（第 ${item.page} 页）`}
                  >
                    <span className="pdf-outline-title">{item.title}</span>
                    <span className="pdf-outline-page">{item.page}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : pages.length === 0 ? (
          <p className="toc-empty">正在读取页数…</p>
        ) : (
          <ol className="pdf-nav-list">
            {pages.map((page) => (
              <li key={page}>
                <button
                  type="button"
                  className={page === current ? 'active' : undefined}
                  aria-current={page === current ? 'page' : undefined}
                  onClick={() => onSelect(page)}
                >
                  第 {page} 页
                </button>
              </li>
            ))}
          </ol>
        )}
      </nav>
    </aside>
  );
}
