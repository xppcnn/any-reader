import type { ProgressKind } from '../../shared/types';
import { containerText } from '../text-marks';
import { buildTextAnchor, lineAnchor } from './anchor';

export interface SelectionPayload {
  targetType: 'text';
  blockAnchor: string;
  startOffset: number;
  endOffset: number;
  quote: string;
  prefix: string;
  suffix: string;
  surroundingText?: string;
}

export interface SelectionRect {
  top: number;
  left: number;
  width: number;
  height: number;
  bottom: number;
}

export interface SelectionInfo {
  payload: SelectionPayload;
  rect: SelectionRect;
  canCollect: boolean;
}

function elementFor(node: Node): Element | null {
  return node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
}

/** Character offset of a DOM boundary point relative to the start of `root`'s original text (skipping translation nodes). */
export function boundaryOffset(root: Node, node: Node, offset: number): number {
  const range = document.createRange();
  range.setStart(root, 0);
  range.setEnd(node, offset);
  if (root instanceof Element && root.querySelector('[data-bilingual-tr]')) {
    const fragment = range.cloneContents();
    for (const tr of Array.from(fragment.querySelectorAll('[data-bilingual-tr]'))) {
      tr.remove();
    }
    return fragment.textContent?.length ?? 0;
  }
  return range.toString().length;
}

function padRect(rect: DOMRect | null): SelectionRect {
  if (!rect) return { top: 0, left: 0, width: 0, height: 0, bottom: 0 };
  return { top: rect.top, left: rect.left, width: rect.width, height: rect.height, bottom: rect.bottom };
}

function selectionRect(range: Range): SelectionRect {
  try {
    if (typeof range.getBoundingClientRect === 'function') return padRect(range.getBoundingClientRect());
  } catch {
    // jsdom and older browsers may not implement range measurement.
  }
  return { top: 0, left: 0, width: 0, height: 0, bottom: 0 };
}

export interface ResolvedSelectionRoot {
  root: Element;
  blockAnchor: string;
}

/** Finds the text container that owns a selection for the given viewer kind. */
export function resolveSelectionRoot(
  docKind: ProgressKind,
  range: Range,
): ResolvedSelectionRoot | null {
  const startEl = elementFor(range.startContainer);
  const endEl = elementFor(range.endContainer);
  if (!startEl || !endEl) return null;

  if (docKind === 'markdown') {
    if (startEl.closest('[data-bilingual-tr]') || endEl.closest('[data-bilingual-tr]')) return null;
    const block = startEl.closest<HTMLElement>('.md-content [data-block-id]');
    if (!block || !block.contains(endEl) || !block.contains(range.endContainer)) return null;
    // Range endpoints must be inside the block as well (the end element check alone misses text nodes).
    if (!block.contains(range.startContainer) || !block.contains(range.endContainer)) return null;
    const blockAnchor = block.getAttribute('data-block-id') ?? '';
    if (!blockAnchor) return null;
    return { root: block, blockAnchor };
  }

  if (docKind === 'pdf') {
    const pageEl = startEl.closest<HTMLElement>('[data-pdf-page]');
    if (!pageEl) return null;
    const pageNumber = pageEl.getAttribute('data-pdf-page') ?? '';
    if (!pageNumber) return null;
    const layer = pageEl.querySelector<HTMLElement>('.textLayer');
    if (!layer || !layer.contains(range.startContainer) || !layer.contains(range.endContainer)) return null;
    return { root: layer, blockAnchor: `page-${pageNumber}` };
  }

  const root =
    document.querySelector<HTMLElement>('.plain-code code') ?? document.querySelector<HTMLElement>('.plain-code');
  if (!root || !root.contains(range.startContainer) || !root.contains(range.endContainer)) return null;
  return { root, blockAnchor: 'text' };
}

function readFallbackMarkdownSelection(selection: Selection, range: Range): SelectionInfo | null {
  const startEl = elementFor(range.startContainer);
  const endEl = elementFor(range.endContainer);
  if (!startEl || !endEl) return null;
  const startContent = startEl.closest('.md-content');
  const endContent = endEl.closest('.md-content');
  if (!startContent || startContent !== endContent) return null;

  const quote = selection.toString().replace(/\s+/g, ' ').trim();
  if (quote.length < 2 || quote.length > 4000) return null;

  const trHost = startEl.closest<HTMLElement>('[data-bilingual-tr]') ?? endEl.closest<HTMLElement>('[data-bilingual-tr]');
  let blockAnchor = '';
  let surroundingText: string | undefined;

  if (trHost) {
    const trFor = trHost.getAttribute('data-tr-for') ?? '';
    const pairedBlock =
      (trFor ? startContent.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(trFor)}"]`) : null) ??
      (trHost.previousElementSibling instanceof HTMLElement ? trHost.previousElementSibling : null);
    blockAnchor = pairedBlock?.getAttribute('data-block-id') ?? trFor;
    const origText = pairedBlock ? containerText(pairedBlock).replace(/\s+/g, ' ').trim() : '';
    const trText = (trHost.textContent ?? '').replace(/\s+/g, ' ').trim();
    const parts = [origText ? `对应原文：${origText}` : '', trText ? `译文段落：${trText}` : ''].filter(Boolean);
    if (parts.length > 0) surroundingText = parts.join('\n').slice(0, 1800);
  } else {
    const startBlock = startEl.closest<HTMLElement>('.md-content [data-block-id]');
    blockAnchor = startBlock?.getAttribute('data-block-id') ?? '';
  }

  return {
    payload: {
      targetType: 'text',
      blockAnchor,
      startOffset: 0,
      endOffset: 0,
      quote,
      prefix: '',
      suffix: '',
      surroundingText,
    },
    rect: selectionRect(range),
    canCollect: false,
  };
}

/** Reads the current window selection inside a viewer and returns an annotation payload. */
export function readSelection(docKind: ProgressKind): SelectionInfo | null {
  if (typeof window === 'undefined') return null;
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  if (range.collapsed) return null;
  const resolved = resolveSelectionRoot(docKind, range);
  if (!resolved) {
    return docKind === 'markdown' ? readFallbackMarkdownSelection(selection, range) : null;
  }

  const fullText = containerText(resolved.root);
  let start = boundaryOffset(resolved.root, range.startContainer, range.startOffset);
  let end = boundaryOffset(resolved.root, range.endContainer, range.endOffset);
  if (end <= start) return null;
  start = Math.min(fullText.length, Math.max(0, start));
  end = Math.min(fullText.length, Math.max(0, end));
  while (start < end && /\s/.test(fullText[start] ?? '')) start += 1;
  while (end > start && /\s/.test(fullText[end - 1] ?? '')) end -= 1;
  const quote = fullText.slice(start, end);
  if (quote.length < 2 || quote.length > 4000) return null;
  const anchor = buildTextAnchor(fullText, start, end);
  if (!anchor) return null;

  const blockAnchor = docKind === 'text' ? lineAnchor(fullText, start) : resolved.blockAnchor;
  const rect = selectionRect(range);
  return {
    payload: {
      targetType: 'text',
      blockAnchor,
      startOffset: anchor.startOffset,
      endOffset: anchor.endOffset,
      quote: anchor.quote,
      prefix: anchor.prefix,
      suffix: anchor.suffix,
    },
    rect,
    canCollect: true,
  };
}

/** True for touch-first / narrow viewports where the action bar docks to the bottom. */
export function prefersBottomActionBar(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  if (window.innerWidth < 768) return true;
  try {
    return window.matchMedia('(pointer: coarse)').matches;
  } catch {
    return false;
  }
}
