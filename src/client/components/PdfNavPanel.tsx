import { PanelRight } from 'lucide-react';

export interface PdfNavPanelProps {
  total: number;
  current: number;
  onSelect: (page: number) => void;
  onClose?: () => void;
  showHeader?: boolean;
}

export function PdfNavPanel({ total, current, onSelect, onClose, showHeader = true }: PdfNavPanelProps) {
  const pages = Array.from({ length: Math.max(0, total) }, (_, i) => i + 1);
  return (
    <aside className={`toc${showHeader ? '' : ' toc-embedded'}`}>
      {showHeader ? (
        <div className="toc-head">
          <span className="toc-label">页导航</span>
          {onClose ? (
            <button className="icon-btn" type="button" aria-label="折叠页导航" title="折叠页导航" onClick={onClose}>
              <PanelRight size={17} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      ) : null}
      <nav className="toc-body pdf-nav-body" aria-label="PDF 页导航">
        {pages.length === 0 ? (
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
