export const ANNOTATION_CONTEXT = 32;

export interface TextAnchorFields {
  startOffset: number;
  endOffset: number;
  quote: string;
  prefix: string;
  suffix: string;
}

/**
 * Builds the quote + surrounding context fields for a character range inside one text container.
 * Offsets are relative to the concatenated text of that container.
 */
export function buildTextAnchor(fullText: string, start: number, end: number): TextAnchorFields | null {
  if (!Number.isInteger(start) || !Number.isInteger(end)) return null;
  if (start < 0 || end > fullText.length || end <= start) return null;
  const quote = fullText.slice(start, end);
  if (!quote.trim()) return null;
  return {
    startOffset: start,
    endOffset: end,
    quote,
    prefix: fullText.slice(Math.max(0, start - ANNOTATION_CONTEXT), start),
    suffix: fullText.slice(end, Math.min(fullText.length, end + ANNOTATION_CONTEXT)),
  };
}

function nearestOccurrence(haystack: string, needle: string, expectedStart: number): number {
  let best = -1;
  let bestDistance = Number.POSITIVE_INFINITY;
  let from = 0;
  while (from <= haystack.length - needle.length) {
    const found = haystack.indexOf(needle, from);
    if (found === -1) break;
    const distance = Math.abs(found - expectedStart);
    if (distance < bestDistance) {
      best = found;
      bestDistance = distance;
    }
    from = found + Math.max(1, needle.length);
  }
  return best;
}

/**
 * Resolves a stored anchor against the current text of its container.
 * 1) exact offset match; 2) prefix+quote+suffix context match; 3) nearest quote occurrence.
 * Returns null when the quoted text no longer exists (原文已变更).
 */
export function resolveTextAnchor(
  fullText: string,
  stored: Pick<TextAnchorFields, 'startOffset' | 'endOffset' | 'quote' | 'prefix' | 'suffix'>,
): { start: number; end: number } | null {
  const { quote } = stored;
  if (!quote) return null;
  const start = stored.startOffset;
  const end = stored.endOffset;
  if (
    Number.isInteger(start) &&
    Number.isInteger(end) &&
    start >= 0 &&
    end <= fullText.length &&
    end > start &&
    fullText.slice(start, end) === quote
  ) {
    return { start, end };
  }
  if (stored.prefix || stored.suffix) {
    const context = `${stored.prefix}${quote}${stored.suffix}`;
    const found = fullText.indexOf(context);
    if (found >= 0) {
      const contextStart = found + stored.prefix.length;
      return { start: contextStart, end: contextStart + quote.length };
    }
  }
  const found = nearestOccurrence(fullText, quote, start);
  if (found >= 0) return { start: found, end: found + quote.length };
  return null;
}

/** 1-based line number of a character offset inside a plain-text document. */
export function lineAnchor(fullText: string, offset: number): string {
  const clamped = Math.min(Math.max(0, offset), fullText.length);
  let line = 1;
  for (let index = 0; index < clamped; index += 1) {
    if (fullText.charCodeAt(index) === 10) line += 1;
  }
  return `line-${line}`;
}

export function timeContext(fullText: string, offset: number): { before: string; after: string } {
  return {
    before: fullText.slice(Math.max(0, offset - 24), offset).replace(/\s+/g, ' ').trim(),
    after: fullText.slice(offset, Math.min(fullText.length, offset + 24)).replace(/\s+/g, ' ').trim(),
  };
}
