import { BookOpen, ChevronRight, Clock, FileText, Library, Scissors, Search, Trash2, Upload } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import type { ProgressEntry, TreeResponse } from '../../shared/types';
import { ApiRequestError, deleteFile as deleteFileApi, deleteFolder as deleteFolderApi, fetchAllProgress, fetchTree } from '../api';
import { fetchClipsPage } from '../clipApi';
import {
  bookCrumb,
  buildShelfBooks,
  folderSummary,
  formatFolderCountLabel,
  resolveFirstDoc,
  selectRecentDocs,
  stripExtension,
  type FolderSummary,
  type ShelfBook,
} from '../bookshelf';
import { formatFileSize } from '../format';
import {
  folderMetaLabel,
  folderProgress,
  formatRelativeTime,
  progressText,
  selectResumeDoc,
  singleMetaLabel,
} from '../progress';

const UploadDialog = lazy(() => import('./UploadDialog').then((m) => ({ default: m.UploadDialog })));

export interface BookshelfProps {
  onOpenFile: (path: string) => void;
  onOpenClipsLibrary?: () => void;
  onUnauthorized: () => void;
  refreshToken?: number;
}

type ShelfState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; tree: TreeResponse };

type FolderCount = FolderSummary | 'loading' | 'error';

const FOLDER_COUNT_CONCURRENCY = 4;

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function countLabel(count: FolderCount | undefined): string {
  if (count === undefined || count === 'loading') return '… 篇文档';
  if (count === 'error') return '— 篇文档';
  return formatFolderCountLabel(count);
}

export function Bookshelf({ onOpenFile, onOpenClipsLibrary, onUnauthorized, refreshToken = 0 }: BookshelfProps) {
  const [state, setState] = useState<ShelfState>({ status: 'loading' });
  const [reloadToken, setReloadToken] = useState(0);
  const [counts, setCounts] = useState<Record<string, FolderCount>>({});
  const [clipStats, setClipStats] = useState<{ active: number; archived: number; tagCount: number } | null>(null);
  const [entries, setEntries] = useState<ProgressEntry[]>([]);
  const hasClipsLibrary = Boolean(onOpenClipsLibrary);
  const [opening, setOpening] = useState<string | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [sortBy, setSortBy] = useState<'name' | 'recent'>('name');
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null);
  const [deletingPath, setDeletingPath] = useState<string | null>(null);

  useEffect(() => {
    if (!confirmDeletePath) return;
    const timer = window.setTimeout(() => setConfirmDeletePath(null), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmDeletePath]);

  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading' });
    setOpenError(null);
    setOpening(null);
    fetchTree('')
      .then((tree) => {
        if (!cancelled) setState({ status: 'ready', tree });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        if (error instanceof ApiRequestError && error.status === 401) {
          onUnauthorized();
          return;
        }
        setState({ status: 'error', message: errorMessage(error, '书架加载失败') });
      });
    return () => {
      cancelled = true;
    };
  }, [reloadToken, refreshToken, onUnauthorized]);

  useEffect(() => {
    let cancelled = false;
    fetchAllProgress()
      .then((response) => {
        if (!cancelled) setEntries(response.entries);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        if (error instanceof ApiRequestError && error.status === 401) {
          onUnauthorized();
          return;
        }
        setEntries([]);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadToken, refreshToken, onUnauthorized]);

  useEffect(() => {
    if (!hasClipsLibrary) return;
    let cancelled = false;
    fetchClipsPage({ limit: 1 })
      .then((res) => {
        if (cancelled) return;
        setClipStats({
          active: res.counts?.active ?? res.clips.length,
          archived: res.counts?.archived ?? 0,
          tagCount: res.tags?.length ?? 0,
        });
      })
      .catch(() => {
        if (!cancelled) setClipStats(null);
      });
    return () => {
      cancelled = true;
    };
  }, [hasClipsLibrary, reloadToken, refreshToken]);

  useEffect(() => {
    if (state.status !== 'ready') return;
    let cancelled = false;
    const list = hasClipsLibrary ? state.tree.folders.filter((f) => f.path !== '剪藏/') : state.tree.folders;
    if (list.length === 0) {
      setCounts({});
      return;
    }
    setCounts(Object.fromEntries(list.map((folder) => [folder.path, 'loading' as const])));

    let cursor = 0;
    const worker = async () => {
      while (!cancelled && cursor < list.length) {
        const folder = list[cursor];
        cursor += 1;
        if (!folder) continue;
        try {
          const tree = await fetchTree(folder.path);
          if (cancelled) return;
          setCounts((prev) => ({ ...prev, [folder.path]: folderSummary(tree) }));
        } catch (error: unknown) {
          if (cancelled) return;
          if (error instanceof ApiRequestError && error.status === 401) {
            onUnauthorized();
            return;
          }
          setCounts((prev) => ({ ...prev, [folder.path]: 'error' }));
        }
      }
    };
    const pool = Math.min(FOLDER_COUNT_CONCURRENCY, list.length);
    for (let i = 0; i < pool; i += 1) void worker();

    return () => {
      cancelled = true;
    };
  }, [hasClipsLibrary, state, onUnauthorized]);

  const openBook = useCallback(
    async (book: ShelfBook) => {
      if (book.kind === 'file') {
        onOpenFile(book.path);
        return;
      }
      setOpenError(null);
      const resumePath = selectResumeDoc(entries, book.path);
      if (resumePath) {
        onOpenFile(resumePath);
        return;
      }
      setOpening(book.path);
      try {
        const docPath = await resolveFirstDoc(book.path, fetchTree);
        if (!docPath) {
          setOpenError(`《${book.title}》里还没有可阅读的文档`);
          return;
        }
        onOpenFile(docPath);
      } catch (error: unknown) {
        if (error instanceof ApiRequestError && error.status === 401) {
          onUnauthorized();
          return;
        }
        setOpenError(errorMessage(error, `《${book.title}》打开失败`));
      } finally {
        setOpening(null);
      }
    },
    [entries, onOpenFile, onUnauthorized],
  );

  const handleDeleteBook = useCallback(
    async (book: ShelfBook) => {
      if (deletingPath) return;
      setDeletingPath(book.path);
      setOpenError(null);
      try {
        if (book.kind === 'folder') {
          await deleteFolderApi(book.path);
        } else {
          await deleteFileApi(book.path);
        }
        setConfirmDeletePath(null);
        setReloadToken((v) => v + 1);
      } catch (error: unknown) {
        if (error instanceof ApiRequestError && error.status === 401) {
          onUnauthorized();
          return;
        }
        setOpenError(errorMessage(error, `删除《${book.title}》失败`));
      } finally {
        setDeletingPath(null);
      }
    },
    [deletingPath, onUnauthorized],
  );

  const allBooks = useMemo(() => {
    if (state.status !== 'ready') return [];
    const base = buildShelfBooks(state.tree);
    if (!hasClipsLibrary) return base;
    const existingClips = base.find((b) => b.kind === 'folder' && b.path === '剪藏/');
    const hasD1Clips = Boolean(clipStats && clipStats.active + clipStats.archived > 0);
    if (!existingClips && !hasD1Clips) return base;
    const clipsCard: ShelfBook = {
      kind: 'folder',
      name: '剪藏',
      title: '剪藏库',
      path: '剪藏/',
    };
    return [clipsCard, ...base.filter((b) => !(b.kind === 'folder' && b.path === '剪藏/'))];
  }, [clipStats, hasClipsLibrary, state]);
  const existingFolders = useMemo(
    () => (state.status === 'ready' ? state.tree.folders.map((f) => f.name) : []),
    [state],
  );
  const recentDocs = useMemo(() => selectRecentDocs(entries, 4), [entries]);
  const now = Date.now();

  const visibleBooks = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const filtered = needle
      ? allBooks.filter(
          (book) =>
            book.title.toLowerCase().includes(needle) ||
            book.name.toLowerCase().includes(needle) ||
            (book.path === '剪藏/' && '剪藏库'.includes(needle)),
        )
      : allBooks;
    if (sortBy === 'name') return filtered;
    const lastReadOf = (book: ShelfBook): number => {
      if (book.kind === 'folder') {
        return folderProgress(entries, book.path, 0, now)?.last.updatedAt ?? 0;
      }
      return entries.find((e) => e.path === book.path)?.updatedAt ?? 0;
    };
    return [...filtered].sort((a, b) => lastReadOf(b) - lastReadOf(a));
  }, [allBooks, entries, now, query, sortBy]);

  return (
    <div className="shelf-wrap">
      {state.status === 'loading' ? <div className="doc-state">正在读取书架…</div> : null}

      {state.status === 'error' ? (
        <>
          <div className="shelf-head">
            <div>
              <h1 className="shelf-title">书架</h1>
              <p className="shelf-sub">读取失败</p>
            </div>
          </div>
          <div className="doc-state error-state">
            <p>{state.message}</p>
            <button type="button" className="btn-ghost" onClick={() => setReloadToken((value) => value + 1)}>
              重试
            </button>
          </div>
        </>
      ) : null}

      {state.status === 'ready' && allBooks.length === 0 ? (
        <>
          <div className="shelf-head">
            <div>
              <h1 className="shelf-title">书架</h1>
              <p className="shelf-sub">还没有上传任何内容</p>
            </div>
            <button className="btn-primary shelf-upload-btn" type="button" onClick={() => setUploadOpen(true)}>
              <Upload size={15} aria-hidden="true" />
              上传
            </button>
          </div>
          <div className="shelf-empty">
            <span className="empty-icon">
              <Library size={28} aria-hidden="true" />
            </span>
            <h2>书架还是空的</h2>
            <p>
              点击下方按钮上传 Markdown 文件夹、PDF 或单个文档，顶层文件夹与根目录文档都会自动成为书架上的「一本书」。
            </p>
            <button className="btn-primary" type="button" onClick={() => setUploadOpen(true)}>
              <Upload size={15} aria-hidden="true" />
              上传文件或文件夹
            </button>
          </div>
        </>
      ) : null}

      {state.status === 'ready' && allBooks.length > 0 ? (
        <>
          <div className="shelf-head">
            <div>
              <h1 className="shelf-title">书架</h1>
              <p className="shelf-sub">
                {allBooks.length} 本书
                <span className="shelf-sub-extra"> · R2 私有书库</span>
              </p>
            </div>
            <div className="shelf-head-tools">
              <div className="shelf-search-wrap">
                <Search size={14} aria-hidden="true" />
                <input
                  type="search"
                  className="shelf-search"
                  aria-label="搜索书名"
                  placeholder="搜索书名…"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </div>
              <div className="seg" role="group" aria-label="排序方式">
                <button type="button" aria-pressed={sortBy === 'name'} onClick={() => setSortBy('name')}>
                  名称
                </button>
                <button type="button" aria-pressed={sortBy === 'recent'} onClick={() => setSortBy('recent')}>
                  最近
                </button>
              </div>
              <button className="btn-ghost shelf-upload-btn" type="button" onClick={() => setUploadOpen(true)}>
                <Upload size={15} aria-hidden="true" />
                上传
              </button>
            </div>
          </div>

          {openError ? (
            <p className="shelf-error" role="alert">
              {openError}
            </p>
          ) : null}

          {!query.trim() && recentDocs.length > 0 ? (
            <section className="shelf-section shelf-recent-section">
              <h2 className="shelf-section-title">继续阅读</h2>
              <div className="recent-grid">
                {recentDocs.map((entry) => {
                  const crumb = bookCrumb(entry.path);
                  return (
                    <button
                      key={entry.path}
                      type="button"
                      className="recent-card"
                      onClick={() => onOpenFile(entry.path)}
                    >
                      <span className="recent-card-top">
                        <span className="recent-card-title">{stripExtension(crumb.fileName)}</span>
                        <span className="recent-card-progress">{progressText(entry)}</span>
                      </span>
                      <span className="recent-card-meta">
                        <span>{crumb.bookName ?? '单篇文档'}</span>
                        <span className="recent-card-time">
                          <Clock size={11} aria-hidden="true" />
                          {formatRelativeTime(entry.updatedAt, now)}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          ) : null}

          <section className="shelf-section">
            <h2 className="shelf-section-title">
              书籍{query.trim() ? `（匹配 ${visibleBooks.length} 本）` : ''}
            </h2>
            {visibleBooks.length === 0 ? (
              <div className="doc-state">没有匹配的书籍。</div>
            ) : (
              <div className="book-grid">
                {visibleBooks.map((book) => {
                  const isClipsBook = book.kind === 'folder' && book.path === '剪藏/' && Boolean(onOpenClipsLibrary);
                  const busy = opening === book.path || deletingPath === book.path;
                  const confirming = confirmDeletePath === book.path;
                  return (
                    <div key={book.path} className={`book-card-wrap${isClipsBook ? ' is-clips-entry' : ''}`}>
                      <button
                        type="button"
                        className="book-card"
                        onClick={() => (isClipsBook ? onOpenClipsLibrary?.() : void openBook(book))}
                        disabled={busy}
                        aria-busy={busy || undefined}
                      >
                        <span className="book-top">
                          <span className="book-ico">
                            {isClipsBook ? (
                              <Scissors size={22} aria-hidden="true" />
                            ) : book.kind === 'folder' ? (
                              <BookOpen size={22} aria-hidden="true" />
                            ) : (
                              <FileText size={22} aria-hidden="true" />
                            )}
                          </span>
                          <span className="book-arrow">
                            <ChevronRight size={18} aria-hidden="true" />
                          </span>
                        </span>
                        <span className="book-info">
                          <span className="book-name">{isClipsBook ? '剪藏库' : book.title}</span>
                          <span className="book-meta">
                            {isClipsBook ? <Scissors size={13} aria-hidden="true" /> : <FileText size={13} aria-hidden="true" />}
                            {isClipsBook
                              ? clipStats
                                ? `${clipStats.active} 篇待读 · ${clipStats.tagCount} 个标签`
                                : countLabel(counts[book.path])
                              : book.kind === 'folder'
                                ? (() => {
                                    const summary = counts[book.path];
                                    const files = summary && typeof summary === 'object' ? summary.files : 0;
                                    const hasSubfolders = Boolean(summary && typeof summary === 'object' && summary.folders > 0);
                                    return (
                                      folderMetaLabel(
                                        folderProgress(entries, book.path, 0, now),
                                        files,
                                        now,
                                        hasSubfolders,
                                      ) ?? countLabel(summary)
                                    );
                                  })()
                                : singleMetaLabel(
                                    entries.find((entry) => entry.path === book.path),
                                    typeof book.size === 'number' ? formatFileSize(book.size) : '—',
                                  )}
                          </span>
                        </span>
                      </button>
                      {isClipsBook ? null : confirming ? (
                        <button
                          type="button"
                          className="book-delete-confirm"
                          aria-label={`确认删除 ${book.title}`}
                          disabled={busy}
                          onClick={(event) => {
                            event.stopPropagation();
                            void handleDeleteBook(book);
                          }}
                        >
                          {deletingPath === book.path ? '删除中…' : '确认删除'}
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="icon-btn book-delete-btn"
                          aria-label={`删除 ${book.title}`}
                          title={`删除 ${book.title}`}
                          disabled={busy}
                          onClick={(event) => {
                            event.stopPropagation();
                            setConfirmDeletePath(book.path);
                          }}
                        >
                          <Trash2 size={14} aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </>
      ) : null}

      {uploadOpen ? (
        <Suspense fallback={null}>
          <UploadDialog
            open={uploadOpen}
            existingFolders={existingFolders}
            onClose={() => setUploadOpen(false)}
            onUploaded={() => setReloadToken((value) => value + 1)}
            onOpenFile={(path) => {
              setUploadOpen(false);
              onOpenFile(path);
            }}
            onUnauthorized={onUnauthorized}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
