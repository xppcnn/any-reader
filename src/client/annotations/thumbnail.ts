import type { Annotation } from '../../shared/types';

/** Returns an image URL for image excerpts; null when the annotation has no previewable image. */
export function annotationThumbnailSrc(annotation: Annotation): string | null {
  if (annotation.targetType !== 'image') return null;
  const key = annotation.assetKey.trim();
  if (!key) return null;
  if (/^(https?:)?\/\//i.test(key) || key.startsWith('/api/') || key.startsWith('blob:') || key.startsWith('data:')) {
    return key;
  }
  return `/api/file?path=${encodeURIComponent(key)}`;
}
