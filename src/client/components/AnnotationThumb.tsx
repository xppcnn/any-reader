import { Image as ImageIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Annotation } from '../../shared/types';
import { annotationThumbnailSrc } from '../annotations/thumbnail';

export interface AnnotationThumbProps {
  annotation: Annotation;
  onJump?: () => void;
}

/** Thumbnail preview for image / diagram excerpts (text excerpts render nothing). */
export function AnnotationThumb({ annotation, onJump }: AnnotationThumbProps) {
  const src = annotationThumbnailSrc(annotation);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (annotation.targetType === 'text' || annotation.targetType === 'pdf_page') return null;

  const label = annotation.targetType === 'mermaid' ? '图表' : '图片';
  const body =
    src && !failed ? (
      <img
        src={src}
        alt={annotation.quote ? `${annotation.quote} 缩略图` : `${label}缩略图`}
        loading="lazy"
        decoding="async"
        onError={() => setFailed(true)}
      />
    ) : (
      <span className="annotation-thumb-ph">
        <ImageIcon size={18} aria-hidden="true" />
        {label}
      </span>
    );

  if (!onJump) {
    return <div className="annotation-thumb">{body}</div>;
  }
  return (
    <button type="button" className="annotation-thumb" aria-label={`定位到${label}`} title={`定位到${label}`} onClick={onJump}>
      {body}
    </button>
  );
}
