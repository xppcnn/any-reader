import { BookOpen, ChevronRight, FileText, Library, Upload } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import type { ProgressEntry, TreeResponse } from '../../shared/types';
import { ApiRequestError, fetchAllProgress, fetchTree } from '../api';
import {
  buildShelfBooks,
  folderSummary,
  formatFolderCountLabel,
  resolveFirstDoc,
  type FolderSummary,
  type ShelfBook,
} from '../bookshelf';
import { formatFileSize } from '../format';
import {
  folderMetaLabel,
  folderProgress,
  selectResumeDoc,
  singleMetaLabel,
} from '../progress';

const UploadDialog = lazy(() => import('./UploadDialog').then((m) => ({ default: m.UploadDialog })));

export interface BookshelfProps {
  onOpenFile: (path: string) => void;
  onUnauthorized: () => void;
}

type ShelfState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; tree: TreeResponse };

type FolderCount = FolderSummary | 'loading' | 'error';

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function countLabel(count: FolderCount | undefined): string {
  if (count === undefined || count === 'loading') return '… 篇文档';
  if (count === 'error') return '— 篇文档';
  return formatFolderCountLabel(count);
}

export function Bookshelf({ onOpenFile, onUnauthorized }: BookshelfProps) {
  const [state, setState] = useState<ShelfState>({ status: 'loading' });
  const [reloadToken, setReloadToken] = useState(0);
  const [counts, setCounts] = useState<Record<string, FolderCount>>({});
  const [entries, setEntries] = useState<ProgressEntry[]>([]);
  const [opening, setOpening] = useState<string | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);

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
  }, [reloadToken, onUnauthorized]);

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
  }, [reloadToken, onUnauthorized]);

  useEffect(() => {
    if (state.status !== 'ready') return;
    let cancelled = false;
    const list = state.tree.folders;
    if (list.length === 0) {
      setCounts({});
      return;
    }
    setCounts(Object.fromEntries(list.map((folder) => [folder.path, 'loading' as const])));
    for (const folder of list) {
      fetchTree(folder.path)
        .then((tree) => {
          if (cancelled) return;
          setCounts((prev) => ({ ...prev, [folder.path]: folderSummary(tree) }));
        })
        .catch((error: unknown) => {
          if (cancelled) return;
          if (error instanceof ApiRequestError && error.status === 401) {
            onUnauthorized();
            return;
          }
          setCounts((prev) => ({ ...prev, [folder.path]: 'error' }));
        });
    }
    return () => {
      cancelled = true;
    };
  }, [state, onUnauthorized]);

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

  const books = state.status === 'ready' ? buildShelfBooks(state.tree) : [];
  const now = Date.now();

  return (
    <div className="shelf-wrap">
      {state.status === 'loading' ? <div className="doc-state">正在读取书架…</div> : null}

      {state.status === 'error' ? (
        <div className="shelf-head">
          <div>
            <h1 className="shelf-title">书架</h1>
            <p className="shelf-sub">读取失败</p>
          </div>
        </div>
      ) : null}
      {state.status === 'error' ? (
        <div className="doc-state error-state">
          <p>{state.message}</p>
          <button type="button" className="btn-ghost" onClick={() => setReloadToken((value) => value + 1)}>
            重试
          </button>
        </div>
      ) : null}

      {state.status === 'ready' && books.length === 0 ? (
        <>
          <div className="shelf-head">
            <div>
              <h1 className="shelf-title">书架</h1>
              <p className="shelf-sub">还没有上传任何内容</p>
            </div>
            <button className="btn-ghost shelf-upload-btn" type="button" onClick={() => setUploadOpen(true)}>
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
              把 Markdown 文件夹或单个 .md 上传到 R2 后，顶层文件夹与根目录的 .md 都会成为书架上的「一本书」（单个文件即单篇书）。
            </p>
            <div className="cmd-chip">npm run upload:r2 -- ~/notes --prefix '书名'</div>
          </div>
        </>
      ) : null}

      {state.status === 'ready' && books.length > 0 ? (
        <>
          <div className="shelf-head">
            <div>
              <h1 className="shelf-title">书架</h1>
              <p className="shelf-sub">
                {books.length} 本书
                <span className="shelf-sub-extra"> · 来自 R2 私有桶 any-reader-files</span>
              </p>
            </div>
            <button className="btn-ghost shelf-upload-btn" type="button" onClick={() => setUploadOpen(true)}>
              <Upload size={15} aria-hidden="true" />
              上传
            </button>
          </div>

          {openError ? (
            <p className="shelf-error" role="alert">
              {openError}
            </p>
          ) : null}

          <section className="shelf-section">
            <h2 className="shelf-section-title">书籍</h2>
            <div className="book-grid">
              {books.map((book) => {
                const busy = opening === book.path;
                return (
                  <button
                    key={book.path}
                    type="button"
                    className="book-card"
                    onClick={() => void openBook(book)}
                    disabled={busy}
                    aria-busy={busy || undefined}
                  >
                    <span className="book-top">
                      <span className="book-ico">
                        {book.kind === 'folder' ? (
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
                      <span className="book-name">{book.title}</span>
                      <span className="book-meta">
                        <FileText size={13} aria-hidden="true" />
                        {book.kind === 'folder'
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
                );
              })}
            </div>
          </section>
        </>
      ) : null}

      {uploadOpen ? (
        <Suspense fallback={null}>
          <UploadDialog
            open={uploadOpen}
            onClose={() => setUploadOpen(false)}
            onUploaded={() => setReloadToken((value) => value + 1)}
            onUnauthorized={onUnauthorized}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
