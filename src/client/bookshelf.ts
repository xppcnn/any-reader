import type { ProgressEntry, TreeResponse } from '../shared/types';
import { isProgressStarted } from './progress';

export interface ShelfBook {
  kind: 'folder' | 'file';
  /** Raw entry name (folder name or file name). */
  name: string;
  /** Folder path ending with "/" or file key. */
  path: string;
  /** Title shown on the book card. */
  title: string;
  /** File size in bytes (root single-doc books only). */
  size?: number;
}

/** Drops the last extension so `README.md` shows as `README`. */
export function stripExtension(fileName: string): string {
  const index = fileName.lastIndexOf('.');
  if (index <= 0) return fileName;
  return fileName.slice(0, index);
}

/** Top-level folders and root files each become one book on the shelf. */
export function buildShelfBooks(tree: TreeResponse): ShelfBook[] {
  return [
    ...tree.folders.map((folder) => ({
      kind: 'folder' as const,
      name: folder.name,
      path: folder.path,
      title: folder.name,
    })),
    ...tree.files.map((file) => ({
      kind: 'file' as const,
      name: file.name,
      path: file.path,
      title: stripExtension(file.name),
      size: file.size,
    })),
  ];
}

/** Number of directly contained documents (subfolders are not counted). */
export function countDirectDocs(tree: TreeResponse): number {
  return tree.files.length;
}

export interface FolderSummary {
  files: number;
  folders: number;
}

export function folderSummary(tree: TreeResponse): FolderSummary {
  return { files: tree.files.length, folders: tree.folders.length };
}

export function formatFolderCountLabel(summary: FolderSummary): string {
  if (summary.files > 0 && summary.folders > 0) return `${summary.files} 篇文档 · ${summary.folders} 个子目录`;
  if (summary.files === 0 && summary.folders > 0) return `${summary.folders} 个子目录`;
  return `${summary.files} 篇文档`;
}

export type TreeFetcher = (prefix: string) => Promise<TreeResponse>;

/**
 * Resolves the document a folder book opens by default: the first file in
 * natural order, descending into subfolders when a folder has no direct files.
 */
export async function resolveFirstDoc(
  prefix: string,
  fetchTree: TreeFetcher,
  depth = 0,
): Promise<string | null> {
  if (depth > 8) return null;
  const tree = await fetchTree(prefix);
  const firstFile = tree.files[0];
  if (firstFile) return firstFile.path;
  for (const folder of tree.folders) {
    const found = await resolveFirstDoc(folder.path, fetchTree, depth + 1);
    if (found) return found;
  }
  return null;
}

export function bookCrumb(docPath: string | null): { bookName: string | null; fileName: string } {
  if (!docPath) return { bookName: null, fileName: '' };
  const parts = docPath.split('/');
  const fileName = parts.at(-1) ?? '';
  return { bookName: parts.length > 1 ? (parts[0] ?? null) : null, fileName };
}

/** Returns up to `limit` most recently read started docs, ignoring hidden segments. */
export function selectRecentDocs(entries: ProgressEntry[], limit = 4): ProgressEntry[] {
  const seen = new Set<string>();
  const started = entries.filter((entry) => {
    if (!isProgressStarted(entry)) return false;
    if (entry.path.split('/').some((seg) => seg.startsWith('.'))) return false;
    if (seen.has(entry.path)) return false;
    seen.add(entry.path);
    return true;
  });
  started.sort((a, b) => b.updatedAt - a.updatedAt);
  return started.slice(0, limit);
}

