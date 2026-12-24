import { Check, Copy, Download, Hash, WrapText } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent } from 'react';
import { extensionOf } from '../../shared/mime';
import { fileApiUrl } from '../../shared/path';
import type { Annotation } from '../../shared/types';
import { applyAnnotationHighlights } from '../annotations/highlight';
import { highlightCode, languageForPath } from './highlight';

const PROSE_EXTENSIONS = new Set(['txt', 'text', 'log']);

export interface PlainTextViewerProps {
  docPath: string;
  content: string;
  onReady?: () => void;
  annotations?: Annotation[];
  onAnnotationClick?: (annotation: Annotation, element: HTMLElement) => void;
  onUnresolved?: (ids: Set<string>) => void;
}

async function copyTextWithFallback(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to execCommand for insecure LAN HTTP origins.
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    textarea.remove();
    return ok;
  } catch {
    return false;
  }
}

export function PlainTextViewer({
  docPath,
  content,
  onReady,
  annotations = [],
  onAnnotationClick,
  onUnresolved,
}: PlainTextViewerProps) {
  const ext = extensionOf(docPath);
  const isProse = PROSE_EXTENSIONS.has(ext);
  const language = languageForPath(docPath);
  const highlighted = useMemo(
    () => (language ? highlightCode(content, language) : null),
    [content, language],
  );
  const lineCount = useMemo(() => (content ? content.split('\n').length : 1), [content]);
  const [wrap, setWrap] = useState(() => isProse);
  const [lineNumbers, setLineNumbers] = useState(false);
  const [copied, setCopied] = useState(false);

  const fileName = docPath.slice(docPath.lastIndexOf('/') + 1);
  const preRef = useRef<HTMLPreElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const onUnresolvedRef = useRef(onUnresolved);
  onUnresolvedRef.current = onUnresolved;
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;

  useEffect(() => {
    setWrap(isProse);
    setLineNumbers(false);
    setCopied(false);
  }, [docPath, isProse]);

  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    },
    [],
  );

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

  const handleCopyAll = async () => {
    const ok = await copyTextWithFallback(content);
    if (!ok) return;
    setCopied(true);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => {
      copyTimerRef.current = null;
      setCopied(false);
    }, 1500);
  };

  const showGutter = lineNumbers && !wrap;

  return (
    <div className="plain-viewer">
      <div className="plain-head">
        <span className="plain-head-name" title={fileName}>
          {fileName}
        </span>
        <div className="plain-head-tools">
          <button
            type="button"
            className={`plain-tool-btn${wrap ? ' is-active' : ''}`}
            aria-label="自动换行"
            aria-pressed={wrap}
            title="自动换行"
            onClick={() => setWrap((v) => !v)}
          >
            <WrapText size={14} aria-hidden="true" />
            <span>换行</span>
          </button>
          <button
            type="button"
            className={`plain-tool-btn${showGutter ? ' is-active' : ''}`}
            aria-label="显示行号"
            aria-pressed={showGutter}
            title={wrap ? '关闭换行后可显示行号' : '显示行号'}
            disabled={wrap}
            onClick={() => setLineNumbers((v) => !v)}
          >
            <Hash size={14} aria-hidden="true" />
            <span>行号</span>
          </button>
          <button
            type="button"
            className="plain-tool-btn"
            aria-label="复制全文"
            title="复制全文"
            onClick={() => void handleCopyAll()}
          >
            {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
            <span>{copied ? '已复制' : '复制'}</span>
          </button>
          <a
            className="plain-tool-btn"
            href={fileApiUrl(docPath)}
            download
            aria-label="下载原文件"
            title="下载原文件"
          >
            <Download size={14} aria-hidden="true" />
            <span>下载</span>
          </a>
        </div>
      </div>
      <div className={`plain-body${showGutter ? ' has-gutter' : ''}`}>
        {showGutter ? (
          <ol className="plain-gutter" aria-hidden="true">
            {Array.from({ length: lineCount }, (_, index) => (
              <li key={index}>{index + 1}</li>
            ))}
          </ol>
        ) : null}
        {highlighted !== null ? (
          <pre ref={preRef} className={`plain-code${wrap ? ' is-wrap' : ''}${isProse ? ' is-prose' : ''}`} onClick={handleClick}>
            <code className="hljs" dangerouslySetInnerHTML={{ __html: highlighted }} />
          </pre>
        ) : (
          <pre ref={preRef} className={`plain-code${wrap ? ' is-wrap' : ''}${isProse ? ' is-prose' : ''}`} onClick={handleClick}>
            <code>{content}</code>
          </pre>
        )}
      </div>
    </div>
  );
}
