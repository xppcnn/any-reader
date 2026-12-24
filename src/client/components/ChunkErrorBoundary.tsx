import { RotateCw } from 'lucide-react';
import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ChunkErrorBoundaryProps {
  children: ReactNode;
}

interface ChunkErrorBoundaryState {
  hasError: boolean;
  isChunkError: boolean;
}

function looksLikeChunkError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /dynamically imported module|Failed to fetch|Loading chunk|Importing a module script failed/i.test(message);
}

export class ChunkErrorBoundary extends Component<ChunkErrorBoundaryProps, ChunkErrorBoundaryState> {
  state: ChunkErrorBoundaryState = { hasError: false, isChunkError: false };

  static getDerivedStateFromError(error: unknown): ChunkErrorBoundaryState {
    return { hasError: true, isChunkError: looksLikeChunkError(error) };
  }

  componentDidCatch(_error: unknown, _info: ErrorInfo): void {
    // Handled by fallback UI
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="doc-state chunk-error-card" role="alert">
        <p>{this.state.isChunkError ? '发现新版本，页面模块已更新，请刷新后继续阅读。' : '页面渲染遇到异常，请刷新重试。'}</p>
        <button
          type="button"
          className="btn-primary"
          onClick={() => window.location.reload()}
        >
          <RotateCw size={14} aria-hidden="true" />
          刷新页面
        </button>
      </div>
    );
  }
}
