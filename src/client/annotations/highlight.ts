import type { Annotation } from '../../shared/types';
import { applyTextMarks, clearTextMarks, containerText, type TextMarkRange } from '../text-marks';
import { resolveTextAnchor } from './anchor';

export interface AnnotationHighlightResult {
  resolved: Annotation[];
  unresolved: Annotation[];
}

export function buildAnnotationRanges(
  fullText: string,
  annotations: Annotation[],
): { ranges: TextMarkRange[]; resolved: Annotation[]; unresolved: Annotation[] } {
  const ranges: TextMarkRange[] = [];
  const resolved: Annotation[] = [];
  const unresolved: Annotation[] = [];
  for (const annotation of annotations) {
    if (annotation.targetType !== 'text') continue;
    const match = resolveTextAnchor(fullText, annotation);
    if (!match) {
      unresolved.push(annotation);
      continue;
    }
    resolved.push(annotation);
    ranges.push({
      start: match.start,
      end: match.end,
      className: `reader-highlight color-${annotation.color}`,
      attrs: { 'data-annotation-id': annotation.id },
    });
  }
  return { ranges, resolved, unresolved };
}

/**
 * Renders text annotations over a container's text (markdown block, plain text root or PDF text layer).
 * Search highlights in another namespace remain untouched.
 */
export function applyAnnotationHighlights(container: HTMLElement | null, annotations: Annotation[]): AnnotationHighlightResult {
  if (!container) return { resolved: [], unresolved: [] };
  const fullText = containerText(container);
  const { ranges, resolved, unresolved } = buildAnnotationRanges(fullText, annotations);
  if (ranges.length === 0) clearTextMarks(container, 'annotation');
  else applyTextMarks(container, ranges, 'annotation');
  return { resolved, unresolved };
}
