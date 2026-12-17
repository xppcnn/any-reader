import { CircleAlert, Download, FileText } from 'lucide-react';
import { fileApiUrl } from '../../shared/path';
import { isPdfPath } from './registry';

export interface UnsupportedViewerProps {
  docPath: string;
}

export function UnsupportedViewer({ docPath }: UnsupportedViewerProps) {
  const fileName = docPath.slice(docPath.lastIndexOf('/') + 1);
  const pdf = isPdfPath(docPath);

  return (
    <div className="unsupported-viewer">
      <section className="pdf-card">
        <div className="pdf-icon">
          <FileText size={20} aria-hidden="true" />
        </div>
        <div className="pdf-meta">
          <div className="pdf-name">{fileName}</div>
          <div className="pdf-sub">{pdf ? 'PDF 文档 · 暂不支持在线阅读' : '该格式暂不支持在线预览'}</div>
        </div>
        <a className="btn-primary" href={fileApiUrl(docPath)} download>
          <Download size={14} aria-hidden="true" />
          下载原文件
        </a>
      </section>
      <p className="hint">
        <CircleAlert size={13} aria-hidden="true" />
        {pdf
          ? 'PDF 在线阅读将在 Phase 2 通过 pdf.js 接入（/api/file 已预留 206 Range 响应）'
          : '可下载后使用本地应用打开'}
      </p>
    </div>
  );
}
