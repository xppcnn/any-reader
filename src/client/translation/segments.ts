import {
  hashTranslationSource,
  normalizeTranslationSource,
  shouldTranslateEnToZh,
  type TranslationMode,
  type TranslationSegmentKind,
} from '../../shared/translation';

export type SegmentStatus = 'idle' | 'loading' | 'done' | 'error';

export interface SegmentRenderState {
  status: SegmentStatus;
  translated?: string;
  error?: string;
}

export interface TranslatableSegment {
  id: string;
  hash: string;
  kind: TranslationSegmentKind;
  sourceText: string;
  /** The original prose element (e.g. p, h2, li, td) used for viewport observation & hide-in-translated mode. */
  sourceEl: HTMLElement;
  /** Wrapper holding original inline content when sourceEl is a tight li/td/th; null when sourceEl itself is hidden. */
  origWrapEl: HTMLElement | null;
  /** The injected [data-bilingual-tr] node displaying translation / skeleton / error. */
  hostEl: HTMLElement;
  /** Cloned inline <code> placeholders keyed by index ({{C0}}, {{C1}}...). */
  codeNodes: HTMLElement[];
  /** Cloned inline .katex placeholders keyed by index ({{M0}}, {{M1}}...). */
  mathNodes: HTMLElement[];
  /** True when the segment belongs to a heading (h1-h6). */
  isHeading: boolean;
}

const SKIP_ANCESTOR = '.codeblock, pre, .mermaid-block, .math-block, .katex, [data-bilingual-tr]';
const BLOCK_CHILD_SELECTOR = ':scope > p, :scope > ul, :scope > ol, :scope > blockquote, :scope > .codeblock, :scope > pre, :scope > table, :scope > .mermaid-block, :scope > .math-block, :scope > h1, :scope > h2, :scope > h3, :scope > h4, :scope > h5, :scope > h6';
const PLACEHOLDER_SPLIT_RE = /(\{\{[CM]\d+\}\})/g;
const PLACEHOLDER_PARSE_RE = /^\{\{([CM])(\d+)\}\}$/;

function isNestedBlockNode(node: Node): boolean {
  if (!(node instanceof HTMLElement)) return false;
  const tag = node.tagName;
  if (tag === 'UL' || tag === 'OL' || tag === 'PRE' || tag === 'TABLE' || tag === 'BLOCKQUOTE' || tag === 'P' || tag === 'HR') {
    return true;
  }
  return (
    node.classList.contains('codeblock') ||
    node.classList.contains('mermaid-block') ||
    node.classList.contains('math-block') ||
    node.hasAttribute('data-bilingual-tr')
  );
}

function cloneCleanPlaceholder(el: HTMLElement): HTMLElement {
  const clone = el.cloneNode(true) as HTMLElement;
  for (const mark of Array.from(clone.querySelectorAll<HTMLElement>('mark[data-text-mark]'))) {
    const parent = mark.parentNode;
    if (!parent) continue;
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
    parent.removeChild(mark);
  }
  return clone;
}

function serializeNodes(
  nodes: Node[],
  codeNodes: HTMLElement[],
  mathNodes: HTMLElement[],
): string {
  const parts: string[] = [];
  const walk = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      parts.push(node.textContent ?? '');
      return;
    }
    if (!(node instanceof HTMLElement)) return;
    if (node.hasAttribute('data-bilingual-tr')) return;
    const tag = node.tagName;
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'IMG' || tag === 'SVG' || tag === 'INPUT') return;
    if (tag === 'BR') {
      parts.push('\n');
      return;
    }
    if (tag === 'CODE') {
      const idx = codeNodes.length;
      codeNodes.push(cloneCleanPlaceholder(node));
      parts.push(`{{C${idx}}}`);
      return;
    }
    if (node.classList.contains('katex')) {
      const idx = mathNodes.length;
      mathNodes.push(cloneCleanPlaceholder(node));
      parts.push(`{{M${idx}}}`);
      return;
    }
    for (const child of Array.from(node.childNodes)) {
      walk(child);
    }
  };
  for (const node of nodes) walk(node);
  return normalizeTranslationSource(parts.join(''));
}

function kindForElement(el: HTMLElement): TranslationSegmentKind {
  const tag = el.tagName;
  if (/^H[1-6]$/.test(tag)) return 'heading';
  if (tag === 'LI') return 'list';
  if (tag === 'BLOCKQUOTE') return 'quote';
  if (tag === 'TD' || tag === 'TH') return 'table';
  if (tag === 'FIGCAPTION') return 'caption';
  if (el.closest('blockquote')) return 'quote';
  if (el.closest('li')) return 'list';
  return 'paragraph';
}

function collectDirectInlineNodes(el: HTMLElement): Node[] {
  const inline: Node[] = [];
  let sawContent = false;
  for (const child of Array.from(el.childNodes)) {
    if (isNestedBlockNode(child)) break;
    // Keep leading task-list checkboxes outside .md-tr-orig so checked state stays visible in translated-only mode.
    if (!sawContent && child instanceof HTMLElement && child.tagName === 'INPUT') {
      continue;
    }
    if (!sawContent && child.nodeType === Node.TEXT_NODE && !(child.textContent ?? '').trim()) {
      if (el.querySelector(':scope > input.task-list-item-checkbox')) continue;
    }
    sawContent = true;
    inline.push(child);
  }
  return inline;
}

function ensureInlineWrapper(el: HTMLElement, inlineNodes: Node[]): HTMLElement {
  const existing = el.querySelector<HTMLElement>(':scope > .md-tr-orig');
  if (existing) return existing;
  const wrap = document.createElement('span');
  wrap.className = 'md-tr-orig';
  const first = inlineNodes[0];
  if (first) el.insertBefore(wrap, first);
  else el.appendChild(wrap);
  for (const node of inlineNodes) wrap.appendChild(node);
  return wrap;
}

function createHostElement(
  sourceEl: HTMLElement,
  origWrapEl: HTMLElement | null,
  hash: string,
  kind: TranslationSegmentKind,
  isHeading: boolean,
): HTMLElement {
  const inlineMount = origWrapEl !== null;
  const host = document.createElement(inlineMount ? 'span' : 'div');
  host.className = isHeading
    ? `md-tr md-tr-heading md-tr-${sourceEl.tagName.toLowerCase()}`
    : inlineMount
      ? 'md-tr md-tr-inline'
      : 'md-tr';
  host.setAttribute('data-bilingual-tr', '1');
  host.setAttribute('data-tr-hash', hash);
  host.setAttribute('data-tr-kind', kind);
  const blockId = sourceEl.getAttribute('data-block-id');
  if (blockId) host.setAttribute('data-tr-for', blockId);
  host.hidden = true;

  if (origWrapEl && origWrapEl.parentNode) {
    origWrapEl.parentNode.insertBefore(host, origWrapEl.nextSibling);
  } else if (sourceEl.parentNode) {
    sourceEl.parentNode.insertBefore(host, sourceEl.nextSibling);
  }
  return host;
}

/**
 * Scans rendered Markdown DOM and prepares mount points for every eligible EN->ZH prose segment.
 * Safe to call after clearTranslationDom(); does not alter original text offsets.
 */
export function extractTranslatableSegments(container: HTMLElement): TranslatableSegment[] {
  clearTranslationDom(container);
  const candidates = Array.from(
    container.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6, p, blockquote, li, td, th, figcaption'),
  );
  const segments: TranslatableSegment[] = [];
  let seq = 0;

  for (const el of candidates) {
    if (el.closest(SKIP_ANCESTOR)) continue;
    const tag = el.tagName;

    // Skip container blockquotes that wrap child <p>/<ul>/etc.; translate their children instead.
    if (tag === 'BLOCKQUOTE' && el.querySelector(BLOCK_CHILD_SELECTOR)) continue;

    // Loose list items wrap prose in <p>; translate those <p> children instead.
    const isTightLi = tag === 'LI' && !el.querySelector(':scope > p');
    if (tag === 'LI' && !isTightLi) continue;

    const usesInlineWrap = isTightLi || tag === 'TD' || tag === 'TH';
    const targetNodes = usesInlineWrap ? collectDirectInlineNodes(el) : Array.from(el.childNodes);
    if (targetNodes.length === 0) continue;

    const codeNodes: HTMLElement[] = [];
    const mathNodes: HTMLElement[] = [];
    const sourceText = serializeNodes(targetNodes, codeNodes, mathNodes);
    if (!shouldTranslateEnToZh(sourceText)) continue;

    const hash = hashTranslationSource(sourceText);
    const kind = kindForElement(el);
    const isHeading = /^H[1-6]$/.test(tag);
    const origWrapEl = usesInlineWrap ? ensureInlineWrapper(el, targetNodes) : null;
    const hostEl = createHostElement(el, origWrapEl, hash, kind, isHeading);

    segments.push({
      id: `seg-${seq}`,
      hash,
      kind,
      sourceText,
      sourceEl: el,
      origWrapEl,
      hostEl,
      codeNodes,
      mathNodes,
      isHeading,
    });
    seq += 1;
  }

  return segments;
}

/** Safely appends translated text and cloned <code>/.katex placeholders without using innerHTML. */
function appendSafeTranslatedContent(
  target: HTMLElement,
  translated: string,
  codeNodes: HTMLElement[],
  mathNodes: HTMLElement[],
): void {
  const pieces = translated.split(PLACEHOLDER_SPLIT_RE);
  for (const piece of pieces) {
    if (!piece) continue;
    const match = PLACEHOLDER_PARSE_RE.exec(piece);
    if (match) {
      const kind = match[1];
      const index = Number(match[2]);
      const source = kind === 'C' ? codeNodes[index] : mathNodes[index];
      if (source) {
        target.appendChild(source.cloneNode(true));
        continue;
      }
    }
    target.appendChild(document.createTextNode(piece));
  }
}

export function renderSegmentTranslation(
  segment: TranslatableSegment,
  state: SegmentRenderState,
  mode: TranslationMode,
  onRetry?: (segment: TranslatableSegment) => void,
): void {
  const { hostEl, sourceEl, origWrapEl } = segment;
  hostEl.replaceChildren();
  hostEl.dataset.trStatus = state.status;

  if (mode === 'original') {
    hostEl.hidden = true;
    sourceEl.removeAttribute('data-tr-orig-hidden');
    origWrapEl?.removeAttribute('data-tr-orig-hidden');
    return;
  }

  if (state.status === 'done' && state.translated) {
    appendSafeTranslatedContent(hostEl, state.translated, segment.codeNodes, segment.mathNodes);
    hostEl.hidden = false;
    const hideOrig = mode === 'translated';
    const origTarget = origWrapEl ?? sourceEl;
    if (hideOrig) origTarget.setAttribute('data-tr-orig-hidden', '1');
    else origTarget.removeAttribute('data-tr-orig-hidden');
    return;
  }

  // Pending/loading/error always keep original prose visible so no blank holes appear in translated-only mode.
  sourceEl.removeAttribute('data-tr-orig-hidden');
  origWrapEl?.removeAttribute('data-tr-orig-hidden');

  if (state.status === 'loading') {
    const skel = document.createElement('span');
    skel.className = 'md-tr-skeleton';
    skel.setAttribute('aria-label', '正在翻译');
    const line1 = document.createElement('span');
    line1.className = 'md-tr-skeleton-line';
    const line2 = document.createElement('span');
    line2.className = 'md-tr-skeleton-line md-tr-skeleton-short';
    skel.appendChild(line1);
    skel.appendChild(line2);
    hostEl.appendChild(skel);
    hostEl.hidden = false;
    return;
  }

  if (state.status === 'error') {
    const row = document.createElement('span');
    row.className = 'md-tr-error';
    const msg = document.createElement('span');
    msg.textContent = state.error || '该段翻译失败';
    row.appendChild(msg);
    if (onRetry) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'md-tr-retry';
      btn.textContent = '重试';
      btn.addEventListener('click', (event) => {
        event.stopPropagation();
        onRetry(segment);
      });
      row.appendChild(btn);
    }
    hostEl.appendChild(row);
    hostEl.hidden = false;
    return;
  }

  hostEl.hidden = true;
}

export function setTranslationDisplayMode(
  container: HTMLElement,
  segments: TranslatableSegment[],
  mode: TranslationMode,
): void {
  if (mode === 'original') {
    container.removeAttribute('data-tr-mode');
  } else {
    container.setAttribute('data-tr-mode', mode);
  }
  for (const segment of segments) {
    const status = (segment.hostEl.dataset.trStatus as SegmentStatus | undefined) ?? 'idle';
    const origTarget = segment.origWrapEl ?? segment.sourceEl;
    if (mode === 'original') {
      segment.hostEl.hidden = true;
      origTarget.removeAttribute('data-tr-orig-hidden');
    } else if (status === 'done') {
      segment.hostEl.hidden = false;
      if (mode === 'translated') origTarget.setAttribute('data-tr-orig-hidden', '1');
      else origTarget.removeAttribute('data-tr-orig-hidden');
    } else if (status === 'loading' || status === 'error') {
      segment.hostEl.hidden = false;
      origTarget.removeAttribute('data-tr-orig-hidden');
    } else {
      segment.hostEl.hidden = true;
      origTarget.removeAttribute('data-tr-orig-hidden');
    }
  }
}

export function clearTranslationDom(container: HTMLElement): void {
  container.removeAttribute('data-tr-mode');
  for (const tr of Array.from(container.querySelectorAll<HTMLElement>('[data-bilingual-tr]'))) {
    tr.remove();
  }
  for (const hidden of Array.from(container.querySelectorAll<HTMLElement>('[data-tr-orig-hidden]'))) {
    hidden.removeAttribute('data-tr-orig-hidden');
  }
  for (const wrap of Array.from(container.querySelectorAll<HTMLElement>('.md-tr-orig'))) {
    const parent = wrap.parentNode;
    if (!parent) continue;
    while (wrap.firstChild) parent.insertBefore(wrap.firstChild, wrap);
    wrap.remove();
  }
}
