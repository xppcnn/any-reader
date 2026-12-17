import { Calendar, Clock } from 'lucide-react';
import { useEffect, useMemo, useRef } from 'react';
import type { MouseEvent } from 'react';
import { safeDecode } from '../../shared/path';
import { estimateReadingMinutes } from '../format';
import { renderMarkdown } from './md-renderer';
import { renderMermaidBlocks } from './mermaid';

export interface MdViewerProps {
  docPath: string;
  source: string;
  theme: 'light' | 'dark';
  initialHash?: string;
  onOpenDoc: (path: string, hash?: string) => void;
}

async function copyCode(button: HTMLButtonElement): Promise<void> {
  const code = button.closest('.codeblock')?.querySelector('pre code')?.textContent ?? '';
  try {
    await navigator.clipboard.writeText(code);
    const original = button.textContent;
    button.textContent = '已复制';
    window.setTimeout(() => {
      button.textContent = original;
    }, 1500);
  } catch {
    // Clipboard may be unavailable on insecure origins; keep the button silent.
  }
}

export function MdViewer({ docPath, source, theme, initialHash, onOpenDoc }: MdViewerProps) {
  const rendered = useMemo(() => renderMarkdown(source, { docPath }), [source, docPath]);
  const contentRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const container = contentRef.current;
    if (!container || !rendered.hasMermaid) return;
    void renderMermaidBlocks(container, theme);
  }, [rendered.html, rendered.hasMermaid, theme]);

  useEffect(() => {
    const container = contentRef.current;
    if (!container) return;
    if (!initialHash) {
      container.closest('.article-scroll')?.scrollTo({ top: 0 });
      return;
    }
    const id = safeDecode(initialHash);
    const target = document.getElementById(id) ?? document.getElementById(initialHash);
    target?.scrollIntoView({ block: 'start' });
  }, [docPath, initialHash, rendered.html]);

  const handleClick = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;

    const copyButton = target.closest<HTMLButtonElement>('[data-copy-code]');
    if (copyButton) {
      void copyCode(copyButton);
      return;
    }

    const link = target.closest<HTMLAnchorElement>('a[data-internal-md]');
    if (!link) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const key = link.getAttribute('data-internal-md');
    if (!key) return;
    onOpenDoc(key, link.getAttribute('data-internal-hash') ?? undefined);
  };

  const frontmatter = rendered.frontmatter;
  const tags = frontmatter?.tags ?? [];
  const showMeta = Boolean(frontmatter && (frontmatter.title || frontmatter.date || tags.length > 0 || frontmatter.description));
  const minutes = estimateReadingMinutes(source);

  return (
    <article className="doc md-viewer">
      {showMeta ? (
        <div className="doc-meta">
          {frontmatter?.date ? (
            <span className="meta-item">
              <Calendar size={13} aria-hidden="true" />
              {frontmatter.date}
            </span>
          ) : null}
          <span className="meta-item">
            <Clock size={13} aria-hidden="true" />约 {minutes} 分钟
          </span>
          {tags.map((tag) => (
            <span className="tag" key={tag}>
              {tag}
            </span>
          ))}
          {frontmatter?.description ? <span className="meta-description">{frontmatter.description}</span> : null}
        </div>
      ) : null}
      <div
        ref={contentRef}
        className="md-content"
        onClick={handleClick}
        dangerouslySetInnerHTML={{ __html: rendered.html }}
      />
    </article>
  );
}
