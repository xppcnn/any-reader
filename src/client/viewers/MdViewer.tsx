import { Calendar, Clock } from 'lucide-react';
import 'katex/dist/katex.min.css';
import { useEffect, useMemo, useRef } from 'react';
import type { MouseEvent } from 'react';
import type { TranslationMode } from '../../shared/translation';
import type { Annotation } from '../../shared/types';
import { safeDecode } from '../../shared/path';
import { applyAnnotationHighlights } from '../annotations/highlight';
import { estimateReadingMinutes } from '../format';
import { geometryTarget, tagBlocks } from '../progress';
import { clearTextMarks } from '../text-marks';
import type { TranslationStats } from '../translation/controller';
import { useBilingualTranslation } from '../translation/useBilingualTranslation';
import { renderMarkdown, type RenderedMarkdown, type TocItem } from './md-renderer';
import { renderMermaidBlocks } from './mermaid';

export interface MdTranslationHandle {
  retranslate: () => Promise<void>;
  startBackground: () => Promise<void>;
  cancelBackground: () => Promise<void>;
}

export interface MdViewerProps {
  docPath: string;
  content?: string;
  rendered?: RenderedMarkdown;
  minutes?: number;
  theme: 'light' | 'dark';
  initialHash?: string;
  onOpenDoc: (path: string, hash?: string) => void;
  onTocChange?: (toc: TocItem[]) => void;
  onReady?: () => void;
  annotations?: Annotation[];
  onAnnotationClick?: (annotation: Annotation, element: HTMLElement) => void;
  onUnresolved?: (ids: Set<string>) => void;
  translationMode?: TranslationMode;
  translationEnabled?: boolean;
  translationBarOpen?: boolean;
  onTranslationStats?: (stats: TranslationStats) => void;
  onTranslationHandle?: (handle: MdTranslationHandle | null) => void;
  onUnauthorized?: () => void;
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

export function MdViewer({
  docPath,
  content,
  rendered: renderedProp,
  minutes: minutesProp,
  theme,
  initialHash,
  onOpenDoc,
  onTocChange,
  onReady,
  annotations = [],
  onAnnotationClick,
  onUnresolved,
  translationMode = 'original',
  translationEnabled = false,
  translationBarOpen = false,
  onTranslationStats,
  onTranslationHandle,
  onUnauthorized,
}: MdViewerProps) {
  const rendered = useMemo(
    () => renderedProp ?? renderMarkdown(content ?? '', { docPath }),
    [renderedProp, content, docPath],
  );
  const minutes = useMemo(
    () => minutesProp ?? estimateReadingMinutes(content ?? ''),
    [minutesProp, content],
  );

  const contentRef = useRef<HTMLDivElement | null>(null);
  const onUnresolvedRef = useRef(onUnresolved);
  onUnresolvedRef.current = onUnresolved;
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;

  useEffect(() => {
    onTocChange?.(rendered.toc);
  }, [rendered.toc, onTocChange]);

  const { retranslate, startBackground, cancelBackground } = useBilingualTranslation({
    docPath,
    renderedHtml: rendered.html,
    contentRef,
    mode: translationMode,
    enabled: translationEnabled,
    barOpen: translationBarOpen,
    onStatsChange: onTranslationStats,
    onUnauthorized,
  });

  useEffect(() => {
    if (!translationEnabled) {
      onTranslationHandle?.(null);
      return;
    }
    onTranslationHandle?.({ retranslate, startBackground, cancelBackground });
    return () => onTranslationHandle?.(null);
  }, [translationEnabled, retranslate, startBackground, cancelBackground, onTranslationHandle]);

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
    if (target) geometryTarget(target).scrollIntoView({ block: 'start' });
  }, [docPath, initialHash, rendered.html]);

  useEffect(() => {
    const container = contentRef.current;
    if (!container) return;
    tagBlocks(container);
    for (const block of Array.from(container.querySelectorAll<HTMLElement>('[data-block-id]'))) {
      clearTextMarks(block, 'annotation');
    }
    const unresolved = new Set<string>();
    const byBlock = new Map<string, Annotation[]>();
    for (const annotation of annotations) {
      if (annotation.targetType !== 'text') continue;
      const list = byBlock.get(annotation.blockAnchor);
      if (list) list.push(annotation);
      else byBlock.set(annotation.blockAnchor, [annotation]);
    }
    for (const [anchor, items] of byBlock) {
      const block = container.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(anchor)}"]`);
      if (!block) {
        for (const item of items) unresolved.add(item.id);
        continue;
      }
      const result = applyAnnotationHighlights(block, items);
      for (const item of result.unresolved) unresolved.add(item.id);
    }
    for (const el of Array.from(container.querySelectorAll<HTMLElement>('img[data-r2-key], .mermaid-block[data-mermaid-hash]'))) {
      const isMermaid = el.classList.contains('mermaid-block');
      const key = el.getAttribute(isMermaid ? 'data-mermaid-hash' : 'data-r2-key');
      const collected = annotations.find(
        (annotation) =>
          annotation.assetKey === key &&
          annotation.targetType === (isMermaid ? 'mermaid' : 'image'),
      );
      if (collected) {
        el.setAttribute('data-annotated', 'true');
        el.setAttribute('data-annotation-id', collected.id);
      } else {
        el.removeAttribute('data-annotated');
        el.removeAttribute('data-annotation-id');
      }
    }
    onUnresolvedRef.current?.(unresolved);
    onReadyRef.current?.();
  }, [rendered.html, annotations]);

  const handleClick = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;

    const mark = target.closest<HTMLElement>('mark.reader-highlight[data-annotation-id]');
    if (mark) {
      const id = mark.getAttribute('data-annotation-id');
      const annotation = id ? annotations.find((item) => item.id === id) : undefined;
      if (annotation) {
        onAnnotationClick?.(annotation, mark);
        return;
      }
    }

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
