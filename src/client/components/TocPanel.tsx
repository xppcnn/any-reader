import { PanelRight } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { geometryTarget } from '../progress';
import type { TocItem } from '../viewers/md-renderer';

export interface TocPanelProps {
  toc: TocItem[];
  onClose?: () => void;
  onSelect?: () => void;
  showHeader?: boolean;
}

export function TocPanel({ toc, onClose, onSelect, showHeader = true }: TocPanelProps) {
  const [activeId, setActiveId] = useState<string | null>(toc[0]?.id ?? null);
  const navRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    setActiveId(toc[0]?.id ?? null);
  }, [toc]);

  useEffect(() => {
    const scroller = document.querySelector<HTMLElement>('.article-scroll');
    if (!scroller) return;
    let frame: number | null = null;
    const update = () => {
      frame = null;
      const headings = Array.from(scroller.querySelectorAll<HTMLElement>('.md-content h1, .md-content h2, .md-content h3'));
      if (headings.length === 0) {
        setActiveId(null);
        return;
      }
      const scrollerTop = scroller.getBoundingClientRect().top;
      let current = headings[0]?.id ?? null;
      for (const heading of headings) {
        if (!heading.id) continue;
        if (geometryTarget(heading).getBoundingClientRect().top - scrollerTop <= 96) current = heading.id;
        else break;
      }
      setActiveId(current);
    };
    const schedule = () => {
      if (frame !== null) return;
      frame = window.requestAnimationFrame(update);
    };
    update();
    scroller.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    const timer = window.setTimeout(update, 400);
    return () => {
      if (frame !== null) window.cancelAnimationFrame(frame);
      scroller.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      window.clearTimeout(timer);
    };
  }, [toc]);

  useEffect(() => {
    if (!activeId) return;
    const active = navRef.current?.querySelector<HTMLElement>('a.active');
    if (active && typeof active.scrollIntoView === 'function') {
      active.scrollIntoView({ block: 'nearest' });
    }
  }, [activeId]);

  const handleSelect = (id: string) => {
    const element = document.getElementById(id);
    if (element) geometryTarget(element).scrollIntoView({ block: 'start', behavior: 'smooth' });
    onSelect?.();
  };

  return (
    <aside className={`toc${showHeader ? '' : ' toc-embedded'}`}>
      {showHeader ? (
        <div className="toc-head">
          <span className="toc-label">本页大纲</span>
          {onClose ? (
            <button className="icon-btn" type="button" aria-label="折叠大纲" title="折叠大纲" onClick={onClose}>
              <PanelRight size={17} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      ) : null}
      <nav ref={navRef} className="toc-body" aria-label="文章大纲">
        {toc.length === 0 ? (
          <p className="toc-empty">本文没有标题</p>
        ) : (
          <ul className="toc-list">
            {toc.map((item) => (
              <li key={item.id} className={`level-${item.level}${item.level === 3 ? ' sub' : ''}`}>
                <a
                  href={`#${item.id}`}
                  className={item.id === activeId ? 'active' : undefined}
                  onClick={(event) => {
                    event.preventDefault();
                    handleSelect(item.id);
                  }}
                >
                  {item.text}
                </a>
              </li>
            ))}
          </ul>
        )}
      </nav>
    </aside>
  );
}
