import { describe, expect, it } from 'vitest';
import {
  clampDockRatio,
  computeSemicircleLayout,
  dockXForSide,
  dockYFromRatio,
  resolveDockSide,
} from '../src/client/components/mobile-radial-layout';

function distance(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

describe('computeSemicircleLayout', () => {
  it('fans 5 items to the left in top-to-bottom order without overlap on a 375px screen', () => {
    const layout = computeSemicircleLayout({
      count: 5,
      anchorY: 420,
      viewportWidth: 375,
      viewportHeight: 812,
    });
    expect(layout.items).toHaveLength(5);
    expect(layout.hubX).toBe(375 - 36);
    expect(layout.items[0]!.dy).toBeLessThan(0);
    expect(layout.items[2]!.dx).toBeLessThan(-90);
    expect(Math.abs(layout.items[2]!.dy)).toBeLessThan(2);
    expect(layout.items[4]!.dy).toBeGreaterThan(0);

    for (let i = 0; i < layout.items.length; i += 1) {
      const item = layout.items[i]!;
      expect(item.x).toBeGreaterThanOrEqual(24);
      expect(item.x).toBeLessThanOrEqual(375 - 16);
      expect(item.y).toBeGreaterThanOrEqual(56);
      expect(item.y).toBeLessThanOrEqual(812 - 36);
      if (i > 0) {
        expect(distance(layout.items[i - 1]!, item)).toBeGreaterThanOrEqual(66);
      }
    }
  });

  it('tilts upward near the bottom edge so no item clips below the viewport', () => {
    const layout = computeSemicircleLayout({
      count: 5,
      anchorY: 790,
      viewportWidth: 375,
      viewportHeight: 812,
    });
    expect(layout.items).toHaveLength(5);
    for (const item of layout.items) {
      expect(item.x).toBeGreaterThanOrEqual(24);
      expect(item.x).toBeLessThanOrEqual(375 - 16);
      expect(item.y).toBeGreaterThanOrEqual(56);
      expect(item.y).toBeLessThanOrEqual(812 - 36);
    }
    expect(layout.items[0]!.y).toBeLessThan(layout.hubY - 80);
  });

  it('tilts downward near the top edge so no item clips above the topbar', () => {
    const layout = computeSemicircleLayout({
      count: 5,
      anchorY: 40,
      viewportWidth: 375,
      viewportHeight: 812,
    });
    expect(layout.items).toHaveLength(5);
    for (const item of layout.items) {
      expect(item.x).toBeGreaterThanOrEqual(24);
      expect(item.x).toBeLessThanOrEqual(375 - 16);
      expect(item.y).toBeGreaterThanOrEqual(56);
      expect(item.y).toBeLessThanOrEqual(812 - 36);
    }
    expect(layout.items[4]!.y).toBeGreaterThan(layout.hubY + 80);
  });

  it('handles 4 items cleanly when AI is hidden', () => {
    const layout = computeSemicircleLayout({
      count: 4,
      anchorY: 420,
      viewportWidth: 375,
      viewportHeight: 667,
    });
    expect(layout.items).toHaveLength(4);
    for (let i = 1; i < layout.items.length; i += 1) {
      expect(distance(layout.items[i - 1]!, layout.items[i]!)).toBeGreaterThanOrEqual(66);
    }
  });
});

describe('dock ratio clamping', () => {
  it('clamps invalid or out-of-range ratios and maps safely into viewport height', () => {
    expect(clampDockRatio(Number.NaN)).toBe(0.68);
    expect(clampDockRatio(-1)).toBe(0.14);
    expect(clampDockRatio(5)).toBe(0.88);
    expect(clampDockRatio(0.5)).toBe(0.5);

    expect(dockYFromRatio(0.14, 800)).toBeGreaterThanOrEqual(88);
    expect(dockYFromRatio(0.88, 800)).toBeLessThanOrEqual(800 - 80);
  });

  it('snaps horizontally to the nearer edge and mirrors left-side semicircle fan-out', () => {
    expect(resolveDockSide(120, 390)).toBe('left');
    expect(resolveDockSide(260, 390)).toBe('right');
    expect(dockXForSide('left', 390)).toBe(34);
    expect(dockXForSide('right', 390)).toBe(390 - 34);

    const midLeft = computeSemicircleLayout({
      count: 5,
      anchorY: 420,
      viewportWidth: 375,
      viewportHeight: 812,
      side: 'left',
    });
    expect(midLeft.hubX).toBe(36);
    expect(midLeft.items[0]!.dy).toBeLessThan(0);
    expect(midLeft.items[2]!.dx).toBeGreaterThan(90);
    expect(midLeft.items[4]!.dy).toBeGreaterThan(0);
    for (let i = 0; i < midLeft.items.length; i += 1) {
      const item = midLeft.items[i]!;
      expect(item.x).toBeGreaterThanOrEqual(16);
      expect(item.x).toBeLessThanOrEqual(375 - 24);
      expect(item.y).toBeGreaterThanOrEqual(56);
      expect(item.y).toBeLessThanOrEqual(812 - 36);
      if (i > 0) expect(distance(midLeft.items[i - 1]!, item)).toBeGreaterThanOrEqual(66);
    }

    const bottomLeft = computeSemicircleLayout({
      count: 5,
      anchorY: 790,
      viewportWidth: 375,
      viewportHeight: 812,
      side: 'left',
    });
    for (const item of bottomLeft.items) {
      expect(item.x).toBeGreaterThanOrEqual(16);
      expect(item.y).toBeGreaterThanOrEqual(56);
      expect(item.y).toBeLessThanOrEqual(812 - 36);
    }
    expect(bottomLeft.items[0]!.y).toBeLessThan(bottomLeft.hubY - 80);
  });
});
