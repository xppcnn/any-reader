import { highlightCode, languageForPath } from './highlight';

export interface PlainTextViewerProps {
  docPath: string;
  content: string;
}

export function PlainTextViewer({ docPath, content }: PlainTextViewerProps) {
  const language = languageForPath(docPath);
  const highlighted = language ? highlightCode(content, language) : null;
  const fileName = docPath.slice(docPath.lastIndexOf('/') + 1);

  return (
    <div className="plain-viewer">
      <div className="plain-head">
        <span>{fileName}</span>
        <span className="badge">纯文本只读</span>
      </div>
      {highlighted !== null ? (
        <pre className="plain-code">
          <code className="hljs" dangerouslySetInnerHTML={{ __html: highlighted }} />
        </pre>
      ) : (
        <pre className="plain-code">
          <code>{content}</code>
        </pre>
      )}
    </div>
  );
}
