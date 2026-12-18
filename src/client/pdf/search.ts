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

function collectTextNodes(container: HTMLElement): Array<{ node: Text; start: number; end: number }> {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  const nodes: Array<{ node: Text; start: number; end: number }> = [];
  let offset = 0;
  let current: Node | null = walker.nextNode();
  while (current) {
    const text = current as Text;
    const length = text.data.length;
    if (length > 0) {
      nodes.push({ node: text, start: offset, end: offset + length });
      offset += length;
    }
    current = walker.nextNode();
  }
  return nodes;
}

function unwrapHighlights(container: HTMLElement): void {
  for (const mark of Array.from(container.querySelectorAll('mark.pdf-search-hit'))) {
    const parent = mark.parentNode;
    if (!parent) continue;
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
    parent.removeChild(mark);
    parent.normalize();
  }
}

function wrapSlice(
  textNode: Text,
  localStart: number,
  localEnd: number,
  className: string,
  matchIndex?: number,
): void {
  const parent = textNode.parentNode;
  if (!parent) return;
  let target = textNode;
  if (localStart > 0) target = target.splitText(localStart);
  const length = localEnd - localStart;
  if (length < target.length) target.splitText(length);
  const mark = document.createElement('mark');
  mark.className = className;
  if (matchIndex !== undefined) mark.dataset.matchIndex = String(matchIndex);
  parent.insertBefore(mark, target);
  mark.appendChild(target);
}

/**
 * Replaces existing search marks in a PDF text layer with the given ranges.
 * Ranges are offsets into the text-layer text (same order as the text items).
 */
export function applySearchHighlights(container: HTMLElement | null, ranges: SearchHighlightRange[]): void {
  if (!container) return;
  unwrapHighlights(container);
  if (ranges.length === 0) return;
  const sorted = [...ranges].sort((a, b) => a.start - b.start);
  // Wrap later ranges first so earlier text-node splits stay valid.
  for (let index = sorted.length - 1; index >= 0; index -= 1) {
    const range = sorted[index];
    if (!range) continue;
    const nodes = collectTextNodes(container);
    const className = range.current ? 'pdf-search-hit is-current' : 'pdf-search-hit';
    for (const info of nodes) {
      const from = Math.max(range.start, info.start);
      const to = Math.min(range.end, info.end);
      if (from >= to) continue;
      wrapSlice(info.node, from - info.start, to - info.start, className, range.matchIndex);
    }
  }
}
