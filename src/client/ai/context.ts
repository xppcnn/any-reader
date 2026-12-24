import type { AskTargetType, ProgressKind } from '../../shared/types';
import type { SelectionPayload } from '../annotations/selection';

export interface AskTarget {
  targetType: AskTargetType;
  blockAnchor: string;
  startOffset: number;
  endOffset: number;
  quote: string;
  prefix: string;
  suffix: string;
  assetKey: string;
  sectionTitle: string;
  surroundingText: string;
  mermaidSource?: string;
  imageKey?: string;
  imageDataUrl?: string;
  documentText?: string;
  documentTruncated?: boolean;
  previewSrc: string | null;
  previewKind: 'image' | 'mermaid' | 'text' | 'pdf_page' | 'free';
}

const MAX_CONTEXT_CHARS = 1800;
export const MAX_FULL_DOC_CHARS = 24000;
const IMAGE_EXTENSIONS: Record<string, boolean> = { png: true, jpg: true, jpeg: true, webp: true, gif: true };

function blockText(element: Element | null): string {
  if (!element || element.matches('img, .mermaid-block, script, style, svg')) return '';
  return (element.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/** Collects sibling blocks around a block element, trimmed to maxChars. */
export function collectSiblingContext(block: Element | null, maxChars = MAX_CONTEXT_CHARS): string {
  if (!block?.parentElement) return '';
  const siblings = Array.from(block.parentElement.children);
  const index = siblings.indexOf(block);
  if (index < 0) return '';
  const parts: string[] = [];
  for (let offset = -2; offset <= 2; offset += 1) {
    const sibling = siblings[index + offset] ?? null;
    const text = blockText(sibling);
    if (text) parts.push(text);
  }
  const joined = parts.join('\n');
  if (joined.length <= maxChars) return joined;
  const blockPos = Math.max(0, joined.indexOf(blockText(block)));
  const start = Math.max(0, Math.min(joined.length - maxChars, blockPos - Math.floor(maxChars / 3)));
  return joined.slice(start, start + maxChars);
}

/** Nearest heading text before a block inside the rendered Markdown. */
export function sectionTitleFor(block: Element | null): string {
  if (!block?.parentElement) return '';
  const container = block.closest('.md-content') ?? block.parentElement;
  const headings = Array.from(container.querySelectorAll<HTMLElement>('h1, h2, h3'));
  let title = '';
  for (const heading of headings) {
    const position = heading.compareDocumentPosition(block);
    if (position & Node.DOCUMENT_POSITION_FOLLOWING) title = (heading.textContent ?? '').trim();
    if (heading === block) break;
  }
  if (!title) {
    const ownerHeading = block.closest('h1, h2, h3');
    if (ownerHeading) title = (ownerHeading.textContent ?? '').trim();
  }
  return title.slice(0, 200);
}

function windowText(fullText: string, start: number, end: number, maxChars: number): string {
  const half = Math.floor((maxChars - (end - start)) / 2);
  const from = Math.max(0, start - Math.max(0, half));
  const to = Math.min(fullText.length, end + Math.max(0, half));
  return fullText.slice(from, to);
}

export function contextFromTextSelection(payload: SelectionPayload, docPath: string, docKind: ProgressKind): AskTarget {
  let surroundingText = '';
  let sectionTitle = '';
  const anchor = payload.blockAnchor;
  if (docKind === 'markdown') {
    const block = payload.blockAnchor
      ? document.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(payload.blockAnchor)}"]`)
      : null;
    const sibling = collectSiblingContext(block);
    surroundingText = payload.surroundingText
      ? [payload.surroundingText, sibling].filter(Boolean).join('\n\n').slice(0, MAX_CONTEXT_CHARS)
      : sibling;
    sectionTitle = sectionTitleFor(block);
  } else if (docKind === 'pdf') {
    const match = /^page-(\d+)$/.exec(payload.blockAnchor);
    const page = match?.[1] ?? '';
    const layer = page ? document.querySelector<HTMLElement>(`[data-pdf-page="${page}"] .textLayer`) : null;
    const fullText = layer?.textContent ?? '';
    surroundingText = windowText(fullText, payload.startOffset, payload.endOffset, 1500);
    sectionTitle = page ? `第 ${page} 页` : '';
  } else {
    const root = document.querySelector<HTMLElement>('.plain-code') ?? null;
    const fullText = root?.textContent ?? '';
    surroundingText = windowText(fullText, payload.startOffset, payload.endOffset, 1500);
    sectionTitle = docPath.slice(docPath.lastIndexOf('/') + 1);
  }
  return {
    targetType: 'text',
    blockAnchor: anchor,
    startOffset: payload.startOffset,
    endOffset: payload.endOffset,
    quote: payload.quote,
    prefix: payload.prefix,
    suffix: payload.suffix,
    assetKey: '',
    sectionTitle,
    surroundingText,
    previewSrc: null,
    previewKind: 'text',
  };
}

async function rasterizeImageSrc(src: string, maxSide = 1536): Promise<string> {
  const image = new Image();
  image.decoding = 'async';
  if (!src.startsWith('/api/') && !src.startsWith('data:') && !src.startsWith('blob:')) image.crossOrigin = 'anonymous';
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error('图片无法读取，可能是外链跨域限制'));
    image.src = src;
  });
  const scale = Math.min(1, maxSide / Math.max(image.naturalWidth || 1, image.naturalHeight || 1));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round((image.naturalWidth || 1) * scale));
  canvas.height = Math.max(1, Math.round((image.naturalHeight || 1) * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('当前浏览器无法压缩图片');
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.82);
}

export interface ImageAskContextInput {
  targetType: 'image' | 'mermaid';
  blockAnchor: string;
  assetKey: string;
  quote: string;
  element: Element;
}

/** Builds the ask target for an image or Mermaid block, uploading only when R2 direct read is not possible. */
export async function buildImageAskTarget(input: ImageAskContextInput): Promise<AskTarget> {
  const block = input.element.closest('[data-block-id]');
  const surroundingText = collectSiblingContext(block);
  const sectionTitle = sectionTitleFor(block);
  if (input.targetType === 'mermaid') {
    const raw = input.element.getAttribute('data-mermaid-source') ?? '';
    let source = raw;
    try {
      source = decodeURIComponent(raw);
    } catch {
      source = raw;
    }
    return {
      targetType: 'mermaid',
      blockAnchor: input.blockAnchor,
      startOffset: 0,
      endOffset: 0,
      quote: input.quote || 'Mermaid 图表',
      prefix: '',
      suffix: '',
      assetKey: input.assetKey,
      sectionTitle,
      surroundingText,
      mermaidSource: source,
      previewSrc: null,
      previewKind: 'mermaid',
    };
  }

  const element = input.element;
  const src = element.getAttribute('src') ?? '';
  let imageKey: string | undefined;
  let imageDataUrl: string | undefined;
  let previewSrc: string | null = src || null;
  const assetKey = input.assetKey;
  const isExternal = /^(https?:)?\/\//i.test(assetKey);
  const extension = assetKey.slice(assetKey.lastIndexOf('.') + 1).toLowerCase();
  if (!isExternal && !assetKey.startsWith('data:') && IMAGE_EXTENSIONS[extension]) {
    imageKey = assetKey;
  } else {
    try {
      imageDataUrl = await rasterizeImageSrc(src);
      previewSrc = imageDataUrl;
    } catch (error: unknown) {
      throw new Error(error instanceof Error && error.message ? error.message : '无法读取这张图片');
    }
  }
  return {
    targetType: 'image',
    blockAnchor: input.blockAnchor,
    startOffset: 0,
    endOffset: 0,
    quote: input.quote || '图片',
    prefix: '',
    suffix: '',
    assetKey,
    sectionTitle,
    surroundingText,
    imageKey,
    imageDataUrl,
    previewSrc,
    previewKind: 'image',
  };
}

export function contextFromPdfPage(page: number, imageDataUrl: string, pageText: string): AskTarget {
  return {
    targetType: 'pdf_page',
    blockAnchor: `page-${page}`,
    startOffset: 0,
    endOffset: 0,
    quote: `第 ${page} 页`,
    prefix: '',
    suffix: '',
    assetKey: '',
    sectionTitle: `第 ${page} 页`,
    surroundingText: pageText.slice(0, 1500),
    imageDataUrl,
    previewSrc: imageDataUrl,
    previewKind: 'pdf_page',
  };
}

export function prepareFullDocumentText(
  content: string | null | undefined,
  maxChars = MAX_FULL_DOC_CHARS,
): { text: string; truncated: boolean } {
  const cleaned = (content ?? '').trim();
  if (cleaned.length <= maxChars) return { text: cleaned, truncated: false };
  return { text: cleaned.slice(0, maxChars), truncated: true };
}

/** Builds a context-free ask target; carries optional documentText solely for the on-demand "总结全文" shortcut. */
export function contextForFreeAsk(docPath: string, fullContent?: string | null): AskTarget {
  const fileName = docPath.slice(docPath.lastIndexOf('/') + 1);
  const prepared = fullContent ? prepareFullDocumentText(fullContent) : null;
  const hasDoc = Boolean(prepared && prepared.text.length > 0);
  return {
    targetType: 'free',
    blockAnchor: '',
    startOffset: 0,
    endOffset: 0,
    quote: '',
    prefix: '',
    suffix: '',
    assetKey: '',
    sectionTitle: fileName,
    surroundingText: '',
    documentText: hasDoc ? prepared!.text : undefined,
    documentTruncated: hasDoc ? prepared!.truncated : undefined,
    previewSrc: null,
    previewKind: 'free',
  };
}
