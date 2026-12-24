import { Calendar, Clock } from 'lucide-react';
import 'katex/dist/katex.min.css';
import { useEffect, useMemo, useRef } from 'react';
import type { MouseEvent } from 'react';
import type { TranslationMode } from '../../shared/translation';
import type { Annotation } from '../../shared/types';
import { safeDecode } from '../../shared/path';
import { resolveTextAnchor } from '../annotations/anchor';
import { applyAnnotationHighlights } from '../annotations/highlight';
import { estimateReadingMinutes } from '../format';
import { geometryTarget, tagBlocks } from '../progress';
import { clearTextMarks, containerText } from '../text-marks';
import type { TranslationStats } from '../translation/controller';
import { useBilingualTranslation } from '../translation/useBilingualTranslation';
import { renderMarkdown, type RenderedMarkdown, type TocItem } from './md-renderer';
import { renderMermaidBlocks } from './mermaid';

export interface MdTranslationHandle {
  retranslate: () => Promise<void>;
  retryFailed: () => void;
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

const copyTimers = new WeakMap<HTMLButtonElement, number>();

async function copyCode(button: HTMLButtonElement): Promise<void> {
  const code = button.closest('.codeblock')?.querySelector('pre code')?.textContent ?? '';
  let copied = false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(code);
      copied = true;
    }
  } catch {
    // Fall back to execCommand on insecure HTTP LAN origins.
  }
  if (!copied) {
    try {
      const textarea = document.createElement('textarea');
      textarea.value = code;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      copied = document.execCommand('copy');
      textarea.remove();
    } catch {
      copied = false;
    }
  }
  const prevTimer = copyTimers.get(button);
  if (prevTimer !== undefined) window.clearTimeout(prevTimer);
  button.textContent = copied ? '已复制' : '复制失败';
  const nextTimer = window.setTimeout(() => {
    button.textContent = '复制';
    copyTimers.delete(button);
  }, 1500);
  copyTimers.set(button, nextTimer);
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

  const { retranslate, retryFailed, startBackground, cancelBackground } = useBilingualTranslation({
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
    onTranslationHandle?.({ retranslate, retryFailed, startBackground, cancelBackground });
    return () => onTranslationHandle?.(null);
  }, [translationEnabled, retranslate, retryFailed, startBackground, cancelBackground, onTranslationHandle]);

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
    const allBlocks = Array.from(container.querySelectorAll<HTMLElement>('[data-block-id]'));
    for (const block of allBlocks) {
      clearTextMarks(block, 'annotation');
      block.removeAttribute('data-has-annotation');
    }
    const blockByAnchor = new Map<string, HTMLElement>();
    for (const block of allBlocks) {
      const id = block.getAttribute('data-block-id');
      if (id) blockByAnchor.set(id, block);
    }

    const assigned = new Map<HTMLElement, Annotation[]>();
    const orphans: Annotation[] = [];
    for (const annotation of annotations) {
      if (annotation.targetType !== 'text') continue;
      const block = blockByAnchor.get(annotation.blockAnchor);
      if (!block) {
        orphans.push(annotation);
        continue;
      }
      const list = assigned.get(block);
      if (list) list.push(annotation);
      else assigned.set(block, [annotation]);
    }

    const unresolved = new Set<string>();
    const toRelocate: Annotation[] = [...orphans];

    for (const [block, items] of assigned) {
      const result = applyAnnotationHighlights(block, items);
      for (const item of result.unresolved) toRelocate.push(item);
    }

    // Cross-block fallback: recover highlights whose block index shifted after document edits.
    if (toRelocate.length > 0 && allBlocks.length > 0) {
      const blockTexts = allBlocks.map((block) => ({ block, text: containerText(block) }));
      const extraByBlock = new Map<HTMLElement, Annotation[]>();
      for (const item of toRelocate) {
        if (!item.quote || item.quote.length < 2) {
          unresolved.add(item.id);
          continue;
        }
        const matched = blockTexts.find(({ text }) => resolveTextAnchor(text, item) !== null);
        if (!matched) {
          unresolved.add(item.id);
          continue;
        }
        const list = extraByBlock.get(matched.block);
        if (list) list.push(item);
        else extraByBlock.set(matched.block, [item]);
      }
      for (const [block, extras] of extraByBlock) {
        const existing = (assigned.get(block) ?? []).filter((item) => !toRelocate.includes(item));
        const result = applyAnnotationHighlights(block, [...existing, ...extras]);
        for (const item of result.unresolved) unresolved.add(item.id);
      }
    }

    for (const block of allBlocks) {
      if (block.querySelector('mark.reader-highlight')) {
        block.setAttribute('data-has-annotation', '1');
      }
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
  const hasH1 = rendered.toc.some((item) => item.level === 1);
  const showFrontmatterTitle = Boolean(frontmatter?.title && !hasH1);

  return (
    <article className="doc md-viewer">
      {showFrontmatterTitle ? <h1 className="doc-fm-title">{frontmatter?.title}</h1> : null}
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
      <div
        ref={contentRef}
        className="md-content"
        onClick={handleClick}
        dangerouslySetInnerHTML={{ __html: rendered.html }}
      />
    </article>
  );
}
