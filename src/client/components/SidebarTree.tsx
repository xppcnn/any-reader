import { ChevronDown, ChevronRight, FileText, Folder, FolderOpen } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { TreeFolder } from '../../shared/types';
import { ApiRequestError, fetchTree } from '../api';

interface TreeEntry {
  status: 'loading' | 'ready' | 'error';
  folders: TreeFolder[];
  files: Array<{ name: string; path: string; size: number }>;
  truncated: boolean;
  error?: string;
}

export interface SidebarTreeProps {
  activePath: string | null;
  onSelectFile: (path: string) => void;
  onUnauthorized?: () => void;
}

/** Sidebar tree only shows the book that owns the active document (folder = book, root .md = single-file book). */
export function bookScopeFor(activePath: string | null): { prefix: string; bookName: string | null; singleFile: boolean } {
  if (!activePath) return { prefix: '', bookName: null, singleFile: false };
  const slash = activePath.indexOf('/');
  if (slash < 0) return { prefix: '', bookName: null, singleFile: true };
  const bookName = activePath.slice(0, slash);
  return { prefix: `${bookName}/`, bookName, singleFile: false };
}

export function SidebarTree({ activePath, onSelectFile, onUnauthorized }: SidebarTreeProps) {
  const [entries, setEntries] = useState<Record<string, TreeEntry>>({});
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const inflight = useRef<Set<string>>(new Set());
  const entriesRef = useRef(entries);
  entriesRef.current = entries;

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
        },
      }));
      fetchTree(prefix)
        .then((tree) => {
          inflight.current.delete(prefix);
          setEntries((prev) => ({
            ...prev,
            [prefix]: { status: 'ready', folders: tree.folders, files: tree.files, truncated: tree.truncated },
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

  const scope = bookScopeFor(activePath);
  const scopePrefix = scope.prefix;

  useEffect(() => {
    load(scopePrefix);
  }, [load, scopePrefix]);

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

  const renderBranch = (prefix: string, depth: number): ReactNode => {
    const entry = entries[prefix];
    if (!entry) return null;
    const depthClass = `depth-${Math.min(depth, 2)}`;
    const isRootInitialLoading =
      entry.status === 'loading' && entry.folders.length === 0 && entry.files.length === 0;
    const folders = scope.singleFile ? [] : entry.folders;
    const files = scope.singleFile ? entry.files.filter((file) => file.path === activePath) : entry.files;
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
          return (
            <button
              key={file.path}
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
        {entry.truncated ? <div className="tree-status">目录项过多，仅显示前 5000 项</div> : null}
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
      {renderBranch(scopePrefix, 0)}
    </nav>
  );
}
