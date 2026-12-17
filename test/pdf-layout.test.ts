import { describe, expect, it } from 'vitest';
import { clampZoom, computeFitScale, pageDisplaySize, topVisiblePage } from '../src/client/pdf/layout';

describe('pdf layout helpers', () => {
  it('computes a fit-width scale and falls back safely', () => {
    expect(computeFitScale(800, 400)).toBe(2);
    expect(computeFitScale(0, 400)).toBe(1);
    expect(computeFitScale(800, 0)).toBe(1);
  });

  it('clamps zoom and rounds to two decimals', () => {
    expect(clampZoom(0.1)).toBe(0.4);
    expect(clampZoom(9)).toBe(4);
    expect(clampZoom(1.234)).toBe(1.23);
  });

  it('scales page display sizes with a minimum of one pixel', () => {
    expect(pageDisplaySize({ width: 400, height: 600 }, 0.5)).toEqual({ width: 200, height: 300 });
    expect(pageDisplaySize({ width: 1, height: 1 }, 0.1)).toEqual({ width: 1, height: 1 });
  });

  it('finds the page crossing the reading line', () => {
    const pages = [
      { page: 1, top: 0, height: 100 },
      { page: 2, top: 100, height: 100 },
      { page: 3, top: 200, height: 100 },
    ];
    expect(topVisiblePage(pages, -10)).toBe(1);
    expect(topVisiblePage(pages, 50)).toBe(1);
    expect(topVisiblePage(pages, 120)).toBe(2);
    expect(topVisiblePage(pages, 260)).toBe(3);
    expect(topVisiblePage(pages, 900)).toBe(3);
    expect(topVisiblePage([], 50)).toBe(1);
  });
});
