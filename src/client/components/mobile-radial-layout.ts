export type DockSide = 'left' | 'right';

export interface RadialPoint {
  dx: number;
  dy: number;
  x: number;
  y: number;
  angleDeg: number;
}

export interface SemicircleLayout {
  hubX: number;
  hubY: number;
  radius: number;
  items: RadialPoint[];
}

export interface SemicircleLayoutInput {
  count: number;
  anchorY: number;
  viewportWidth: number;
  viewportHeight: number;
  side?: DockSide;
  topInset?: number;
  bottomInset?: number;
}

export const DEFAULT_DOCK_RATIO = 0.68;
export const MIN_DOCK_RATIO = 0.14;
export const MAX_DOCK_RATIO = 0.88;

export function clampDockRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return DEFAULT_DOCK_RATIO;
  return Math.min(MAX_DOCK_RATIO, Math.max(MIN_DOCK_RATIO, ratio));
}

export function resolveDockSide(x: number, viewportWidth: number): DockSide {
  return x < viewportWidth / 2 ? 'left' : 'right';
}

export function dockXForSide(side: DockSide, viewportWidth: number, edgeGap = 12, hubSize = 44): number {
  const half = hubSize / 2;
  return side === 'left' ? Math.round(edgeGap + half) : Math.round(viewportWidth - edgeGap - half);
}

export function dockYFromRatio(ratio: number, viewportHeight: number, topInset = 88, bottomInset = 80): number {
  const safeHeight = Math.max(240, viewportHeight);
  const clamped = clampDockRatio(ratio);
  const minY = Math.min(topInset, safeHeight * 0.35);
  const maxY = Math.max(minY, safeHeight - bottomInset);
  return Math.round(Math.min(maxY, Math.max(minY, safeHeight * clamped)));
}

/**
 * Computes a left- or right-edge semicircle fan-out that smoothly tilts away
 * from the top/bottom edges so items never clip outside the viewport or collide.
 */
export function computeSemicircleLayout({
  count,
  anchorY,
  viewportWidth,
  viewportHeight,
  side = 'right',
  topInset = 56,
  bottomInset = 36,
}: SemicircleLayoutInput): SemicircleLayout {
  const safeCount = Math.max(0, count);
  const radius = safeCount >= 6 ? 128 : safeCount === 5 ? 118 : 106;
  const hubX = side === 'left' ? 36 : Math.round(viewportWidth - 36);
  const itemClearance = 18;
  const minHubY = Math.min(viewportHeight * 0.5, topInset + Math.round(radius * 0.98) + itemClearance);
  const maxHubY = Math.max(minHubY, viewportHeight - bottomInset - Math.round(radius * 0.98) - itemClearance);
  const hubY = Math.round(Math.min(maxHubY, Math.max(minHubY, anchorY)));

  if (safeCount === 0) return { hubX, hubY, radius, items: [] };

  const availTop = Math.max(0, hubY - (topInset + itemClearance));
  const availBottom = Math.max(0, viewportHeight - bottomInset - itemClearance - hubY);
  const maxHalfDeg = safeCount <= 3 ? 56 : safeCount === 4 ? 68 : 80;
  const maxUpDeg = Math.min(maxHalfDeg, (Math.asin(Math.min(1, availTop / radius)) * 180) / Math.PI);
  const maxDownDeg = Math.min(maxHalfDeg, (Math.asin(Math.min(1, availBottom / radius)) * 180) / Math.PI);

  // In screen coords (+y down): 0° = right, 90° = down, 180° = left, 270° = up.
  // Sweep top-to-bottom so the first item (书架) always sits naturally at the top.
  const startDeg = side === 'left' ? -maxUpDeg : 180 + maxUpDeg;
  const endDeg = side === 'left' ? maxDownDeg : 180 - maxDownDeg;

  const items: RadialPoint[] = [];
  for (let i = 0; i < safeCount; i += 1) {
    const t = safeCount === 1 ? 0.5 : i / (safeCount - 1);
    const angleDeg = startDeg + t * (endDeg - startDeg);
    const rad = (angleDeg * Math.PI) / 180;
    const dx = Math.round(Math.cos(rad) * radius * 10) / 10;
    const dy = Math.round(Math.sin(rad) * radius * 10) / 10;
    items.push({
      dx,
      dy,
      x: Math.round((hubX + dx) * 10) / 10,
      y: Math.round((hubY + dy) * 10) / 10,
      angleDeg: Math.round(angleDeg * 10) / 10,
    });
  }

  return { hubX, hubY, radius, items };
}
