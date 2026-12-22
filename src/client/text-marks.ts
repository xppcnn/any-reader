export interface TextMarkRange {
  start: number;
  end: number;
  className: string;
  /** Extra data attributes placed on the generated mark (e.g. data-match-index). */
  attrs?: Record<string, string>;
}

interface TextNodeInfo {
  node: Text;
  start: number;
  end: number;
}

function isInsideTranslation(node: Node): boolean {
  const el = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
  return Boolean(el?.closest('[data-bilingual-tr]'));
}

function collectTextNodes(container: HTMLElement): TextNodeInfo[] {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  const nodes: TextNodeInfo[] = [];
  let offset = 0;
  let current: Node | null = walker.nextNode();
  while (current) {
    const text = current as Text;
    if (!isInsideTranslation(text)) {
      const length = text.data.length;
      if (length > 0) {
        nodes.push({ node: text, start: offset, end: offset + length });
        offset += length;
      }
    }
    current = walker.nextNode();
  }
  return nodes;
}

function unwrapNamespace(container: HTMLElement, namespace: string): void {
  const marks = Array.from(container.querySelectorAll<HTMLElement>(`mark[data-text-mark="${namespace}"]`));
  for (const mark of marks) {
    if (isInsideTranslation(mark)) continue;
    const parent = mark.parentNode;
    if (!parent) continue;
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
    parent.removeChild(mark);
    parent.normalize();
  }
}

function wrapSlice(textNode: Text, localStart: number, localEnd: number, range: TextMarkRange, namespace: string): void {
  const parent = textNode.parentNode;
  if (!parent) return;
  let target = textNode;
  if (localStart > 0) target = target.splitText(localStart);
  const length = localEnd - localStart;
  if (length < target.length) target.splitText(length);
  const mark = document.createElement('mark');
  mark.className = range.className;
  mark.dataset.textMark = namespace;
  if (range.attrs) {
    for (const [name, value] of Object.entries(range.attrs)) mark.setAttribute(name, value);
  }
  parent.insertBefore(mark, target);
  mark.appendChild(target);
}

/**
 * Applies a set of character ranges to the text contained in `container` as `<mark>` elements.
 * Marks are grouped by `namespace`: applying the same namespace replaces its previous marks while
 * leaving marks from other namespaces untouched. Ranges are offsets into the concatenated text of
 * the container's text nodes at call time (the same order as `container.textContent`).
 */
export function applyTextMarks(container: HTMLElement | null, ranges: TextMarkRange[], namespace: string): void {
  if (!container) return;
  unwrapNamespace(container, namespace);
  if (ranges.length === 0) return;
  const sorted = [...ranges].filter((range) => range.end > range.start).sort((a, b) => a.start - b.start);
  // Wrap later ranges first so earlier text-node splits stay valid.
  for (let index = sorted.length - 1; index >= 0; index -= 1) {
    const range = sorted[index];
    if (!range) continue;
    const nodes = collectTextNodes(container);
    for (const info of nodes) {
      const from = Math.max(range.start, info.start);
      const to = Math.min(range.end, info.end);
      if (from >= to) continue;
      wrapSlice(info.node, from - info.start, to - info.start, range, namespace);
    }
  }
}

/** Removes every mark created in one namespace. */
export function clearTextMarks(container: HTMLElement | null, namespace: string): void {
  if (!container) return;
  unwrapNamespace(container, namespace);
}

/** Concatenated text of a container's original text nodes (excluding bilingual translation nodes), identical to applyTextMarks offsets. */
export function containerText(container: Node): string {
  if (container instanceof HTMLElement && container.querySelector('[data-bilingual-tr]')) {
    return collectTextNodes(container)
      .map((info) => info.node.data)
      .join('');
  }
  return container.textContent ?? '';
}
