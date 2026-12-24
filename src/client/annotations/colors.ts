import type { AnnotationColor } from '../../shared/types';

export const ANNOTATION_COLORS: ReadonlyArray<{ value: AnnotationColor; label: string }> = [
  { value: 'yellow', label: '黄色' },
  { value: 'green', label: '绿色' },
  { value: 'blue', label: '蓝色' },
];

const HIGHLIGHT_COLOR_KEY = 'any-reader:highlight-color';

export function readPreferredHighlightColor(): AnnotationColor {
  try {
    const stored = window.localStorage.getItem(HIGHLIGHT_COLOR_KEY);
    if (stored === 'yellow' || stored === 'green' || stored === 'blue') return stored;
  } catch {
    // ignore unavailable storage
  }
  return 'yellow';
}

export function savePreferredHighlightColor(color: AnnotationColor): void {
  try {
    window.localStorage.setItem(HIGHLIGHT_COLOR_KEY, color);
  } catch {
    // ignore unavailable storage
  }
}
