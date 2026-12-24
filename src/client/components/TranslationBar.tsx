import { Cloud, Languages, RotateCw, Square, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  isActiveTranslationJobStatus,
  MAX_TRANSLATION_JOB_ITEMS,
  type TranslationMode,
} from '../../shared/translation';
import type { TranslationStats } from '../translation/controller';

export interface TranslationBarProps {
  mode: TranslationMode;
  stats: TranslationStats;
  onChangeMode: (mode: TranslationMode) => void;
  onRetranslate: () => void;
  onRetryFailed?: () => void;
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
  if (stats.total === 0) return { text: '当前文档无可译外文段落', warn: false };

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
  onRetryFailed,
  onStartBackground,
  onCancelBackground,
  onClose,
}: TranslationBarProps) {
  const [confirmRetranslate, setConfirmRetranslate] = useState(false);

  useEffect(() => {
    if (!confirmRetranslate) return;
    const timer = window.setTimeout(() => setConfirmRetranslate(false), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmRetranslate]);

  const job = stats.backgroundJob ?? null;
  const isJobActive = isActiveTranslationJobStatus(job?.status);
  const jobSubmitting = Boolean(stats.jobSubmitting);
  const status = formatStatus(mode, stats);
  const remaining = Math.max(0, stats.total - stats.done);
  const showBgStart = !isJobActive && stats.total > 0 && remaining > 0 && Boolean(onStartBackground);
  const showBgCancel = isJobActive && Boolean(onCancelBackground);
  const showRetryFailed = !isJobActive && !stats.busy && stats.failed > 0 && Boolean(onRetryFailed);
  const bgLabel =
    remaining > MAX_TRANSLATION_JOB_ITEMS
      ? `后台翻前 ${MAX_TRANSLATION_JOB_ITEMS} 段`
      : '后台全篇';
  const retranslateDisabled = stats.busy || isJobActive || jobSubmitting || stats.total === 0;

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
          {showRetryFailed ? (
            <button
              type="button"
              className="tr-bar-bg-btn"
              aria-label="重试失败段落"
              title="重新翻译失败的段落"
              onClick={onRetryFailed}
            >
              <RotateCw size={12} aria-hidden="true" />
              <span>重试失败</span>
            </button>
          ) : null}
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
              <span>{bgLabel}</span>
            </button>
          ) : null}
          {confirmRetranslate && !retranslateDisabled ? (
            <button
              type="button"
              className="tr-bar-bg-btn is-warn-confirm"
              aria-label="确认重新翻译本篇"
              title="将清空本篇译文缓存并重新翻译"
              onClick={() => {
                setConfirmRetranslate(false);
                onRetranslate();
              }}
            >
              确认重译
            </button>
          ) : (
            <button
              type="button"
              className="icon-btn tr-bar-btn"
              aria-label="重新翻译本篇"
              title="重新翻译本篇"
              disabled={retranslateDisabled}
              onClick={() => setConfirmRetranslate(true)}
            >
              <RotateCw size={15} className={stats.busy ? 'tr-spin' : undefined} aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            className="icon-btn tr-bar-btn"
            aria-label="关闭中英对照"
            title="收起翻译控制条"
            onClick={onClose}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
