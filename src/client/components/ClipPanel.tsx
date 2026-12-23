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
  LoaderCircle,
  RefreshCw,
  Scissors,
  X,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { detectClipSourceKind, extractFirstUrlFromText, normalizeClipUrl } from '../../shared/clips';
import type { ClipRecord } from '../../shared/clips';
import { ApiRequestError } from '../api';
import { archiveClip, archiveClipImages, createClip, fetchClips, retryClip, saveClipContent } from '../clipApi';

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

interface Feedback {
  text: string;
  tone: 'info' | 'error';
}

export function ClipPanel({
  urls,
  onOpenFile,
  onClose,
  onUnauthorized,
}: {
  urls: string[];
  onOpenFile: (path: string) => void;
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

  const load = useCallback(() => {
    fetchClips()
      .then(setClips)
      .catch((error: unknown) => {
        if (error instanceof ApiRequestError && error.status === 401) onUnauthorized();
        else setFeedback({ text: error instanceof Error ? error.message : '加载失败', tone: 'error' });
      });
  }, [onUnauthorized]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    if (!clips.some((x) => x.status === 'queued' || x.status === 'processing')) return;
    const timer = window.setInterval(load, 4000);
    return () => window.clearInterval(timer);
  }, [clips, load]);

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
                  onClick={() => setShowArchived(false)}
                >
                  待读{activeCount > 0 ? ` ${activeCount}` : ''}
                </button>
                <button
                  type="button"
                  aria-pressed={showArchived}
                  onClick={() => setShowArchived(true)}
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
                  const canRetry =
                    clip.status === 'failed' ||
                    Boolean(clip.error) ||
                    (Boolean(clip.filePath) && hasFailedOrPendingImg && clip.status !== 'queued' && clip.status !== 'processing');
                  const canArchiveImages =
                    Boolean(clip.filePath) &&
                    !hasFailedOrPendingImg &&
                    linkedImgCount > 0 &&
                    clip.status !== 'queued' &&
                    clip.status !== 'processing';
                  const sourceKind = detectClipSourceKind(clip.sourceUrl);
                  const sourceTag = sourceKind === 'x' ? 'X' : sourceKind === 'wechat' ? '公众号' : null;
                  const isManualOpen = manualFor === clip.id;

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
                        <span className={`clip-status is-${clip.status}`}>
                          {clip.status === 'processing' ? (
                            <LoaderCircle size={11} className="clip-spin" aria-hidden="true" />
                          ) : (
                            <span className="clip-status-dot" aria-hidden="true" />
                          )}
                          {LABELS[clip.status]}
                        </span>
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

                        {canRetry ? (
                          <button
                            type="button"
                            className="btn-ghost clip-btn"
                            onClick={() =>
                              void retryClip(clip.id)
                                .then(load)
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

                        <button
                          type="button"
                          className="btn-ghost clip-btn clip-btn-archive"
                          onClick={() =>
                            void archiveClip(clip.id, clip.archivedAt === null)
                              .then(load)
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
