export interface PdfOutlineItem {
  id: string;
  title: string;
  page: number;
  level: number;
}

interface RawOutlineNode {
  title?: string;
  dest?: string | unknown[] | null;
  items?: RawOutlineNode[];
}

interface OutlineDocLike {
  getOutline: () => Promise<RawOutlineNode[] | null>;
  getDestination: (id: string) => Promise<unknown[] | null>;
  getPageIndex: (ref: unknown) => Promise<number>;
}

const MAX_OUTLINE_ITEMS = 400;
const MAX_OUTLINE_DEPTH = 3;

async function resolveDestPage(pdf: OutlineDocLike, dest: string | unknown[] | null | undefined): Promise<number | null> {
  if (!dest) return null;
  try {
    const resolved = typeof dest === 'string' ? await pdf.getDestination(dest) : dest;
    if (!Array.isArray(resolved) || resolved.length === 0) return null;
    const ref = resolved[0];
    if (typeof ref === 'number' && Number.isInteger(ref) && ref >= 0) return ref + 1;
    if (ref && typeof ref === 'object') {
      const pageIndex = await pdf.getPageIndex(ref);
      if (Number.isInteger(pageIndex) && pageIndex >= 0) return pageIndex + 1;
    }
  } catch {
    return null;
  }
  return null;
}

/** Resolves a PDF document's embedded bookmarks/outline into a flat, level-tagged list with 1-based page numbers. */
export async function resolvePdfOutline(pdf: OutlineDocLike): Promise<PdfOutlineItem[]> {
  let raw: RawOutlineNode[] | null = null;
  try {
    raw = await pdf.getOutline();
  } catch {
    return [];
  }
  if (!Array.isArray(raw) || raw.length === 0) return [];

  const result: PdfOutlineItem[] = [];
  const walk = async (nodes: RawOutlineNode[], level: number) => {
    for (const node of nodes) {
      if (result.length >= MAX_OUTLINE_ITEMS) return;
      const title = typeof node.title === 'string' ? node.title.trim() : '';
      if (title) {
        const page = await resolveDestPage(pdf, node.dest);
        if (page !== null) {
          result.push({
            id: `outline-${result.length}`,
            title,
            page,
            level: Math.min(level, MAX_OUTLINE_DEPTH),
          });
        }
      }
      if (Array.isArray(node.items) && node.items.length > 0 && level < MAX_OUTLINE_DEPTH) {
        await walk(node.items, level + 1);
      }
    }
  };
  await walk(raw, 0);
  return result;
}
