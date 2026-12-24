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
  Search,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { detectClipSourceKind, extractFirstUrlFromText, normalizeClipUrl } from '../../shared/clips';
import type { ClipProgressState, ClipRecord, ClipTranslationState } from '../../shared/clips';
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
  fetchClipsPage,
  refetchClip,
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

type ClipFilterKind = 'all' | 'web' | 'wechat' | 'x' | 'failed';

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
  onLibraryChange,
  onClose,
  onUnauthorized,
}: {
  urls: string[];
  aiEnabled?: boolean;
  onOpenFile: (path: string) => void;
  onDeletedFile?: (filePath: string) => void;
  onLibraryChange?: () => void;
  onClose: () => void;
  onUnauthorized: () => void;
}) {
  const [clips, setClips] = useState<ClipRecord[]>([]);
  const [counts, setCounts] = useState<{ active: number; archived: number } | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [url, setUrl] = useState(urls[0] ?? '');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [manualFor, setManualFor] = useState<string | null>(null);
  const [manualTitle, setManualTitle] = useState('');
  const [manual, setManual] = useState('');
  const [savingManual, setSavingManual] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterKind, setFilterKind] = useState<ClipFilterKind>('all');
  const [copiedBookmarklet, setCopiedBookmarklet] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [translatingId, setTranslatingId] = useState<string | null>(null);
  const readyPathsRef = useRef<Set<string>>(new Set());

  const handleActionError = useCallback(
    (error: unknown, fallback: string) => {
      if (error instanceof ApiRequestError && error.status === 401) {
        onUnauthorized();
        return;
      }
      setFeedback({ text: error instanceof Error && error.message ? error.message : fallback, tone: 'error' });
    },
    [onUnauthorized],
  );

  const load = useCallback(
    (includeArchived = showArchived, options: { silent?: boolean } = {}) => {
      if (!options.silent) setRefreshing(true);
      return fetchClipsPage({ archived: includeArchived ? 'archived' : 'active' })
        .then((res) => {
          setClips(res.clips);
          if (res.counts) setCounts(res.counts);
          setHasMore(Boolean(res.hasMore));
          // Detect newly-ready clip files so bookshelf / sidebar tree stay in sync.
          const prevReady = readyPathsRef.current;
          let newlyReady = false;
          for (const clip of res.clips) {
            if (clip.filePath && !prevReady.has(clip.filePath)) {
              if (prevReady.size > 0) newlyReady = true;
              prevReady.add(clip.filePath);
            }
          }
          if (newlyReady) onLibraryChange?.();
        })
        .catch((error: unknown) => handleActionError(error, '加载失败'))
        .finally(() => {
          setLoading(false);
          setRefreshing(false);
        });
    },
    [handleActionError, onLibraryChange, showArchived],
  );

  const loadMore = useCallback(() => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    fetchClipsPage({ archived: showArchived ? 'archived' : 'active', offset: clips.length })
      .then((res) => {
        setClips((prev) => {
          const seen = new Set(prev.map((x) => x.id));
          return [...prev, ...res.clips.filter((x) => !seen.has(x.id))];
        });
        if (res.counts) setCounts(res.counts);
        setHasMore(Boolean(res.hasMore));
      })
      .catch((error: unknown) => handleActionError(error, '加载更多失败'))
      .finally(() => setLoadingMore(false));
  }, [clips.length, handleActionError, hasMore, loadingMore, showArchived]);

  useEffect(() => {
    setLoading(true);
    void load(showArchived, { silent: true });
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

  // Refresh on tab focus even when idle, and poll every 4s while any clip or background translation job is running.
  useEffect(() => {
    let stopped = false;
    let timerId: number | null = null;

    const clearTimer = () => {
      if (timerId !== null) {
        window.clearTimeout(timerId);
        timerId = null;
      }
    };

    const schedule = () => {
      if (stopped || !hasActiveWork) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      clearTimer();
      timerId = window.setTimeout(() => {
        timerId = null;
        void load(showArchived, { silent: true }).finally(() => {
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
        void load(showArchived, { silent: true }).finally(() => {
          if (!stopped) schedule();
        });
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility);
    }
    if (hasActiveWork) schedule();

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
      setShowArchived(false);
      setClips((prev) => [clip, ...prev.filter((x) => x.id !== clip.id)]);
      if (created) {
        setCounts((prev) => (prev ? { ...prev, active: prev.active + 1 } : prev));
      }
      setUrl('');
      if (created) {
        setFeedback({ text: `已收藏 ${safeHostname(clip.sourceUrl)}，后台处理中`, tone: 'info' });
      } else if (clip.filePath) {
        setFeedback({ text: '这篇已经收藏过，已为你打开记录', tone: 'info' });
        onOpenFile(clip.filePath);
      } else if (clip.status === 'failed') {
        setFeedback({ text: '这篇之前抓取失败，可点击「重试自动抓取」或「补录正文」', tone: 'info' });
      } else {
        setFeedback({ text: '这篇已在队列中，正在后台抓取', tone: 'info' });
      }
    } catch (error) {
      handleActionError(error, '收藏失败，内容尚未提交');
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
      const saved = await saveClipContent(clipId, manual, manualTitle.trim() || undefined);
      setClips((prev) => prev.map((x) => (x.id === saved.id ? saved : x)));
      setManualFor(null);
      setManualTitle('');
      setManual('');
      onLibraryChange?.();
      setFeedback({ text: '正文已保存，现在可以打开阅读', tone: 'info' });
    } catch (error) {
      handleActionError(error, '正文保存失败，请重试');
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
      setCounts((prev) =>
        prev
          ? {
              active: clip.archivedAt === null ? Math.max(0, prev.active - 1) : prev.active,
              archived: clip.archivedAt !== null ? Math.max(0, prev.archived - 1) : prev.archived,
            }
          : prev,
      );
      setConfirmDeleteId(null);
      if (manualFor === clip.id) {
        setManualFor(null);
        setManualTitle('');
        setManual('');
      }
      if (clip.filePath) onDeletedFile?.(clip.filePath);
      onLibraryChange?.();
      setFeedback({
        text: clip.filePath ? '已删除收藏及对应 R2 文件' : '已删除收藏记录',
        tone: 'info',
      });
    } catch (error) {
      handleActionError(error, '删除失败，请重试');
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
        await load(showArchived, { silent: true });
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
      handleActionError(error, '启动后台翻译失败，请重试');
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
      await load(showArchived, { silent: true });
      setFeedback({ text: '已取消后台翻译，已译段落保留', tone: 'info' });
    } catch (error) {
      handleActionError(error, '取消后台翻译失败');
    } finally {
      setTranslatingId(null);
    }
  };

  const normalizedInput = url ? normalizeClipUrl(url) : null;
  const activeCount = counts ? counts.active : clips.filter((x) => x.archivedAt === null).length;
  const archivedCount = counts ? counts.archived : clips.filter((x) => x.archivedAt !== null).length;

  const visible = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return clips.filter((x) => {
      if (showArchived ? x.archivedAt === null : x.archivedAt !== null) return false;
      if (filterKind === 'failed' && x.status !== 'failed') return false;
      if (filterKind !== 'all' && filterKind !== 'failed' && detectClipSourceKind(x.sourceUrl) !== filterKind) {
        return false;
      }
      if (q) {
        const hay = `${x.title} ${x.sourceUrl} ${safeHostname(x.sourceUrl)}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [clips, filterKind, searchQuery, showArchived]);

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
          <div className="clip-head-actions">
            <button
              type="button"
              className="icon-btn"
              onClick={() => void load(showArchived)}
              disabled={refreshing}
              aria-label="刷新列表"
              title="刷新列表"
            >
              <RefreshCw size={15} className={refreshing ? 'clip-spin' : undefined} aria-hidden="true" />
            </button>
            <button type="button" className="icon-btn clip-close" onClick={onClose} aria-label="关闭">
              <X size={18} aria-hidden="true" />
            </button>
          </div>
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

            <div className="clip-toolbar">
              <div className="clip-search-wrap">
                <Search size={13} className="clip-search-icon" aria-hidden="true" />
                <input
                  type="search"
                  className="clip-search-input"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="搜索标题或域名…"
                  aria-label="搜索收藏记录"
                />
                {searchQuery ? (
                  <button
                    type="button"
                    className="clip-search-clear"
                    onClick={() => setSearchQuery('')}
                    aria-label="清空搜索"
                  >
                    <X size={12} aria-hidden="true" />
                  </button>
                ) : null}
              </div>
              <div className="clip-kind-chips" role="group" aria-label="来源筛选">
                {(
                  [
                    ['all', '全部'],
                    ['web', '网页'],
                    ['wechat', '公众号'],
                    ['x', 'X'],
                    ['failed', '失败'],
                  ] as Array<[ClipFilterKind, string]>
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={`clip-kind-chip${filterKind === key ? ' is-active' : ''}`}
                    aria-pressed={filterKind === key}
                    onClick={() => setFilterKind(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {loading ? (
              <div className="clip-skeleton-list" aria-busy="true" aria-label="正在加载收藏记录">
                <div className="clip-skeleton-card" />
                <div className="clip-skeleton-card" />
              </div>
            ) : visible.length === 0 ? (
              <div className="clip-empty">
                <span className="clip-empty-icon" aria-hidden="true">
                  <Scissors size={20} />
                </span>
                <p className="clip-empty-title">
                  {searchQuery || filterKind !== 'all'
                    ? '没有匹配的收藏记录'
                    : showArchived
                      ? '还没有已归档的文章'
                      : '还没有收藏记录'}
                </p>
                <p className="clip-empty-sub">
                  {searchQuery || filterKind !== 'all'
                    ? '可以切换来源筛选或清空搜索关键词。'
                    : showArchived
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
                  const canRefetch = Boolean(clip.filePath) && !clipBusy;
                  const canArchiveImages =
                    Boolean(clip.filePath) && !hasFailedOrPendingImg && linkedImgCount > 0 && !clipBusy;
                  const sourceKind = detectClipSourceKind(clip.sourceUrl);
                  const sourceTag = sourceKind === 'x' ? 'X' : sourceKind === 'wechat' ? '公众号' : null;
                  const isManualOpen = manualFor === clip.id;
                  const tr = clip.translation;
                  const trBadge = translationBadgeInfo(tr);
                  const progressBadge = progressBadgeInfo(clip.filePath, clip.progress);
                  const trActive = isActiveTranslationJobStatus(tr?.jobStatus);
                  const trBusy = translatingId === clip.id;
                  const canTranslate = aiEnabled && Boolean(clip.filePath) && !clipBusy;
                  const isConfirmDelete = confirmDeleteId === clip.id;
                  const isDeleting = deletingId === clip.id;
                  const unsavedImages = clip.images.filter((img) => img.status !== 'saved');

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
                                .then(() => load(showArchived, { silent: true }))
                                .catch((err: unknown) => handleActionError(err, '重试提交失败'))
                            }
                          >
                            <RefreshCw size={14} aria-hidden="true" />
                            {clip.filePath ? '补齐配图' : '重试自动抓取'}
                          </button>
                        ) : null}

                        {canRefetch ? (
                          <button
                            type="button"
                            className="btn-ghost clip-btn"
                            onClick={() =>
                              void refetchClip(clip.id)
                                .then((updated) => {
                                  setClips((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
                                  setFeedback({ text: '已提交重新抓取正文', tone: 'info' });
                                })
                                .catch((err: unknown) => handleActionError(err, '重新抓取提交失败'))
                            }
                          >
                            <RefreshCw size={14} aria-hidden="true" />
                            重新抓取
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
                                .catch((err: unknown) => handleActionError(err, '转存配图提交失败'))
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
                            if (isManualOpen) {
                              setManualFor(null);
                              setManualTitle('');
                              setManual('');
                            } else {
                              setManualFor(clip.id);
                              setManualTitle(clip.title !== safeHostname(clip.sourceUrl) ? clip.title : '');
                              setManual('');
                            }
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
                                .then(() => load(showArchived, { silent: true }))
                                .catch((err: unknown) => handleActionError(err, '归档失败'))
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
                          <input
                            type="text"
                            className="clip-manual-title"
                            aria-label="文章标题（选填）"
                            value={manualTitle}
                            onChange={(e) => setManualTitle(e.target.value)}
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
                                setManualTitle('');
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
                {hasMore ? (
                  <button
                    type="button"
                    className="btn-ghost clip-load-more"
                    disabled={loadingMore}
                    onClick={loadMore}
                  >
                    {loadingMore ? '正在加载更多…' : '加载更多收藏'}
                  </button>
                ) : null}
              </div>
            )}
          </section>
        </div>
      </aside>
    </div>
  );
}
