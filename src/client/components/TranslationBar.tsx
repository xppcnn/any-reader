import { Cloud, Languages, RotateCw, Square, X } from 'lucide-react';
import { isActiveTranslationJobStatus, type TranslationMode } from '../../shared/translation';
import type { TranslationStats } from '../translation/controller';

export interface TranslationBarProps {
  mode: TranslationMode;
  stats: TranslationStats;
  onChangeMode: (mode: TranslationMode) => void;
  onRetranslate: () => void;
  onStartBackground?: () => void;
  onCancelBackground?: () => void;
  onClose: () => void;
}

const MODES: Array<{ value: TranslationMode; label: string }> = [
  { value: 'original', label: '原文' },
  { value: 'bilingual', label: '双语' },
  { value: 'translated', label: '仅译文' },
];

function formatStatus(mode: TranslationMode, stats: TranslationStats): { text: string; warn: boolean } {
  if (stats.total === 0) return { text: '当前文档无英文段落', warn: false };

  const job = stats.backgroundJob ?? null;
  const jobActive = isActiveTranslationJobStatus(job?.status);

  if (jobActive && job) {
    const label =
      job.status === 'queued' && stats.done === 0 && job.doneCount === 0
        ? `后台排队中 0/${stats.total}`
        : `后台翻译中 ${stats.done}/${stats.total}`;
    if (mode === 'original') {
      return { text: `仅看原文 · ${label}`, warn: false };
    }
    if (stats.jobNotice) {
      return { text: `${label} · ${stats.jobNotice}`, warn: false };
    }
    return { text: label, warn: false };
  }

  if (job && stats.done < stats.total && !stats.busy) {
    if (job.status === 'failed') {
      return {
        text: job.error ? `后台中断：${job.error}` : `后台中断（已译 ${stats.done}/${stats.total}）`,
        warn: true,
      };
    }
    if (job.status === 'partial') {
      const failedNum = stats.failed > 0 ? stats.failed : job.failedCount;
      return {
        text: `后台已完成 ${stats.done}/${stats.total} · ${failedNum} 段失败`,
        warn: true,
      };
    }
  }

  if (stats.jobNotice && stats.done < stats.total) {
    return { text: stats.jobNotice, warn: true };
  }

  if (mode === 'original') {
    return {
      text: stats.done > 0 ? `仅看原文 · 已缓存 ${stats.done}/${stats.total}` : '仅看原文',
      warn: false,
    };
  }
  if (stats.busy || stats.loading > 0) {
    return { text: `翻译中 ${stats.done}/${stats.total}`, warn: false };
  }
  if (stats.error) {
    return { text: stats.error, warn: true };
  }
  if (stats.failed > 0) {
    return { text: `已译 ${stats.done}/${stats.total} · ${stats.failed} 段失败`, warn: true };
  }
  if (stats.done >= stats.total) {
    return { text: `已译 ${stats.total} 段`, warn: false };
  }
  return { text: `已译 ${stats.done}/${stats.total}`, warn: false };
}

export function TranslationBar({
  mode,
  stats,
  onChangeMode,
  onRetranslate,
  onStartBackground,
  onCancelBackground,
  onClose,
}: TranslationBarProps) {
  const job = stats.backgroundJob ?? null;
  const isJobActive = isActiveTranslationJobStatus(job?.status);
  const jobSubmitting = Boolean(stats.jobSubmitting);
  const status = formatStatus(mode, stats);
  const showBgStart = !isJobActive && stats.total > 0 && stats.done < stats.total && Boolean(onStartBackground);
  const showBgCancel = isJobActive && Boolean(onCancelBackground);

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
        <span className={`tr-bar-status${status.warn ? ' is-warn' : ''}`} role="status" aria-live="polite">
          {status.text}
        </span>
        <div className="tr-bar-actions">
          {showBgCancel ? (
            <button
              type="button"
              className="tr-bar-bg-btn is-active"
              aria-label="取消后台翻译"
              title="取消后台全篇翻译（已译段落保留）"
              disabled={jobSubmitting}
              onClick={onCancelBackground}
            >
              <Square size={12} aria-hidden="true" />
              <span>取消后台</span>
            </button>
          ) : showBgStart ? (
            <button
              type="button"
              className="tr-bar-bg-btn"
              aria-label="后台翻全篇"
              title="在后台翻译整篇文档，关闭页面也能继续"
              disabled={jobSubmitting}
              onClick={onStartBackground}
            >
              <Cloud size={13} aria-hidden="true" />
              <span>后台全篇</span>
            </button>
          ) : null}
          <button
            type="button"
            className="icon-btn tr-bar-btn"
            aria-label="重新翻译本篇"
            title="重新翻译本篇"
            disabled={stats.busy || isJobActive || jobSubmitting || stats.total === 0}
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
