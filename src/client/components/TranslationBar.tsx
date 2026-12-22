import { Languages, RotateCw, X } from 'lucide-react';
import type { TranslationMode } from '../../shared/translation';
import type { TranslationStats } from '../translation/controller';

export interface TranslationBarProps {
  mode: TranslationMode;
  stats: TranslationStats;
  onChangeMode: (mode: TranslationMode) => void;
  onRetranslate: () => void;
  onClose: () => void;
}

const MODES: Array<{ value: TranslationMode; label: string }> = [
  { value: 'original', label: '原文' },
  { value: 'bilingual', label: '双语' },
  { value: 'translated', label: '仅译文' },
];

function formatStatus(mode: TranslationMode, stats: TranslationStats): string {
  if (stats.total === 0) return '当前文档无英文段落';
  if (mode === 'original') {
    return stats.done > 0 ? `仅看原文 · 已缓存 ${stats.done}/${stats.total}` : '仅看原文';
  }
  if (stats.busy || stats.loading > 0) {
    return `翻译中 ${stats.done}/${stats.total}`;
  }
  if (stats.error) {
    return stats.error;
  }
  if (stats.failed > 0) {
    return `已译 ${stats.done}/${stats.total} · ${stats.failed} 段失败`;
  }
  if (stats.done >= stats.total) {
    return `已译 ${stats.total} 段`;
  }
  return `已译 ${stats.done}/${stats.total}`;
}

export function TranslationBar({
  mode,
  stats,
  onChangeMode,
  onRetranslate,
  onClose,
}: TranslationBarProps) {
  const statusText = formatStatus(mode, stats);
  const hasError = mode !== 'original' && !stats.busy && (Boolean(stats.error) || stats.failed > 0);

  return (
    <div className="tr-bar" role="region" aria-label="中英对照翻译控制条">
      <div className="tr-bar-inner">
        <span className="tr-bar-badge" aria-hidden="true">
          <Languages size={14} />
        </span>
        <div className="seg tr-bar-seg" role="group" aria-label="译文显示模式">
          {MODES.map((item) => (
            <button
              key={item.value}
              type="button"
              aria-pressed={mode === item.value}
              onClick={() => onChangeMode(item.value)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <span className={`tr-bar-status${hasError ? ' is-warn' : ''}`} role="status" aria-live="polite">
          {statusText}
        </span>
        <div className="tr-bar-actions">
          <button
            type="button"
            className="icon-btn tr-bar-btn"
            aria-label="重新翻译本篇"
            title="重新翻译本篇"
            disabled={stats.busy || stats.total === 0}
            onClick={onRetranslate}
          >
            <RotateCw size={15} className={stats.busy ? 'tr-spin' : undefined} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="icon-btn tr-bar-btn"
            aria-label="关闭中英对照"
            title="关闭中英对照"
            onClick={onClose}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
