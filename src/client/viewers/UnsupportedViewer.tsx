import { CircleAlert, Download, FileText } from 'lucide-react';
import { fileApiUrl } from '../../shared/path';

export interface UnsupportedViewerProps {
  docPath: string;
}

export function UnsupportedViewer({ docPath }: UnsupportedViewerProps) {
  const fileName = docPath.slice(docPath.lastIndexOf('/') + 1);

  return (
    <div className="unsupported-viewer">
      <section className="pdf-card">
        <div className="pdf-icon">
          <FileText size={20} aria-hidden="true" />
        </div>
        <div className="pdf-meta">
          <div className="pdf-name">{fileName}</div>
          <div className="pdf-sub">该格式暂不支持在线预览</div>
        </div>
        <a className="btn-primary" href={fileApiUrl(docPath)} download>
          <Download size={14} aria-hidden="true" />
          下载原文件
        </a>
      </section>
      <p className="hint">
        <CircleAlert size={13} aria-hidden="true" />
        可下载后使用本地应用打开
      </p>
    </div>
  );
}
