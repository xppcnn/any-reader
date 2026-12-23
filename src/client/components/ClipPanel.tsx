import {
  Archive,
  ArchiveRestore,
  BookOpen,
  Check,
  ChevronRight,
  ClipboardPaste,
  Copy,
  ExternalLink,
  FilePenLine,
  ImageDown,
  Languages,
  LoaderCircle,
  RefreshCw,
  Scissors,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { detectClipSourceKind, extractFirstUrlFromText, normalizeClipUrl } from '../../shared/clips';
import type { ClipRecord, ClipTranslationState } from '../../shared/clips';
import {
  isActiveTranslationJobStatus,
  MAX_TRANSLATE_ITEM_CHARS,
  MAX_TRANSLATION_JOB_BODY_BYTES,
  MAX_TRANSLATION_JOB_ITEMS,
  TRANSLATION_TARGET_LANG,
  type TranslateBatchItemInput,
} from '../../shared/translation';
import { ApiRequestError, fetchFileText } from '../api';
import {
  archiveClip,
  archiveClipImages,
  createClip,
  deleteClip,
  fetchClips,
  retryClip,
  saveClipContent,
} from '../clipApi';
import { cancelBackgroundTranslation, startBackgroundTranslation } from '../translationApi';

const LABELS: Record<ClipRecord['status'], string> = {
  queued: '等待处理',
  processing: '保存中',
  ready: '可阅读',
  partial: '有提示',
  failed: '未自动保存',
};

function safeHostname(raw: string): string {
  try {
    return new URL(raw).hostname.replace(/^www\./, '');
  } catch {
    return raw;
  }
}

function formatClipDate(timestamp: number): string {
  try {
    return new Date(timestamp).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' });
  } catch {
    return '';
  }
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
    return {
      text: `已译 ${tr.cachedCount} 段 · ${tr.failedCount} 失败`,
      tone: 'warn',
    };
  }
  if (tr.cachedCount > 0) {
    return { text: `已译 ${tr.cachedCount} 段`, tone: 'done' };
  }
  return null;
}

interface Feedback {
  text: string;
  tone: 'info' | 'error';
}

export function ClipPanel({
  urls,
  aiEnabled = false,
  onOpenFile,
  onDeletedFile,
  onClose,
  onUnauthorized,
}: {
  urls: string[];
  aiEnabled?: boolean;
  onOpenFile: (path: string) => void;
  onDeletedFile?: (filePath: string) => void;
  onClose: () => void;
  onUnauthorized: () => void;
}) {
  const [clips, setClips] = useState<ClipRecord[]>([]);
  const [url, setUrl] = useState(urls[0] ?? '');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [manualFor, setManualFor] = useState<string | null>(null);
  const [manual, setManual] = useState('');
  const [savingManual, setSavingManual] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [copiedBookmarklet, setCopiedBookmarklet] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [translatingId, setTranslatingId] = useState<string | null>(null);

  const load = useCallback(
    (includeArchived = showArchived) => {
      return fetchClips(includeArchived)
        .then(setClips)
        .catch((error: unknown) => {
          if (error instanceof ApiRequestError && error.status === 401) onUnauthorized();
          else setFeedback({ text: error instanceof Error ? error.message : '加载失败', tone: 'error' });
        });
    },
    [onUnauthorized, showArchived],
  );

  useEffect(() => {
    void load(showArchived);
  }, [load, showArchived]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const hasActiveWork = clips.some(
    (x) =>
      x.status === 'queued' ||
      x.status === 'processing' ||
      isActiveTranslationJobStatus(x.translation?.jobStatus),
  );

  // Visibility-aware 4s polling while any clip or background translation job is running.
  useEffect(() => {
    if (!hasActiveWork) return;
    let stopped = false;
    let timerId: number | null = null;

    const clearTimer = () => {
      if (timerId !== null) {
        window.clearTimeout(timerId);
        timerId = null;
      }
    };

    const schedule = () => {
      if (stopped) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      clearTimer();
      timerId = window.setTimeout(() => {
        timerId = null;
        void load(showArchived).finally(() => {
          if (!stopped) schedule();
        });
      }, 4000);
    };

    const onVisibility = () => {
      if (stopped) return;
      if (document.visibilityState === 'hidden') {
        clearTimer();
      } else {
        clearTimer();
        void load(showArchived).finally(() => {
          if (!stopped) schedule();
        });
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility);
    }
    schedule();

    return () => {
      stopped = true;
      clearTimer();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility);
      }
    };
  }, [hasActiveWork, load, showArchived]);

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    const clean = normalizeClipUrl(url);
    if (!clean) {
      setFeedback({ text: '请输入有效的 HTTP(S) 网页地址', tone: 'error' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const { clip, created } = await createClip(clean);
      setClips((prev) => [clip, ...prev.filter((x) => x.id !== clip.id)]);
      setUrl('');
      setFeedback({
        text: created ? `已收藏 ${safeHostname(clip.sourceUrl)}，后台处理中` : '这篇已经收藏过，已为你打开记录',
        tone: 'info',
      });
      if (clip.filePath) onOpenFile(clip.filePath);
    } catch (error) {
      if (error instanceof ApiRequestError && error.status === 401) onUnauthorized();
      setFeedback({
        text: error instanceof Error ? error.message : '收藏失败，内容尚未提交',
        tone: 'error',
      });
    } finally {
      setBusy(false);
    }
  };

  const bookmarklet = `javascript:(()=>{open('${window.location.origin}/?clip='+encodeURIComponent(location.href),'_blank','noopener')})()`;

  const copyBookmarklet = async () => {
    try {
      await navigator.clipboard.writeText(bookmarklet);
      setCopiedBookmarklet(true);
      window.setTimeout(() => setCopiedBookmarklet(false), 2000);
    } catch {
      setFeedback({ text: '复制失败，请长按或手动选中代码复制', tone: 'error' });
    }
  };

  const pasteFromClipboard = async () => {
    try {
      if (!navigator.clipboard?.readText) {
        setFeedback({ text: '当前浏览器不支持一键读取剪贴板，请在输入框内手动粘贴', tone: 'error' });
        return;
      }
      const text = await navigator.clipboard.readText();
      const found = extractFirstUrlFromText(text);
      if (!found) {
        setFeedback({ text: '剪贴板里没有检测到有效网页链接', tone: 'error' });
        return;
      }
      setUrl(found);
      setFeedback({ text: `已填入 ${safeHostname(found)}，点「确认收藏」即可保存`, tone: 'info' });
    } catch {
      setFeedback({ text: '未能读取剪贴板，请允许权限或在输入框内手动粘贴', tone: 'error' });
    }
  };

  const handleSaveManual = async (clipId: string) => {
    if (!manual.trim() || savingManual) return;
    setSavingManual(true);
    try {
      const saved = await saveClipContent(clipId, manual);
      setClips((prev) => prev.map((x) => (x.id === saved.id ? saved : x)));
      setManualFor(null);
      setManual('');
      setFeedback({ text: '正文已保存，现在可以打开阅读', tone: 'info' });
    } catch {
      setFeedback({ text: '正文保存失败，请重试', tone: 'error' });
    } finally {
      setSavingManual(false);
    }
  };

  const handleDelete = async (clip: ClipRecord) => {
    if (deletingId) return;
    setDeletingId(clip.id);
    setFeedback(null);
    try {
      await deleteClip(clip.id);
      setClips((prev) => prev.filter((x) => x.id !== clip.id));
      setConfirmDeleteId(null);
      if (manualFor === clip.id) {
        setManualFor(null);
        setManual('');
      }
      if (clip.filePath) onDeletedFile?.(clip.filePath);
      setFeedback({
        text: clip.filePath ? '已删除收藏及对应 R2 文件' : '已删除收藏记录',
        tone: 'info',
      });
    } catch (error) {
      if (error instanceof ApiRequestError && error.status === 401) onUnauthorized();
      setFeedback({
        text: error instanceof Error ? error.message : '删除失败，请重试',
        tone: 'error',
      });
    } finally {
      setDeletingId(null);
    }
  };

  const handleStartTranslation = async (clip: ClipRecord) => {
    if (!clip.filePath || translatingId) return;
    setTranslatingId(clip.id);
    setFeedback(null);
    try {
      const markdown = await fetchFileText(clip.filePath);
      const [{ renderMarkdown }, { extractTranslatableSegments }] = await Promise.all([
        import('../viewers/md-renderer'),
        import('../translation/segments'),
      ]);
      const rendered = renderMarkdown(markdown, { docPath: clip.filePath });
      const offscreen = document.createElement('div');
      offscreen.className = 'md-content';
      offscreen.innerHTML = rendered.html;
      const segments = extractTranslatableSegments(offscreen);

      const seenHashes = new Set<string>();
      const encoder = new TextEncoder();
      const maxBytes = MAX_TRANSLATION_JOB_BODY_BYTES - 8192;
      const items: TranslateBatchItemInput[] = [];
      let totalEligible = 0;
      let usedBytes = 0;

      for (const seg of segments) {
        if (!seg.sourceText || seg.sourceText.length > MAX_TRANSLATE_ITEM_CHARS) continue;
        if (seenHashes.has(seg.hash)) continue;
        seenHashes.add(seg.hash);
        totalEligible += 1;
        if (items.length >= MAX_TRANSLATION_JOB_ITEMS) continue;
        const entry: TranslateBatchItemInput = { hash: seg.hash, text: seg.sourceText, kind: seg.kind };
        const entryBytes = encoder.encode(JSON.stringify(entry)).byteLength + 1;
        if (items.length > 0 && usedBytes + entryBytes > maxBytes) continue;
        items.push(entry);
        usedBytes += entryBytes;
      }

      if (items.length === 0) {
        setFeedback({ text: '这篇文档没有需要英译中的英文段落', tone: 'info' });
        return;
      }

      const res = await startBackgroundTranslation({
        docPath: clip.filePath,
        targetLang: TRANSLATION_TARGET_LANG,
        items,
      });

      if (res.alreadyCached) {
        await load(showArchived);
        setFeedback({ text: '这篇文档已全部译完，打开即可秒看双语', tone: 'info' });
        return;
      }

      if (res.job) {
        const job = res.job;
        setClips((prev) =>
          prev.map((x) =>
            x.id === clip.id
              ? {
                  ...x,
                  translation: {
                    cachedCount: x.translation?.cachedCount ?? 0,
                    jobId: job.id,
                    jobStatus: job.status,
                    doneCount: job.doneCount,
                    totalCount: job.totalCount,
                    failedCount: job.failedCount,
                    error: job.error,
                  },
                }
              : x,
          ),
        );
        const truncated = items.length < totalEligible;
        setFeedback({
          text: truncated
            ? `已提交前 ${items.length} 段后台翻译，关闭页面也会继续`
            : `已提交后台翻译（共 ${job.totalCount} 段），关闭页面也会继续`,
          tone: 'info',
        });
      }
    } catch (error) {
      if (error instanceof ApiRequestError && error.status === 401) onUnauthorized();
      setFeedback({
        text: error instanceof Error ? error.message : '启动后台翻译失败，请重试',
        tone: 'error',
      });
    } finally {
      setTranslatingId(null);
    }
  };

  const handleCancelTranslation = async (clip: ClipRecord) => {
    const jobId = clip.translation?.jobId;
    if (!jobId || translatingId) return;
    setTranslatingId(clip.id);
    setFeedback(null);
    try {
      await cancelBackgroundTranslation(jobId);
      await load(showArchived);
      setFeedback({ text: '已取消后台翻译，已译段落保留', tone: 'info' });
    } catch (error) {
      if (error instanceof ApiRequestError && error.status === 401) onUnauthorized();
      setFeedback({
        text: error instanceof Error ? error.message : '取消后台翻译失败',
        tone: 'error',
      });
    } finally {
      setTranslatingId(null);
    }
  };

  const normalizedInput = url ? normalizeClipUrl(url) : null;
  const activeCount = clips.filter((x) => x.archivedAt === null).length;
  const archivedCount = clips.length - activeCount;
  const visible = clips.filter((x) => (showArchived ? x.archivedAt !== null : x.archivedAt === null));

  return (
    <div className="clip-backdrop" onClick={onClose}>
      <aside
        className="clip-panel"
        role="dialog"
        aria-modal="true"
        aria-label="剪藏与稍后阅读"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="clip-head">
          <div className="clip-head-title">
            <span className="clip-mark" aria-hidden="true">
              <Scissors size={15} />
            </span>
            <h2>稍后阅读</h2>
          </div>
          <button type="button" className="icon-btn clip-close" onClick={onClose} aria-label="关闭">
            <X size={18} aria-hidden="true" />
          </button>
        </header>

        <div className="clip-body">
          <section className="clip-composer" aria-label="收藏新网页">
            <form className="clip-form" autoComplete="off" data-form-type="other" onSubmit={(event) => void submit(event)}>
              <div className="clip-field-head">
                <label className="clip-field-label" htmlFor="clip-url-input">
                  网页链接
                </label>
                <button
                  type="button"
                  className="clip-paste-btn"
                  onClick={() => void pasteFromClipboard()}
                >
                  <ClipboardPaste size={13} aria-hidden="true" />
                  粘贴剪贴板
                </button>
              </div>
              <div className="clip-input-wrap">
                <input
                  id="clip-url-input"
                  className="clip-input"
                  type="text"
                  inputMode="url"
                  name="clip-url"
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  data-form-type="other"
                  data-lpignore="true"
                  data-1p-ignore="true"
                  aria-label="网页地址"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="粘贴网页链接，如 https://…"
                />
                {url ? (
                  <button
                    type="button"
                    className="clip-input-clear"
                    onClick={() => setUrl('')}
                    aria-label="清空链接"
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                ) : null}
              </div>

              {urls.length > 1 ? (
                <div className="clip-shared-block">
                  <span className="clip-shared-label">系统分享了 {urls.length} 个链接：</span>
                  <div className="clip-shared-chips">
                    {urls.map((item) => (
                      <button
                        key={item}
                        type="button"
                        className={`clip-shared-chip${url === item ? ' is-selected' : ''}`}
                        onClick={() => setUrl(item)}
                      >
                        {safeHostname(item)}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              <div className="clip-composer-foot">
                <span className="clip-host-hint">
                  {normalizedInput ? (
                    <>
                      目标站点 <strong className="clip-host-name">{safeHostname(normalizedInput)}</strong>
                    </>
                  ) : (
                    '支持公开博客、微信公众号与 X 推文/长文'
                  )}
                </span>
                <button type="submit" className="btn-primary clip-submit-btn" disabled={busy}>
                  {busy ? (
                    <LoaderCircle size={15} className="clip-spin" aria-hidden="true" />
                  ) : (
                    <Scissors size={15} aria-hidden="true" />
                  )}
                  {busy ? '正在保存…' : '确认收藏'}
                </button>
              </div>
            </form>

            {feedback ? (
              <p className={`clip-feedback is-${feedback.tone}`} role="status">
                {feedback.text}
              </p>
            ) : null}
          </section>

          <details className="clip-bookmarklet">
            <summary className="clip-bookmarklet-summary">
              <ChevronRight size={14} className="clip-bookmarklet-chevron" aria-hidden="true" />
              <span>Mac 跳转书签</span>
              <span className="clip-bookmarklet-hint">一键收藏当前网页</span>
            </summary>
            <div className="clip-bookmarklet-body">
              <p className="clip-bookmarklet-desc">
                在浏览器书签栏新建书签，将下方代码粘贴为书签网址，浏览文章时点击即可跳转收藏。
              </p>
              <code className="clip-bookmarklet-code">{bookmarklet}</code>
              <div className="clip-bookmarklet-actions">
                <button type="button" className="btn-ghost clip-btn" onClick={() => void copyBookmarklet()}>
                  {copiedBookmarklet ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                  {copiedBookmarklet ? '已复制代码' : '复制书签代码'}
                </button>
              </div>
            </div>
          </details>

          <section className="clip-section" aria-label="收藏列表">
            <div className="clip-section-head">
              <h3 className="clip-section-title">收藏记录</h3>
              <div className="seg clip-filter" role="group" aria-label="收藏筛选">
                <button
                  type="button"
                  aria-pressed={!showArchived}
                  onClick={() => {
                    setConfirmDeleteId(null);
                    setShowArchived(false);
                  }}
                >
                  待读{activeCount > 0 ? ` ${activeCount}` : ''}
                </button>
                <button
                  type="button"
                  aria-pressed={showArchived}
                  onClick={() => {
                    setConfirmDeleteId(null);
                    setShowArchived(true);
                  }}
                >
                  已归档{archivedCount > 0 ? ` ${archivedCount}` : ''}
                </button>
              </div>
            </div>

            {visible.length === 0 ? (
              <div className="clip-empty">
                <span className="clip-empty-icon" aria-hidden="true">
                  <Scissors size={20} />
                </span>
                <p className="clip-empty-title">{showArchived ? '还没有已归档的文章' : '还没有收藏记录'}</p>
                <p className="clip-empty-sub">
                  {showArchived
                    ? '读完的文章点「归档」后会收纳到这里。'
                    : '粘贴链接、通过安卓分享菜单或 Mac 跳转书签即可收藏。'}
                </p>
              </div>
            ) : (
              <div className="clip-list">
                {visible.map((clip) => {
                  const hasFailedOrPendingImg = clip.images.some(
                    (image) => image.status === 'failed' || image.status === 'pending',
                  );
                  const linkedImgCount = clip.images.filter((image) => image.status === 'linked').length;
                  const clipBusy = clip.status === 'queued' || clip.status === 'processing';
                  const canRetry =
                    clip.status === 'failed' ||
                    Boolean(clip.error) ||
                    (Boolean(clip.filePath) && hasFailedOrPendingImg && !clipBusy);
                  const canArchiveImages =
                    Boolean(clip.filePath) && !hasFailedOrPendingImg && linkedImgCount > 0 && !clipBusy;
                  const sourceKind = detectClipSourceKind(clip.sourceUrl);
                  const sourceTag = sourceKind === 'x' ? 'X' : sourceKind === 'wechat' ? '公众号' : null;
                  const isManualOpen = manualFor === clip.id;
                  const tr = clip.translation;
                  const trBadge = translationBadgeInfo(tr);
                  const trActive = isActiveTranslationJobStatus(tr?.jobStatus);
                  const trBusy = translatingId === clip.id;
                  const canTranslate = aiEnabled && Boolean(clip.filePath) && !clipBusy;
                  const isConfirmDelete = confirmDeleteId === clip.id;
                  const isDeleting = deletingId === clip.id;

                  return (
                    <article key={clip.id} className="clip-card">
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
                        <button
                          type="button"
                          className="clip-card-title is-link"
                          onClick={() => onOpenFile(clip.filePath)}
                        >
                          {clip.title}
                        </button>
                      ) : (
                        <h4 className="clip-card-title">{clip.title}</h4>
                      )}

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

                      <div className="clip-card-actions">
                        {clip.filePath ? (
                          <button
                            type="button"
                            className="btn-primary clip-btn"
                            onClick={() => onOpenFile(clip.filePath)}
                          >
                            <BookOpen size={14} aria-hidden="true" />
                            打开阅读
                          </button>
                        ) : null}

                        {canTranslate ? (
                          trActive && tr?.jobId ? (
                            <button
                              type="button"
                              className="btn-ghost clip-btn clip-btn-danger"
                              disabled={trBusy}
                              onClick={() => void handleCancelTranslation(clip)}
                            >
                              {trBusy ? (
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
                              disabled={trBusy}
                              onClick={() => void handleStartTranslation(clip)}
                            >
                              {trBusy ? (
                                <LoaderCircle size={14} className="clip-spin" aria-hidden="true" />
                              ) : (
                                <Languages size={14} aria-hidden="true" />
                              )}
                              {trBusy
                                ? '提交中…'
                                : tr?.jobStatus === 'failed' || tr?.jobStatus === 'partial'
                                  ? '续翻剩余'
                                  : '后台翻译'}
                            </button>
                          ) : null
                        ) : null}

                        {canRetry ? (
                          <button
                            type="button"
                            className="btn-ghost clip-btn"
                            onClick={() =>
                              void retryClip(clip.id)
                                .then(() => load(showArchived))
                                .catch(() => setFeedback({ text: '重试提交失败', tone: 'error' }))
                            }
                          >
                            <RefreshCw size={14} aria-hidden="true" />
                            {clip.filePath ? '补齐配图' : '重试自动抓取'}
                          </button>
                        ) : null}

                        {canArchiveImages ? (
                          <button
                            type="button"
                            className="btn-ghost clip-btn"
                            onClick={() =>
                              void archiveClipImages(clip.id)
                                .then((updated) => {
                                  setClips((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
                                  setFeedback({ text: `已提交转存 ${linkedImgCount} 张配图到 R2`, tone: 'info' });
                                })
                                .catch((err: unknown) =>
                                  setFeedback({
                                    text: err instanceof Error ? err.message : '转存配图提交失败',
                                    tone: 'error',
                                  }),
                                )
                            }
                          >
                            <ImageDown size={14} aria-hidden="true" />
                            转存配图到 R2 ({linkedImgCount})
                          </button>
                        ) : null}

                        <button
                          type="button"
                          className={`btn-ghost clip-btn${isManualOpen ? ' is-active' : ''}`}
                          aria-expanded={isManualOpen}
                          onClick={() => {
                            setManualFor(isManualOpen ? null : clip.id);
                            setManual('');
                          }}
                        >
                          <FilePenLine size={14} aria-hidden="true" />
                          补录正文
                        </button>

                        <div className="clip-card-tail-actions">
                          <button
                            type="button"
                            className="btn-ghost clip-btn clip-btn-muted"
                            onClick={() =>
                              void archiveClip(clip.id, clip.archivedAt === null)
                                .then(() => load(showArchived))
                                .catch(() => setFeedback({ text: '归档失败', tone: 'error' }))
                            }
                          >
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
                                onClick={() => void handleDelete(clip)}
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
                                onClick={() => setConfirmDeleteId(null)}
                              >
                                取消
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              className="btn-ghost clip-btn clip-btn-muted clip-btn-delete"
                              aria-label="删除收藏"
                              onClick={() => setConfirmDeleteId(clip.id)}
                            >
                              <Trash2 size={14} aria-hidden="true" />
                              删除
                            </button>
                          )}
                        </div>
                      </div>

                      {isManualOpen ? (
                        <div className="clip-manual">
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
                            value={manual}
                            onChange={(e) => setManual(e.target.value)}
                            rows={7}
                            placeholder="粘贴文章的 Markdown 或纯文本正文…"
                          />
                          <div className="clip-manual-actions">
                            <button
                              type="button"
                              className="btn-ghost clip-btn"
                              onClick={() => {
                                setManualFor(null);
                                setManual('');
                              }}
                              disabled={savingManual}
                            >
                              取消
                            </button>
                            <button
                              type="button"
                              className="btn-primary clip-btn"
                              disabled={!manual.trim() || savingManual}
                              onClick={() => void handleSaveManual(clip.id)}
                            >
                              {savingManual ? '保存中…' : '保存正文'}
                            </button>
                          </div>
                        </div>
                      ) : null}
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </aside>
    </div>
  );
}
