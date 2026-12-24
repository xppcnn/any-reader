import { ChevronLeft, ChevronRight } from 'lucide-react';
import { stripExtension } from '../bookshelf';
import type { SiblingDoc } from '../navigation';

export interface ChapterNavProps {
  prev: SiblingDoc | null;
  next: SiblingDoc | null;
  onSelect: (path: string) => void;
}

export function ChapterNav({ prev, next, onSelect }: ChapterNavProps) {
  if (!prev && !next) return null;

  return (
    <nav className="chapter-nav" aria-label="章节切换">
      {prev ? (
        <button
          type="button"
          className="chapter-nav-btn is-prev"
          title={`上一篇：${prev.name}（Alt+←）`}
          onClick={() => onSelect(prev.path)}
        >
          <span className="chapter-nav-kicker">
            <ChevronLeft size={14} aria-hidden="true" />
            上一篇
          </span>
          <span className="chapter-nav-title">{stripExtension(prev.name)}</span>
        </button>
      ) : (
        <span className="chapter-nav-spacer" aria-hidden="true" />
      )}
      {next ? (
        <button
          type="button"
          className="chapter-nav-btn is-next"
          title={`下一篇：${next.name}（Alt+→）`}
          onClick={() => onSelect(next.path)}
        >
          <span className="chapter-nav-kicker">
            下一篇
            <ChevronRight size={14} aria-hidden="true" />
          </span>
          <span className="chapter-nav-title">{stripExtension(next.name)}</span>
        </button>
      ) : (
        <span className="chapter-nav-spacer" aria-hidden="true" />
      )}
    </nav>
  );
}
