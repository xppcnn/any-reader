import { applyTextMarks } from '../text-marks';

export interface PdfTextMatch {
  page: number;
  start: number;
  end: number;
}

export interface SearchHighlightRange {
  start: number;
  end: number;
  current: boolean;
  /** Global match index, used to wait for the freshly highlighted match after navigation. */
  matchIndex?: number;
}

/** Case-insensitive non-overlapping matches of query inside one page's text. */
export function findMatchesInPage(page: number, text: string, query: string): PdfTextMatch[] {
  const needle = query.trim().toLowerCase();
  if (!needle || !text) return [];
  const haystack = text.toLowerCase();
  const matches: PdfTextMatch[] = [];
  let from = 0;
  while (from <= haystack.length - needle.length) {
    const found = haystack.indexOf(needle, from);
    if (found === -1) break;
    matches.push({ page, start: found, end: found + needle.length });
    from = found + needle.length;
  }
  return matches;
}

/** Cycles through matches (delta ±1) and returns -1 when there are none. */
export function cycleMatchIndex(current: number, total: number, delta: number): number {
  if (total <= 0) return -1;
  return (((current + delta) % total) + total) % total;
}

/**
 * Replaces existing search marks in a PDF text layer with the given ranges.
 * Ranges are offsets into the text-layer text (same order as the text items).
 */
export function applySearchHighlights(container: HTMLElement | null, ranges: SearchHighlightRange[]): void {
  if (!container) return;
  const marks = ranges.map((range) => ({
    start: range.start,
    end: range.end,
    className: range.current ? 'pdf-search-hit is-current' : 'pdf-search-hit',
    attrs: range.matchIndex !== undefined ? { 'data-match-index': String(range.matchIndex) } : undefined,
  }));
  applyTextMarks(container, marks, 'search');
}
