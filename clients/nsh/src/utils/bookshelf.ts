import type { ProgressEntry, TreeResponse } from "../../../../src/shared/types";
import { isProgressStarted } from "./progress";

export interface ShelfBook {
  kind: "folder" | "file";
  name: string;
  path: string;
  title: string;
  size?: number;
}

export function stripExtension(fileName: string): string {
  const index = fileName.lastIndexOf(".");
  if (index <= 0) return fileName;
  return fileName.slice(0, index);
}

export function buildShelfBooks(tree: TreeResponse): ShelfBook[] {
  return [
    ...tree.folders.map((folder) => ({
      kind: "folder" as const,
      name: folder.name,
      path: folder.path,
      title: folder.name,
    })),
    ...tree.files.map((file) => ({
      kind: "file" as const,
      name: file.name,
      path: file.path,
      title: stripExtension(file.name),
      size: file.size,
    })),
  ];
}

export interface FolderSummary {
  files: number;
  folders: number;
}

export function folderSummary(tree: TreeResponse): FolderSummary {
  return { files: tree.files.length, folders: tree.folders.length };
}

export function formatFolderCountLabel(summary: FolderSummary): string {
  if (summary.files > 0 && summary.folders > 0) {
    return `${summary.files} 篇文档 · ${summary.folders} 个子目录`;
  }
  if (summary.files === 0 && summary.folders > 0) {
    return `${summary.folders} 个子目录`;
  }
  return `${summary.files} 篇文档`;
}

export type TreeFetcher = (prefix: string) => Promise<TreeResponse>;

export async function resolveFirstDoc(
  prefix: string,
  fetchTreeFn: TreeFetcher,
  depth = 0,
): Promise<string | null> {
  if (depth > 8) return null;
  const tree = await fetchTreeFn(prefix);
  const firstFile = tree.files[0];
  if (firstFile) return firstFile.path;
  for (const folder of tree.folders) {
    const found = await resolveFirstDoc(folder.path, fetchTreeFn, depth + 1);
    if (found) return found;
  }
  return null;
}

export function bookCrumb(docPath: string | null): {
  bookName: string | null;
  fileName: string;
} {
  if (!docPath) return { bookName: null, fileName: "" };
  const parts = docPath.split("/");
  const fileName = parts.at(-1) ?? "";
  return { bookName: parts.length > 1 ? (parts[0] ?? null) : null, fileName };
}

export function selectRecentDocs(
  entries: ProgressEntry[],
  limit = 4,
): ProgressEntry[] {
  const seen = new Set<string>();
  const started = entries.filter((entry) => {
    if (!isProgressStarted(entry)) return false;
    if (entry.path.split("/").some((seg) => seg.startsWith("."))) return false;
    if (seen.has(entry.path)) return false;
    seen.add(entry.path);
    return true;
  });
  started.sort((a, b) => b.updatedAt - a.updatedAt);
  return started.slice(0, limit);
}

export function parentPrefixOf(path: string): string {
  const idx = path.lastIndexOf("/");
  if (idx < 0) return "";
  return path.slice(0, idx + 1);
}
