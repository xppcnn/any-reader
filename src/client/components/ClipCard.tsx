import {
  Archive,
  ArchiveRestore,
  BookOpen,
  ExternalLink,
  FilePenLine,
  ImageDown,
  Languages,
  LoaderCircle,
  RefreshCw,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import {
  detectClipSourceKind,
  type ClipProgressState,
  type ClipRecord,
  type ClipTagSummary,
  type ClipTranslationState,
} from '../../shared/clips';
import { isActiveTranslationJobStatus } from '../../shared/translation';
import { ClipTagEditor } from './ClipTagEditor';

const LABELS: Record<ClipRecord['status'], string> = {
  queued: '等待处理',
  processing: '保存中',
  ready: '可阅读',
  partial: '有提示',
  failed: '未自动保存',
};

export function safeHostname(raw: string): string {
  try {
    return new URL(raw).hostname.replace(/^www\./, '');
  } catch {
    return raw;
  }
}

export function formatClipDate(timestamp: number): string {
  try {
    return new Date(timestamp).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' });
  } catch {
    return '';
  }
}

function progressBadgeInfo(
  filePath: string,
  progress: ClipProgressState | null | undefined,
): { text: string; tone: 'unread' | 'reading' | 'done' } | null {
  if (!filePath) return null;
  const fraction = progress?.fraction ?? 0;
  if (fraction >= 0.98) return { text: '已读完', tone: 'done' };
  if (fraction > 0) return { text: `已读 ${Math.max(1, Math.round(fraction * 100))}%`, tone: 'reading' };
  return { text: '未读', tone: 'unread' };
}

function translationBadgeInfo(
  tr: ClipTranslationState | null | undefined,
): { text: string; tone: 'running' | 'done' | 'warn'; title?: string } | null {
  if (!tr) return null;
  if (isActiveTranslationJobStatus(tr.jobStatus)) {
    if (tr.jobStatus === 'queued' && tr.doneCount === 0) {
      return { text: '后台翻译排队中', tone: 'running' };
    }
    return { text: `后台翻译中 ${tr.doneCount}/${tr.totalCount}`, tone: 'running' };
  }
  if (tr.jobStatus === 'failed') {
    return {
      text: tr.cachedCount > 0 ? `翻译中断 · 已译 ${tr.cachedCount} 段` : '翻译中断',
      tone: 'warn',
      title: tr.error || undefined,
    };
  }
  if (tr.jobStatus === 'partial') {
    return { text: `已译 ${tr.cachedCount} 段 · ${tr.failedCount} 失败`, tone: 'warn' };
  }
  if (tr.cachedCount > 0) {
    return { text: `已译 ${tr.cachedCount} 段`, tone: 'done' };
  }
  return null;
}

export interface ClipCardProps {
  clip: ClipRecord;
  allTags: ClipTagSummary[];
  aiEnabled: boolean;
  isManualOpen: boolean;
  manualTitle: string;
  manualBody: string;
  savingManual: boolean;
  isConfirmDelete: boolean;
  isDeleting: boolean;
  isTranslating: boolean;
  isTagging: boolean;
  onOpenFile: (path: string) => void;
  onClickTag?: (tag: string) => void;
  onUpdateTags: (clip: ClipRecord, nextTags: string[]) => void;
  onAutoTag: (clip: ClipRecord) => void;
  onStartTranslation: (clip: ClipRecord) => void;
  onCancelTranslation: (clip: ClipRecord) => void;
  onRetry: (clip: ClipRecord) => void;
  onRefetch: (clip: ClipRecord) => void;
  onArchiveImages: (clip: ClipRecord, linkedImgCount: number) => void;
  onToggleManual: (clip: ClipRecord) => void;
  onChangeManualTitle: (value: string) => void;
  onChangeManualBody: (value: string) => void;
  onSaveManual: (clipId: string) => void;
  onCancelManual: () => void;
  onToggleArchive: (clip: ClipRecord) => void;
  onRequestDelete: (clipId: string) => void;
  onCancelDelete: () => void;
  onConfirmDelete: (clip: ClipRecord) => void;
}

export function ClipCard({
  clip,
  allTags,
  aiEnabled,
  isManualOpen,
  manualTitle,
  manualBody,
  savingManual,
  isConfirmDelete,
  isDeleting,
  isTranslating,
  isTagging,
  onOpenFile,
  onClickTag,
  onUpdateTags,
  onAutoTag,
  onStartTranslation,
  onCancelTranslation,
  onRetry,
  onRefetch,
  onArchiveImages,
  onToggleManual,
  onChangeManualTitle,
  onChangeManualBody,
  onSaveManual,
  onCancelManual,
  onToggleArchive,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete,
}: ClipCardProps) {
  const hasFailedOrPendingImg = clip.images.some((image) => image.status === 'failed' || image.status === 'pending');
  const linkedImgCount = clip.images.filter((image) => image.status === 'linked').length;
  const clipBusy = clip.status === 'queued' || clip.status === 'processing';
  const canRetry =
    clip.status === 'failed' ||
    Boolean(clip.error) ||
    (Boolean(clip.filePath) && hasFailedOrPendingImg && !clipBusy);
  const canRefetch = Boolean(clip.filePath) && !clipBusy;
  const canArchiveImages = Boolean(clip.filePath) && !hasFailedOrPendingImg && linkedImgCount > 0 && !clipBusy;
  const sourceKind = detectClipSourceKind(clip.sourceUrl);
  const sourceTag = sourceKind === 'x' ? 'X' : sourceKind === 'wechat' ? '公众号' : null;
  const tr = clip.translation;
  const trBadge = translationBadgeInfo(tr);
  const progressBadge = progressBadgeInfo(clip.filePath, clip.progress);
  const trActive = isActiveTranslationJobStatus(tr?.jobStatus);
  const canTranslate = aiEnabled && Boolean(clip.filePath) && !clipBusy;
  const canAutoTag = aiEnabled && Boolean(clip.filePath) && !clipBusy;
  const unsavedImages = clip.images.filter((img) => img.status !== 'saved');
  const tags = clip.tags ?? [];

  return (
    <article className="clip-card">
      <div className="clip-card-meta">
        <div className="clip-card-source">
          {sourceTag ? <span className="clip-source-tag">{sourceTag}</span> : null}
          <a
            className="clip-domain"
            href={clip.sourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            title={clip.sourceUrl}
          >
            <span className="clip-domain-text">{safeHostname(clip.sourceUrl)}</span>
            <ExternalLink size={12} aria-hidden="true" />
          </a>
          <span className="clip-dot" aria-hidden="true">
            ·
          </span>
          <time className="clip-date">{formatClipDate(clip.createdAt)}</time>
        </div>
        <div className="clip-card-badges">
          {progressBadge ? (
            <span className={`clip-progress-badge is-${progressBadge.tone}`}>{progressBadge.text}</span>
          ) : null}
          {trBadge ? (
            <span className={`clip-tr-badge is-${trBadge.tone}`} title={trBadge.title}>
              {trBadge.tone === 'running' ? (
                <LoaderCircle size={11} className="clip-spin" aria-hidden="true" />
              ) : (
                <Languages size={11} aria-hidden="true" />
              )}
              {trBadge.text}
            </span>
          ) : null}
          <span className={`clip-status is-${clip.status}`}>
            {clip.status === 'processing' ? (
              <LoaderCircle size={11} className="clip-spin" aria-hidden="true" />
            ) : (
              <span className="clip-status-dot" aria-hidden="true" />
            )}
            {LABELS[clip.status]}
          </span>
        </div>
      </div>

      {clip.filePath ? (
        <button type="button" className="clip-card-title is-link" onClick={() => onOpenFile(clip.filePath)}>
          {clip.title}
        </button>
      ) : (
        <h4 className="clip-card-title">{clip.title}</h4>
      )}

      <ClipTagEditor
        tags={tags}
        allTags={allTags}
        busy={isTagging}
        onChangeTags={(next) => onUpdateTags(clip, next)}
        onClickTag={onClickTag}
      />

      {clip.error ? (
        <p className="clip-alert is-error" role="alert">
          {clip.error}
        </p>
      ) : null}

      {clip.warnings.map((warning) => (
        <p key={warning} className="clip-alert is-warn">
          {warning}
        </p>
      ))}

      {unsavedImages.length > 0 && hasFailedOrPendingImg ? (
        <details className="clip-images-detail">
          <summary>配图详情（{unsavedImages.length} 张未转存）</summary>
          <ul>
            {unsavedImages.map((img) => (
              <li key={img.ref}>
                <span className={`clip-img-state is-${img.status}`}>
                  {img.status === 'failed' ? '失败' : img.status === 'pending' ? '待转存' : '外链'}
                </span>
                <a href={img.source} target="_blank" rel="noopener noreferrer">
                  {img.ref}
                </a>
                {img.error ? <span className="clip-img-err">{img.error}</span> : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      <div className="clip-card-actions">
        {clip.filePath ? (
          <button type="button" className="btn-primary clip-btn" onClick={() => onOpenFile(clip.filePath)}>
            <BookOpen size={14} aria-hidden="true" />
            打开阅读
          </button>
        ) : null}

        {canAutoTag ? (
          <button
            type="button"
            className="btn-ghost clip-btn"
            disabled={isTagging}
            onClick={() => onAutoTag(clip)}
            title="由 AI 根据正文推荐标签并优先复用已有标签"
          >
            {isTagging ? (
              <LoaderCircle size={13} className="clip-spin" aria-hidden="true" />
            ) : (
              <Sparkles size={13} aria-hidden="true" />
            )}
            {isTagging ? '打标中…' : 'AI 打标'}
          </button>
        ) : null}

        {canTranslate ? (
          trActive && tr?.jobId ? (
            <button
              type="button"
              className="btn-ghost clip-btn clip-btn-danger"
              disabled={isTranslating}
              onClick={() => onCancelTranslation(clip)}
            >
              {isTranslating ? (
                <LoaderCircle size={13} className="clip-spin" aria-hidden="true" />
              ) : (
                <Square size={12} aria-hidden="true" />
              )}
              取消翻译
            </button>
          ) : tr?.jobStatus !== 'done' ? (
            <button
              type="button"
              className="btn-ghost clip-btn"
              disabled={isTranslating}
              onClick={() => onStartTranslation(clip)}
            >
              {isTranslating ? (
                <LoaderCircle size={14} className="clip-spin" aria-hidden="true" />
              ) : (
                <Languages size={14} aria-hidden="true" />
              )}
              {isTranslating
                ? '提交中…'
                : tr?.jobStatus === 'failed' || tr?.jobStatus === 'partial'
                  ? '续翻剩余'
                  : '后台翻译'}
            </button>
          ) : null
        ) : null}

        {canRetry ? (
          <button type="button" className="btn-ghost clip-btn" onClick={() => onRetry(clip)}>
            <RefreshCw size={14} aria-hidden="true" />
            {clip.filePath ? '补齐配图' : '重试自动抓取'}
          </button>
        ) : null}

        {canRefetch ? (
          <button type="button" className="btn-ghost clip-btn" onClick={() => onRefetch(clip)}>
            <RefreshCw size={14} aria-hidden="true" />
            重新抓取
          </button>
        ) : null}

        {canArchiveImages ? (
          <button type="button" className="btn-ghost clip-btn" onClick={() => onArchiveImages(clip, linkedImgCount)}>
            <ImageDown size={14} aria-hidden="true" />
            转存配图到 R2 ({linkedImgCount})
          </button>
        ) : null}

        <button
          type="button"
          className={`btn-ghost clip-btn${isManualOpen ? ' is-active' : ''}`}
          aria-expanded={isManualOpen}
          onClick={() => onToggleManual(clip)}
        >
          <FilePenLine size={14} aria-hidden="true" />
          补录正文
        </button>

        <div className="clip-card-tail-actions">
          <button type="button" className="btn-ghost clip-btn clip-btn-muted" onClick={() => onToggleArchive(clip)}>
            {clip.archivedAt === null ? (
              <Archive size={14} aria-hidden="true" />
            ) : (
              <ArchiveRestore size={14} aria-hidden="true" />
            )}
            {clip.archivedAt === null ? '归档' : '恢复'}
          </button>

          {isConfirmDelete ? (
            <>
              <button
                type="button"
                className="btn-ghost clip-btn clip-btn-danger-solid"
                disabled={isDeleting}
                onClick={() => onConfirmDelete(clip)}
              >
                {isDeleting ? (
                  <LoaderCircle size={13} className="clip-spin" aria-hidden="true" />
                ) : (
                  <Trash2 size={13} aria-hidden="true" />
                )}
                {isDeleting ? '删除中…' : '确认删除'}
              </button>
              <button
                type="button"
                className="btn-ghost clip-btn clip-btn-muted"
                disabled={isDeleting}
                onClick={onCancelDelete}
              >
                取消
              </button>
            </>
          ) : (
            <button
              type="button"
              className="btn-ghost clip-btn clip-btn-muted clip-btn-delete"
              aria-label="删除收藏"
              onClick={() => onRequestDelete(clip.id)}
            >
              <Trash2 size={14} aria-hidden="true" />
              删除
            </button>
          )}
        </div>
      </div>

      {isManualOpen ? (
        <div className="clip-manual">
          <input
            type="text"
            className="clip-manual-title"
            aria-label="文章标题（选填）"
            value={manualTitle}
            onChange={(e) => onChangeManualTitle(e.target.value)}
            placeholder="文章标题（选填，留空保持当前标题）"
          />
          <textarea
            className="clip-textarea"
            aria-label="手动补录 Markdown 或正文"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            data-form-type="other"
            data-lpignore="true"
            data-1p-ignore="true"
            value={manualBody}
            onChange={(e) => onChangeManualBody(e.target.value)}
            rows={7}
            placeholder="粘贴文章的 Markdown 或纯文本正文…"
          />
          <div className="clip-manual-actions">
            <button type="button" className="btn-ghost clip-btn" onClick={onCancelManual} disabled={savingManual}>
              取消
            </button>
            <button
              type="button"
              className="btn-primary clip-btn"
              disabled={!manualBody.trim() || savingManual}
              onClick={() => onSaveManual(clip.id)}
            >
              {savingManual ? '保存中…' : '保存正文'}
            </button>
          </div>
        </div>
      ) : null}
    </article>
  );
}
