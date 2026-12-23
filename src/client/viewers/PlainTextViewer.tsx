import { useEffect, useRef } from 'react';
import type { MouseEvent } from 'react';
import type { Annotation } from '../../shared/types';
import { applyAnnotationHighlights } from '../annotations/highlight';
import { highlightCode, languageForPath } from './highlight';

export interface PlainTextViewerProps {
  docPath: string;
  content: string;
  onReady?: () => void;
  annotations?: Annotation[];
  onAnnotationClick?: (annotation: Annotation, element: HTMLElement) => void;
  onUnresolved?: (ids: Set<string>) => void;
}

export function PlainTextViewer({ docPath, content, onReady, annotations = [], onAnnotationClick, onUnresolved }: PlainTextViewerProps) {
  const language = languageForPath(docPath);
  const highlighted = language ? highlightCode(content, language) : null;
  const fileName = docPath.slice(docPath.lastIndexOf('/') + 1);
  const preRef = useRef<HTMLPreElement | null>(null);
  const onUnresolvedRef = useRef(onUnresolved);
  onUnresolvedRef.current = onUnresolved;
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;

  useEffect(() => {
    const root = preRef.current;
    if (!root) return;
    const textItems = annotations.filter((annotation) => annotation.targetType === 'text');
    const result = applyAnnotationHighlights(root, textItems);
    onUnresolvedRef.current?.(new Set(result.unresolved.map((item) => item.id)));
    onReadyRef.current?.();
  }, [content, annotations, highlighted]);

  const handleClick = (event: MouseEvent<HTMLPreElement>) => {
    const target = event.target instanceof Element ? event.target : null;
    const mark = target?.closest<HTMLElement>('mark.reader-highlight[data-annotation-id]');
    const id = mark?.getAttribute('data-annotation-id');
    if (!mark || !id) return;
    const annotation = annotations.find((item) => item.id === id);
    if (annotation) onAnnotationClick?.(annotation, mark);
  };

  return (
    <div className="plain-viewer">
      <div className="plain-head">
        <span>{fileName}</span>
        <span className="badge">纯文本只读</span>
      </div>
      {highlighted !== null ? (
        <pre ref={preRef} className="plain-code" onClick={handleClick}>
          <code className="hljs" dangerouslySetInnerHTML={{ __html: highlighted }} />
        </pre>
      ) : (
        <pre ref={preRef} className="plain-code" onClick={handleClick}>
          <code>{content}</code>
        </pre>
      )}
    </div>
  );
}
