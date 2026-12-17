export interface PageDimensions {
  width: number;
  height: number;
}

/** Scale that fits the page width into the viewer container. */
export function computeFitScale(containerWidth: number, pageWidth: number): number {
  if (!Number.isFinite(containerWidth) || containerWidth <= 0) return 1;
  if (!Number.isFinite(pageWidth) || pageWidth <= 0) return 1;
  return containerWidth / pageWidth;
}

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.min(4, Math.max(0.4, Math.round(zoom * 100) / 100));
}

export function pageDisplaySize(base: PageDimensions, scale: number): PageDimensions {
  const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
  return {
    width: Math.max(1, Math.round(base.width * safeScale)),
    height: Math.max(1, Math.round(base.height * safeScale)),
  };
}

/** Returns the page whose box contains the reading line (1-based, clamped). */
export function topVisiblePage(
  pages: Array<{ page: number; top: number; height: number }>,
  lineY: number,
): number {
  if (pages.length === 0) return 1;
  if (lineY < pages[0]!.top) return pages[0]!.page;
  let candidate = pages[0]!;
  for (const page of pages) {
    if (page.top <= lineY) candidate = page;
    else break;
  }
  return candidate.page;
}
