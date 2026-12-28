import {
  Check,
  ChevronRight,
  ClipboardPaste,
  Copy,
  LoaderCircle,
  RefreshCw,
  Scissors,
  Search,
  Settings,
  Sparkles,
  Square,
  Tag,
  X,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import {
  extractFirstUrlFromText,
  normalizeClipUrl,
  type ClipReadFilter,
  type ClipRecord,
  type ClipSourceKind,
  type ClipTagSummary,
} from '../../shared/clips';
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
  autoTagClip,
  createClip,
  deleteClip,
  deleteClipTag,
  fetchClipsPage,
  refetchClip,
  renameClipTag,
  retryClip,
  saveClipContent,
  updateClipTags,
} from '../clipApi';
import { cancelBackgroundTranslation, startBackgroundTranslation } from '../translationApi';
import type { ReaderClipContext } from '../url';
import { ClipCard, safeHostname } from './ClipCard';
import { ClipTagEditor } from './ClipTagEditor';
import { TagManagerDialog } from './TagManagerDialog';

type SourceFilter = 'all' | ClipSourceKind | 'failed';
type ReadFilter = 'all' | ClipReadFilter;

interface Feedback {
  text: string;
  tone: 'info' | 'error';
}

export interface ClipsLibraryViewProps {
  urls?: string[];
  aiEnabled?: boolean;
  initialTags?: string[];
  initialUntagged?: boolean;
  onFilterChange?: (next: { tags: string[]; untagged: boolean }) => void;
  onOpenFile: (path: string, clipContext?: ReaderClipContext) => void;
  onDeletedFile?: (filePath: string) => void;
  onLibraryChange?: () => void;
  onUnauthorized: () => void;
}

export function ClipsLibraryView({
  urls = [],
  aiEnabled = false,
  initialTags = [],
  initialUntagged = false,
  onFilterChange,
  onOpenFile,
  onDeletedFile,
  onLibraryChange,
  onUnauthorized,
}: ClipsLibraryViewProps) {
  const [clips, setClips] = useState<ClipRecord[]>([]);
  const [counts, setCounts] = useState<{ active: number; archived: number; untagged?: number; untaggedReady?: number } | null>(null);
  const [allTags, setAllTags] = useState<ClipTagSummary[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  // Composer state
  const [url, setUrl] = useState(urls[0] ?? '');
  const [composerTags, setComposerTags] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [copiedBookmarklet, setCopiedBookmarklet] = useState(false);

  // Filters
  const [showArchived, setShowArchived] = useState(false);
  const [selectedTags, setSelectedTags] = useState<string[]>(initialTags);
  const [untaggedOnly, setUntaggedOnly] = useState<boolean>(initialUntagged);
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [readFilter, setReadFilter] = useState<ReadFilter>('all');

  // Card action state
  const [manualFor, setManualFor] = useState<string | null>(null);
  const [manualTitle, setManualTitle] = useState('');
  const [manualBody, setManualBody] = useState('');
  const [savingManual, setSavingManual] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [translatingId, setTranslatingId] = useState<string | null>(null);
  const [taggingId, setTaggingId] = useState<string | null>(null);
  const [tagManagerOpen, setTagManagerOpen] = useState(false);

  // Batch AI auto-tag state
  const [batchTagging, setBatchTagging] = useState<{ done: number; total: number } | null>(null);
  const batchAbortRef = useRef(false);
  const fetchAbortRef = useRef<AbortController | null>(null);
  const loadMoreAbortRef = useRef<AbortController | null>(null);
  const readyPathsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    return () => {
      batchAbortRef.current = true;
      fetchAbortRef.current?.abort();
      loadMoreAbortRef.current?.abort();
    };
  }, []);

  const initialTagsKey = initialTags.join('\0');
  useEffect(() => {
    setSelectedTags((prev) => (prev.join('\0') === initialTagsKey ? prev : initialTags));
    setUntaggedOnly((prev) => (prev === initialUntagged ? prev : initialUntagged));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialTagsKey, initialUntagged]);

  useEffect(() => {
    if (urls[0]) setUrl(urls[0]);
  }, [urls]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(searchInput.trim()), 260);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    onFilterChange?.({ tags: selectedTags, untagged: untaggedOnly });
  }, [onFilterChange, selectedTags, untaggedOnly]);

  const handleActionError = useCallback(
    (error: unknown, fallback: string) => {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      if (error instanceof ApiRequestError && error.status === 401) {
        onUnauthorized();
        return;
      }
      setFeedback({ text: error instanceof Error && error.message ? error.message : fallback, tone: 'error' });
    },
    [onUnauthorized],
  );

  const buildQueryOptions = useCallback(
    (offset = 0) => ({
      archived: (showArchived ? 'archived' : 'active') as 'active' | 'archived',
      tags: untaggedOnly ? undefined : selectedTags.length > 0 ? selectedTags : undefined,
      untagged: untaggedOnly || undefined,
      q: debouncedQuery || undefined,
      source: sourceFilter !== 'all' && sourceFilter !== 'failed' ? sourceFilter : undefined,
      status: sourceFilter === 'failed' ? ('failed' as const) : undefined,
      read: readFilter !== 'all' ? readFilter : undefined,
      offset: offset > 0 ? offset : undefined,
    }),
    [debouncedQuery, readFilter, selectedTags, showArchived, sourceFilter, untaggedOnly],
  );

  const load = useCallback(
    (options: { silent?: boolean } = {}) => {
      fetchAbortRef.current?.abort();
      loadMoreAbortRef.current?.abort();
      setLoadingMore(false);
      const controller = new AbortController();
      fetchAbortRef.current = controller;
      if (!options.silent) setRefreshing(true);
      return fetchClipsPage({ ...buildQueryOptions(0), signal: controller.signal })
        .then((res) => {
          if (controller.signal.aborted) return;
          setClips(res.clips);
          if (res.counts) setCounts(res.counts);
          if (res.tags) setAllTags(res.tags);
          setHasMore(Boolean(res.hasMore));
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
        .catch((error: unknown) => handleActionError(error, '加载剪藏库失败'))
        .finally(() => {
          if (!controller.signal.aborted) {
            setLoading(false);
            setRefreshing(false);
          }
        });
    },
    [buildQueryOptions, handleActionError, onLibraryChange],
  );

  const loadMore = useCallback(() => {
    if (loadingMore || !hasMore) return;
    loadMoreAbortRef.current?.abort();
    const controller = new AbortController();
    loadMoreAbortRef.current = controller;
    setLoadingMore(true);
    fetchClipsPage({ ...buildQueryOptions(clips.length), signal: controller.signal })
      .then((res) => {
        if (controller.signal.aborted) return;
        setClips((prev) => {
          const seen = new Set(prev.map((x) => x.id));
          return [...prev, ...res.clips.filter((x) => !seen.has(x.id))];
        });
        if (res.counts) setCounts(res.counts);
        if (res.tags) setAllTags(res.tags);
        setHasMore(Boolean(res.hasMore));
      })
      .catch((error: unknown) => handleActionError(error, '加载更多失败'))
      .finally(() => {
        if (!controller.signal.aborted) setLoadingMore(false);
      });
  }, [buildQueryOptions, clips.length, handleActionError, hasMore, loadingMore]);

  useEffect(() => {
    setLoading(true);
    void load({ silent: true });
    return () => {
      fetchAbortRef.current?.abort();
    };
  }, [load]);

  const hasActiveWork = clips.some(
    (x) =>
      x.status === 'queued' ||
      x.status === 'processing' ||
      isActiveTranslationJobStatus(x.translation?.jobStatus),
  );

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
        void load({ silent: true }).finally(() => {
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
        void load({ silent: true }).finally(() => {
          if (!stopped) schedule();
        });
      }
    };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);
    if (hasActiveWork) schedule();
    return () => {
      stopped = true;
      clearTimer();
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [hasActiveWork, load]);

  const openClipWithContext = useCallback(
    (path: string) => {
      const ctx: ReaderClipContext = {
        tag: !untaggedOnly && selectedTags.length > 0 ? selectedTags[0] : null,
        untagged: untaggedOnly || undefined,
        archived: showArchived || undefined,
      };
      onOpenFile(path, ctx);
    },
    [onOpenFile, selectedTags, showArchived, untaggedOnly],
  );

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
      const { clip, created } = await createClip(clean, composerTags);
      setUrl('');
      setComposerTags([]);
      setShowArchived(false);
      await load({ silent: true });
      if (created) {
        setFeedback({ text: `已收藏 ${safeHostname(clip.sourceUrl)}，后台抓取与自动打标中`, tone: 'info' });
      } else if (clip.filePath) {
        setFeedback({ text: '这篇已经收藏过，已为你打开记录', tone: 'info' });
        openClipWithContext(clip.filePath);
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

  const handleUpdateTags = async (clip: ClipRecord, nextTags: string[]) => {
    setTaggingId(clip.id);
    setFeedback(null);
    try {
      const updated = await updateClipTags(clip.id, nextTags);
      setClips((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
      await load({ silent: true });
    } catch (error) {
      handleActionError(error, '更新标签失败');
    } finally {
      setTaggingId(null);
    }
  };

  const handleAutoTag = async (clip: ClipRecord) => {
    if (taggingId) return;
    setTaggingId(clip.id);
    setFeedback(null);
    try {
      const { clip: updated, addedTags } = await autoTagClip(clip.id);
      setClips((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
      await load({ silent: true });
      setFeedback({
        text: addedTags.length > 0 ? `AI 已添加标签：${addedTags.join('、')}` : 'AI 未生成新的可用标签',
        tone: 'info',
      });
    } catch (error) {
      handleActionError(error, 'AI 自动打标失败');
    } finally {
      setTaggingId(null);
    }
  };

  const handleBatchAutoTag = async () => {
    if (batchTagging) return;
    batchAbortRef.current = false;
    setFeedback(null);
    try {
      const res = await fetchClipsPage({
        archived: showArchived ? 'archived' : 'active',
        untagged: true,
        hasFile: true,
        limit: 50,
      });
      const targets = res.clips.filter((c) => Boolean(c.filePath));
      if (targets.length === 0) {
        setFeedback({ text: '当前没有可自动打标的未分类文章', tone: 'info' });
        return;
      }
      setBatchTagging({ done: 0, total: targets.length });
      let succeeded = 0;
      for (let i = 0; i < targets.length; i += 1) {
        if (batchAbortRef.current) break;
        const target = targets[i]!;
        try {
          await autoTagClip(target.id);
          succeeded += 1;
        } catch (err) {
          if (err instanceof ApiRequestError && err.status === 401) {
            onUnauthorized();
            break;
          }
        }
        setBatchTagging({ done: i + 1, total: targets.length });
      }
      await load({ silent: true });
      setFeedback({
        text: batchAbortRef.current
          ? `已停止批量打标，本次完成 ${succeeded} 篇`
          : `已完成 ${succeeded} / ${targets.length} 篇文章的 AI 自动打标`,
        tone: 'info',
      });
    } catch (error) {
      handleActionError(error, '批量 AI 打标失败');
    } finally {
      setBatchTagging(null);
      batchAbortRef.current = false;
    }
  };

  const handleSaveManual = async (clipId: string) => {
    if (!manualBody.trim() || savingManual) return;
    setSavingManual(true);
    try {
      const saved = await saveClipContent(clipId, manualBody, manualTitle.trim() || undefined);
      setClips((prev) => prev.map((x) => (x.id === saved.id ? saved : x)));
      setManualFor(null);
      setManualTitle('');
      setManualBody('');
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
      setConfirmDeleteId(null);
      if (manualFor === clip.id) {
        setManualFor(null);
        setManualTitle('');
        setManualBody('');
      }
      if (clip.filePath) onDeletedFile?.(clip.filePath);
      onLibraryChange?.();
      await load({ silent: true });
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
        await load({ silent: true });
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
      await load({ silent: true });
      setFeedback({ text: '已取消后台翻译，已译段落保留', tone: 'info' });
    } catch (error) {
      handleActionError(error, '取消后台翻译失败');
    } finally {
      setTranslatingId(null);
    }
  };

  const toggleSidebarTag = (tag: string) => {
    setUntaggedOnly(false);
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag],
    );
  };

  const selectSingleTag = (tag: string) => {
    setUntaggedOnly(false);
    setSelectedTags([tag]);
  };

  const clearTagSelection = () => {
    setUntaggedOnly(false);
    setSelectedTags([]);
  };

  const normalizedInput = url ? normalizeClipUrl(url) : null;
  const activeCount = counts?.active ?? 0;
  const archivedCount = counts?.archived ?? 0;
  const untaggedCount = counts?.untagged ?? 0;
  const untaggedReadyCount = counts?.untaggedReady ?? 0;
  const hasAnyFilter =
    untaggedOnly || selectedTags.length > 0 || Boolean(debouncedQuery) || sourceFilter !== 'all' || readFilter !== 'all';

  return (
    <div className="clips-lib-page">
      <div className="clips-lib-head">
        <div>
          <h1 className="shelf-title">剪藏库</h1>
          <p className="shelf-sub">
            {activeCount} 篇待读 · {allTags.length} 个标签
            {archivedCount > 0 ? ` · ${archivedCount} 篇已归档` : ''}
          </p>
        </div>
        <div className="clips-lib-head-actions">
          {aiEnabled && untaggedReadyCount > 0 ? (
            batchTagging ? (
              <button
                type="button"
                className="btn-ghost clip-btn clip-btn-danger"
                onClick={() => {
                  batchAbortRef.current = true;
                }}
              >
                <Square size={12} aria-hidden="true" />
                停止补标 ({batchTagging.done}/{batchTagging.total})
              </button>
            ) : (
              <button
                type="button"
                className="btn-ghost clip-btn"
                onClick={() => void handleBatchAutoTag()}
              >
                <Sparkles size={14} aria-hidden="true" />
                AI 补标未分类 ({untaggedReadyCount})
              </button>
            )
          ) : null}
          <button
            type="button"
            className="btn-ghost clip-btn"
            onClick={() => setTagManagerOpen(true)}
          >
            <Settings size={14} aria-hidden="true" />
            管理标签
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => void load()}
            disabled={refreshing}
            aria-label="刷新列表"
            title="刷新列表"
          >
            <RefreshCw size={15} className={refreshing ? 'clip-spin' : undefined} aria-hidden="true" />
          </button>
        </div>
      </div>

      <section className="clip-composer clips-lib-composer" aria-label="收藏新网页">
        <form className="clip-form" autoComplete="off" data-form-type="other" onSubmit={(event) => void submit(event)}>
          <div className="clip-field-head">
            <label className="clip-field-label" htmlFor="clips-lib-url-input">
              快速收藏网页
            </label>
            <button type="button" className="clip-paste-btn" onClick={() => void pasteFromClipboard()}>
              <ClipboardPaste size={13} aria-hidden="true" />
              粘贴剪贴板
            </button>
          </div>
          <div className="clips-lib-composer-row">
            <div className="clip-input-wrap clips-lib-input-grow">
              <input
                id="clips-lib-url-input"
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
                placeholder="粘贴公开博客、微信公众号或 X 链接，抓取完成后自动打标…"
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
            <button type="submit" className="btn-primary clip-submit-btn" disabled={busy}>
              {busy ? (
                <LoaderCircle size={15} className="clip-spin" aria-hidden="true" />
              ) : (
                <Scissors size={15} aria-hidden="true" />
              )}
              {busy ? '正在保存…' : '确认收藏'}
            </button>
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

          <div className="clips-lib-composer-meta">
            <ClipTagEditor
              tags={composerTags}
              allTags={allTags}
              onChangeTags={setComposerTags}
              addLabel="预填标签（留空由 AI 自动打标）"
              compact
            />
            <span className="clip-host-hint">
              {normalizedInput ? (
                <>
                  目标站点 <strong className="clip-host-name">{safeHostname(normalizedInput)}</strong>
                </>
              ) : null}
            </span>
          </div>
        </form>

        {feedback ? (
          <p className={`clip-feedback is-${feedback.tone}`} role="status">
            {feedback.text}
          </p>
        ) : null}

        <details className="clip-bookmarklet">
          <summary className="clip-bookmarklet-summary">
            <ChevronRight size={14} className="clip-bookmarklet-chevron" aria-hidden="true" />
            <span>Mac 跳转书签</span>
            <span className="clip-bookmarklet-hint">浏览任意网页一键收藏</span>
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
      </section>

      <div className="clips-lib-layout">
        <aside className="clips-tag-rail" aria-label="按标签筛选">
          <div className="clips-tag-rail-head">
            <span>主题标签</span>
            {selectedTags.length > 0 || untaggedOnly ? (
              <button type="button" className="link-btn" onClick={clearTagSelection}>
                清除
              </button>
            ) : null}
          </div>
          <div className="clips-tag-rail-list">
            <button
              type="button"
              className={`clips-tag-nav-item${!untaggedOnly && selectedTags.length === 0 ? ' is-active' : ''}`}
              aria-pressed={!untaggedOnly && selectedTags.length === 0}
              onClick={clearTagSelection}
            >
              <span className="clips-tag-nav-name">全部{showArchived ? '已归档' : '待读'}</span>
              <span className="clips-tag-nav-count">{showArchived ? archivedCount : activeCount}</span>
            </button>

            <button
              type="button"
              className={`clips-tag-nav-item${untaggedOnly ? ' is-active' : ''}`}
              aria-pressed={untaggedOnly}
              onClick={() => {
                setSelectedTags([]);
                setUntaggedOnly((v) => !v);
              }}
            >
              <span className="clips-tag-nav-name">未打标</span>
              <span className="clips-tag-nav-count">{untaggedCount}</span>
            </button>

            {allTags.map((item) => {
              const active = !untaggedOnly && selectedTags.includes(item.name);
              return (
                <button
                  key={item.name}
                  type="button"
                  className={`clips-tag-nav-item${active ? ' is-active' : ''}`}
                  aria-pressed={active}
                  onClick={() => toggleSidebarTag(item.name)}
                >
                  <span className="clips-tag-nav-name">
                    <Tag size={12} aria-hidden="true" />
                    {item.name}
                  </span>
                  <span className="clips-tag-nav-count">{item.count}</span>
                </button>
              );
            })}
          </div>
        </aside>

        <main className="clips-lib-main">
          <div className="clips-lib-filters">
            <div className="clips-lib-filters-top">
              <div className="seg clip-filter" role="group" aria-label="归档筛选">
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

              <div className="clip-search-wrap clips-lib-search">
                <Search size={13} className="clip-search-icon" aria-hidden="true" />
                <input
                  type="search"
                  className="clip-search-input"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="全库搜索标题、域名或标签…"
                  aria-label="搜索剪藏库"
                />
                {searchInput ? (
                  <button
                    type="button"
                    className="clip-search-clear"
                    onClick={() => setSearchInput('')}
                    aria-label="清空搜索"
                  >
                    <X size={12} aria-hidden="true" />
                  </button>
                ) : null}
              </div>
            </div>

            <div className="clips-lib-filter-chips">
              <div className="clip-kind-chips" role="group" aria-label="来源筛选">
                {(
                  [
                    ['all', '全部来源'],
                    ['web', '网页'],
                    ['wechat', '公众号'],
                    ['x', 'X'],
                    ['failed', '失败'],
                  ] as Array<[SourceFilter, string]>
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={`clip-kind-chip${sourceFilter === key ? ' is-active' : ''}`}
                    aria-pressed={sourceFilter === key}
                    onClick={() => setSourceFilter(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="clip-kind-chips" role="group" aria-label="阅读进度筛选">
                {(
                  [
                    ['all', '全部进度'],
                    ['unread', '未读'],
                    ['reading', '在读'],
                    ['done', '已读完'],
                  ] as Array<[ReadFilter, string]>
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={`clip-kind-chip${readFilter === key ? ' is-active' : ''}`}
                    aria-pressed={readFilter === key}
                    onClick={() => setReadFilter(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {selectedTags.length > 0 || untaggedOnly ? (
              <div className="clips-active-banner" role="status">
                <span>
                  当前筛选：
                  {untaggedOnly ? '未打标文章' : selectedTags.map((t) => `#${t}`).join(' + ')}
                </span>
                <button type="button" className="link-btn" onClick={clearTagSelection}>
                  查看全部
                </button>
              </div>
            ) : null}
          </div>

          {loading ? (
            <div className="clips-lib-grid" aria-busy="true" aria-label="正在加载剪藏库">
              <div className="clip-skeleton-card" />
              <div className="clip-skeleton-card" />
              <div className="clip-skeleton-card" />
              <div className="clip-skeleton-card" />
            </div>
          ) : clips.length === 0 ? (
            <div className="clip-empty">
              <span className="clip-empty-icon" aria-hidden="true">
                <Scissors size={20} />
              </span>
              <p className="clip-empty-title">
                {hasAnyFilter
                  ? '没有符合当前筛选条件的剪藏'
                  : showArchived
                    ? '还没有已归档的文章'
                    : '剪藏库还是空的'}
              </p>
              <p className="clip-empty-sub">
                {hasAnyFilter
                  ? '可以取消部分标签、切换阅读状态或清空搜索关键词。'
                  : showArchived
                    ? '读完的文章点「归档」后会收纳到这里。'
                    : '在上方粘贴链接、使用 Mac 书签或安卓分享菜单即可开始沉淀主题剪藏库。'}
              </p>
            </div>
          ) : (
            <>
              <div className="clips-lib-grid">
                {clips.map((clip) => (
                  <ClipCard
                    key={clip.id}
                    clip={clip}
                    allTags={allTags}
                    aiEnabled={aiEnabled}
                    isManualOpen={manualFor === clip.id}
                    manualTitle={manualTitle}
                    manualBody={manualBody}
                    savingManual={savingManual}
                    isConfirmDelete={confirmDeleteId === clip.id}
                    isDeleting={deletingId === clip.id}
                    isTranslating={translatingId === clip.id}
                    isTagging={taggingId === clip.id}
                    onOpenFile={openClipWithContext}
                    onClickTag={selectSingleTag}
                    onUpdateTags={(c, next) => void handleUpdateTags(c, next)}
                    onAutoTag={(c) => void handleAutoTag(c)}
                    onStartTranslation={(c) => void handleStartTranslation(c)}
                    onCancelTranslation={(c) => void handleCancelTranslation(c)}
                    onRetry={(c) =>
                      void retryClip(c.id)
                        .then(() => load({ silent: true }))
                        .catch((err: unknown) => handleActionError(err, '重试提交失败'))
                    }
                    onRefetch={(c) =>
                      void refetchClip(c.id)
                        .then((updated) => {
                          setClips((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
                          setFeedback({ text: '已提交重新抓取正文', tone: 'info' });
                        })
                        .catch((err: unknown) => handleActionError(err, '重新抓取提交失败'))
                    }
                    onArchiveImages={(c, linkedImgCount) =>
                      void archiveClipImages(c.id)
                        .then((updated) => {
                          setClips((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
                          setFeedback({ text: `已提交转存 ${linkedImgCount} 张配图到 R2`, tone: 'info' });
                        })
                        .catch((err: unknown) => handleActionError(err, '转存配图提交失败'))
                    }
                    onToggleManual={(c) => {
                      if (manualFor === c.id) {
                        setManualFor(null);
                        setManualTitle('');
                        setManualBody('');
                      } else {
                        setManualFor(c.id);
                        setManualTitle(c.title !== safeHostname(c.sourceUrl) ? c.title : '');
                        setManualBody('');
                      }
                    }}
                    onChangeManualTitle={setManualTitle}
                    onChangeManualBody={setManualBody}
                    onSaveManual={(id) => void handleSaveManual(id)}
                    onCancelManual={() => {
                      setManualFor(null);
                      setManualTitle('');
                      setManualBody('');
                    }}
                    onToggleArchive={(c) =>
                      void archiveClip(c.id, c.archivedAt === null)
                        .then(() => load({ silent: true }))
                        .catch((err: unknown) => handleActionError(err, '归档失败'))
                    }
                    onRequestDelete={setConfirmDeleteId}
                    onCancelDelete={() => setConfirmDeleteId(null)}
                    onConfirmDelete={(c) => void handleDelete(c)}
                  />
                ))}
              </div>
              {hasMore ? (
                <button
                  type="button"
                  className="btn-ghost clip-load-more"
                  disabled={loadingMore}
                  onClick={loadMore}
                >
                  {loadingMore ? '正在加载更多…' : '加载更多剪藏'}
                </button>
              ) : null}
            </>
          )}
        </main>
      </div>

      <TagManagerDialog
        open={tagManagerOpen}
        tags={allTags}
        onRename={async (from, to) => {
          const res = await renameClipTag(from, to);
          const canonicalTo = res.to;
          const affectsSelected = selectedTags.includes(from);
          if (affectsSelected) {
            setSelectedTags((prev) => Array.from(new Set(prev.map((t) => (t === from ? canonicalTo : t)))));
          } else {
            await load({ silent: true });
          }
          setFeedback({ text: `已将标签「${from}」更新为「${canonicalTo}」`, tone: 'info' });
        }}
        onDelete={async (tag) => {
          await deleteClipTag(tag);
          const affectsSelected = selectedTags.includes(tag);
          if (affectsSelected) {
            setSelectedTags((prev) => prev.filter((t) => t !== tag));
          } else {
            await load({ silent: true });
          }
          setFeedback({ text: `已删除标签「${tag}」`, tone: 'info' });
        }}
        onClose={() => setTagManagerOpen(false)}
      />
    </div>
  );
}
