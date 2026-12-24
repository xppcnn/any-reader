import { ArrowDownAZ, ArrowUpZA, ChevronDown, ChevronRight, FileText, Folder, FolderOpen, Search, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { TreeFolder } from '../../shared/types';
import { ApiRequestError, fetchTree } from '../api';

interface TreeEntry {
  status: 'loading' | 'ready' | 'error';
  folders: TreeFolder[];
  files: Array<{ name: string; path: string; size: number }>;
  truncated: boolean;
  nextCursor?: string;
  loadingMore?: boolean;
  error?: string;
}

export interface SidebarTreeProps {
  activePath: string | null;
  onSelectFile: (path: string) => void;
  onDeleteFile?: (path: string) => Promise<void> | void;
  onUnauthorized?: () => void;
  refreshToken?: number;
}

/** Sidebar tree only shows the book that owns the active document (folder = book, root .md = single-file book). */
export function bookScopeFor(activePath: string | null): { prefix: string; bookName: string | null; singleFile: boolean } {
  if (!activePath) return { prefix: '', bookName: null, singleFile: false };
  const slash = activePath.indexOf('/');
  if (slash < 0) return { prefix: '', bookName: null, singleFile: true };
  const bookName = activePath.slice(0, slash);
  return { prefix: `${bookName}/`, bookName, singleFile: false };
}

export function SidebarTree({ activePath, onSelectFile, onDeleteFile, onUnauthorized, refreshToken = 0 }: SidebarTreeProps) {
  const [entries, setEntries] = useState<Record<string, TreeEntry>>({});
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [filterQuery, setFilterQuery] = useState('');
  const scope = bookScopeFor(activePath);
  const scopePrefix = scope.prefix;
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>(() => (scope.bookName === '剪藏' ? 'desc' : 'asc'));
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null);
  const [deletingPath, setDeletingPath] = useState<string | null>(null);
  const inflight = useRef<Set<string>>(new Set());
  const entriesRef = useRef(entries);
  entriesRef.current = entries;

  useEffect(() => {
    setSortOrder(scope.bookName === '剪藏' ? 'desc' : 'asc');
    setFilterQuery('');
    setConfirmDeletePath(null);
  }, [scope.bookName]);

  useEffect(() => {
    if (!confirmDeletePath) return;
    const timer = window.setTimeout(() => setConfirmDeletePath(null), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmDeletePath]);

  const load = useCallback(
    (prefix: string) => {
      if (inflight.current.has(prefix)) return;
      inflight.current.add(prefix);
      const previous = entriesRef.current[prefix];
      setEntries((prev) => ({
        ...prev,
        [prefix]: {
          status: 'loading',
          folders: previous?.folders ?? [],
          files: previous?.files ?? [],
          truncated: previous?.truncated ?? false,
          nextCursor: previous?.nextCursor,
        },
      }));
      fetchTree(prefix)
        .then((tree) => {
          inflight.current.delete(prefix);
          setEntries((prev) => ({
            ...prev,
            [prefix]: {
              status: 'ready',
              folders: tree.folders,
              files: tree.files,
              truncated: tree.truncated,
              nextCursor: tree.nextCursor,
            },
          }));
        })
        .catch((error: unknown) => {
          inflight.current.delete(prefix);
          if (error instanceof ApiRequestError && error.status === 401) {
            onUnauthorized?.();
            return;
          }
          setEntries((prev) => ({
            ...prev,
            [prefix]: {
              status: 'error',
              folders: [],
              files: [],
              truncated: false,
              error: error instanceof Error ? error.message : '目录加载失败',
            },
          }));
        });
    },
    [onUnauthorized],
  );

  const loadMore = useCallback(
    (prefix: string) => {
      const current = entriesRef.current[prefix];
      if (!current || !current.nextCursor || current.loadingMore) return;
      setEntries((prev) => ({
        ...prev,
        [prefix]: { ...current, loadingMore: true },
      }));
      fetchTree(prefix, current.nextCursor)
        .then((tree) => {
          setEntries((prev) => {
            const base = prev[prefix] ?? current;
            const folderMap = new Map(base.folders.map((f) => [f.path, f]));
            for (const f of tree.folders) folderMap.set(f.path, f);
            const fileMap = new Map(base.files.map((f) => [f.path, f]));
            for (const f of tree.files) fileMap.set(f.path, f);
            return {
              ...prev,
              [prefix]: {
                status: 'ready',
                folders: Array.from(folderMap.values()),
                files: Array.from(fileMap.values()),
                truncated: tree.truncated,
                nextCursor: tree.nextCursor,
                loadingMore: false,
              },
            };
          });
        })
        .catch((error: unknown) => {
          if (error instanceof ApiRequestError && error.status === 401) {
            onUnauthorized?.();
            return;
          }
          setEntries((prev) => {
            const base = prev[prefix];
            return base ? { ...prev, [prefix]: { ...base, loadingMore: false } } : prev;
          });
        });
    },
    [onUnauthorized],
  );

  useEffect(() => {
    load(scopePrefix);
  }, [load, scopePrefix, refreshToken]);

  useEffect(() => {
    if (!activePath) return;
    const parts = activePath.split('/');
    parts.pop();
    const toOpen: string[] = [];
    const scopeDepth = scopePrefix.split('/').filter(Boolean).length;
    for (let index = scopeDepth; index < parts.length; index += 1) {
      toOpen.push(`${parts.slice(0, index + 1).join('/')}/`);
    }
    if (toOpen.length === 0) return;
    setExpanded((prev) => {
      const next = new Set(prev);
      let changed = false;
      for (const item of toOpen) {
        if (!next.has(item)) {
          next.add(item);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
    for (const item of toOpen) {
      if (!entriesRef.current[item] && !inflight.current.has(item)) load(item);
    }
  }, [activePath, load, scopePrefix]);

  const toggleFolder = (path: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
    if (!entriesRef.current[path] && !inflight.current.has(path)) load(path);
  };

  const handleConfirmDelete = async (path: string) => {
    if (!onDeleteFile || deletingPath) return;
    setDeletingPath(path);
    try {
      await onDeleteFile(path);
      setConfirmDeletePath(null);
      load(scopePrefix);
    } finally {
      setDeletingPath(null);
    }
  };

  const needle = useMemo(() => filterQuery.trim().toLowerCase(), [filterQuery]);

  const renderBranch = (prefix: string, depth: number): ReactNode => {
    const entry = entries[prefix];
    if (!entry) return null;
    const depthClass = `depth-${Math.min(depth, 2)}`;
    const isRootInitialLoading =
      entry.status === 'loading' && entry.folders.length === 0 && entry.files.length === 0;
    const rawFolders = scope.singleFile ? [] : entry.folders;
    const rawFiles = scope.singleFile ? entry.files.filter((file) => file.path === activePath) : entry.files;
    const folders = sortOrder === 'desc' ? [...rawFolders].reverse() : rawFolders;
    const orderedFiles = sortOrder === 'desc' ? [...rawFiles].reverse() : rawFiles;
    const files = needle ? orderedFiles.filter((file) => file.name.toLowerCase().includes(needle)) : orderedFiles;

    return (
      <>
        {folders.map((folder) => {
          const isOpen = expanded.has(folder.path);
          return (
            <div key={folder.path} className="tree-group">
              <button
                type="button"
                className={`tree-item ${depthClass}`}
                onClick={() => toggleFolder(folder.path)}
                aria-expanded={isOpen}
              >
                <span className="twist">
                  {isOpen ? (
                    <ChevronDown size={13} aria-hidden="true" />
                  ) : (
                    <ChevronRight size={13} aria-hidden="true" />
                  )}
                </span>
                <span className="ico">
                  {isOpen ? (
                    <FolderOpen size={15} aria-hidden="true" />
                  ) : (
                    <Folder size={15} aria-hidden="true" />
                  )}
                </span>
                <span className="label">{folder.name}</span>
              </button>
              {isOpen ? <div className="tree-children">{renderBranch(folder.path, depth + 1)}</div> : null}
            </div>
          );
        })}
        {files.map((file) => {
          const active = file.path === activePath;
          const confirming = confirmDeletePath === file.path;
          const deleting = deletingPath === file.path;
          return (
            <div key={file.path} className="tree-file-row">
              <button
                type="button"
                className={`tree-item ${depthClass}${active ? ' active' : ''}`}
                onClick={() => onSelectFile(file.path)}
                aria-current={active ? 'page' : undefined}
              >
                <span className="twist" />
                <span className="ico">
                  <FileText size={15} aria-hidden="true" />
                </span>
                <span className="label">{file.name}</span>
              </button>
              {onDeleteFile ? (
                confirming ? (
                  <button
                    type="button"
                    className="tree-delete-confirm"
                    aria-label={`确认删除 ${file.name}`}
                    disabled={deleting}
                    onClick={() => void handleConfirmDelete(file.path)}
                  >
                    {deleting ? '…' : '确认'}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="icon-btn tree-delete-btn"
                    aria-label={`删除 ${file.name}`}
                    title={`删除 ${file.name}`}
                    disabled={deleting}
                    onClick={() => setConfirmDeletePath(file.path)}
                  >
                    <Trash2 size={13} aria-hidden="true" />
                  </button>
                )
              ) : null}
            </div>
          );
        })}
        {entry.status === 'loading' && !isRootInitialLoading ? <div className="tree-status">加载中…</div> : null}
        {entry.status === 'error' ? (
          <div className="tree-status">
            <span>{entry.error ?? '加载失败'}</span>
            <button type="button" className="link-btn" onClick={() => load(prefix)}>
              重试
            </button>
          </div>
        ) : null}
        {entry.truncated ? (
          <div className="tree-status">
            {entry.nextCursor ? (
              <button
                type="button"
                className="link-btn tree-more-btn"
                disabled={entry.loadingMore}
                onClick={() => loadMore(prefix)}
              >
                {entry.loadingMore ? '正在加载更多…' : '加载更多目录项'}
              </button>
            ) : (
              <span>目录项过多，仅显示前 5000 项</span>
            )}
          </div>
        ) : null}
      </>
    );
  };

  return (
    <nav className="tree" aria-label="文档目录">
      {scope.bookName ? (
        <div className="tree-book" title={scope.bookName}>
          <span className="twist" aria-hidden="true" />
          <span className="ico">
            <FolderOpen size={15} aria-hidden="true" />
          </span>
          <span className="label">{scope.bookName}</span>
        </div>
      ) : null}
      {!scope.singleFile ? (
        <div className="tree-tools">
          <div className="tree-search-wrap">
            <Search size={13} aria-hidden="true" />
            <input
              type="search"
              className="tree-search"
              aria-label="筛选当前目录"
              placeholder="筛选文件名…"
              value={filterQuery}
              onChange={(event) => setFilterQuery(event.target.value)}
            />
          </div>
          <button
            type="button"
            className="icon-btn tree-sort-btn"
            aria-label={sortOrder === 'desc' ? '当前倒序，切换正序' : '当前正序，切换倒序'}
            title={sortOrder === 'desc' ? '倒序（最新在前）' : '正序'}
            onClick={() => setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'))}
          >
            {sortOrder === 'desc' ? <ArrowUpZA size={14} aria-hidden="true" /> : <ArrowDownAZ size={14} aria-hidden="true" />}
          </button>
        </div>
      ) : null}
      {renderBranch(scopePrefix, 0)}
    </nav>
  );
}
