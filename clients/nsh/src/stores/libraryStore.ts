import { computed, signal } from "nsh";
import type { ProgressEntry, TreeResponse } from "../../../../src/shared/types";
import {
  deleteLibraryFile,
  deleteLibraryFolder,
  fetchAllProgress,
  fetchTree,
} from "../services/http";
import {
  buildShelfBooks,
  folderSummary,
  resolveFirstDoc,
  selectRecentDocs,
  type FolderSummary,
  type ShelfBook,
} from "../utils/bookshelf";
import { folderProgress, selectResumeDoc } from "../utils/progress";
import { authSession } from "./authStore";

export type ShelfSortMode = "recent" | "name";

export const treeCache = signal<Record<string, TreeResponse>>({});
export const expandedFolders = signal<Record<string, boolean>>({});
export const progressList = signal<ProgressEntry[]>([]);
export const libraryLoading = signal<boolean>(false);
export const libraryError = signal<string | null>(null);
export const shelfQuery = signal<string>("");
export const shelfSort = signal<ShelfSortMode>("recent");

export const rootTree = computed<TreeResponse | null>(
  () => treeCache()[""] ?? null,
);

export const progressByPath = computed<Record<string, ProgressEntry>>(() => {
  const map: Record<string, ProgressEntry> = {};
  for (const entry of progressList()) {
    map[entry.path] = entry;
  }
  return map;
});

export const recentDocs = computed<ProgressEntry[]>(() =>
  selectRecentDocs(progressList(), 4),
);

export const shelfBooks = computed<ShelfBook[]>(() => {
  const tree = rootTree();
  if (!tree) return [];
  const all = buildShelfBooks(tree);
  const query = shelfQuery().trim().toLowerCase();
  const filtered = query
    ? all.filter(
        (b) =>
          b.title.toLowerCase().includes(query) ||
          b.path.toLowerCase().includes(query),
      )
    : all;

  const entries = progressList();
  const byPath = progressByPath();
  const sortMode = shelfSort();

  return [...filtered].sort((a, b) => {
    if (sortMode === "recent") {
      const timeA =
        a.kind === "folder"
          ? (folderProgress(entries, a.path)?.last.updatedAt ?? 0)
          : (byPath[a.path]?.updatedAt ?? 0);
      const timeB =
        b.kind === "folder"
          ? (folderProgress(entries, b.path)?.last.updatedAt ?? 0)
          : (byPath[b.path]?.updatedAt ?? 0);
      if (timeA !== timeB) return timeB - timeA;
    }
    return a.title.localeCompare(b.title);
  });
});

export function folderSummaryFor(prefix: string): FolderSummary | null {
  const cached = treeCache()[prefix];
  return cached ? folderSummary(cached) : null;
}

export async function loadTreePrefix(
  prefix: string,
  force = false,
): Promise<TreeResponse | null> {
  const session = authSession();
  if (!session) return null;
  if (!force && treeCache()[prefix]) {
    return treeCache()[prefix]!;
  }
  const tree = await fetchTree(session.serverUrl, session.token, prefix);
  treeCache.update((prev) => ({ ...prev, [prefix]: tree }));
  return tree;
}

export async function refreshLibrary(): Promise<void> {
  const session = authSession();
  if (!session || libraryLoading()) return;
  libraryLoading.set(true);
  libraryError.set(null);
  try {
    const [root, progress] = await Promise.all([
      fetchTree(session.serverUrl, session.token, ""),
      fetchAllProgress(session.serverUrl, session.token),
    ]);
    treeCache.update((prev) => ({ ...prev, "": root }));
    progressList.set(progress.entries);

    // Preload immediate top-level folder summaries in parallel (up to 12 folders)
    const folders = root.folders.slice(0, 12);
    await Promise.allSettled(
      folders.map((folder) => loadTreePrefix(folder.path, false)),
    );
  } catch (err) {
    libraryError.set(
      err instanceof Error ? err.message : "加载书库失败，请稍后重试",
    );
  } finally {
    libraryLoading.set(false);
  }
}

export function toggleFolderExpand(prefix: string): void {
  const next = !expandedFolders()[prefix];
  expandedFolders.update((prev) => ({ ...prev, [prefix]: next }));
  if (next && !treeCache()[prefix]) {
    void loadTreePrefix(prefix);
  }
}

export function expandAncestorsOf(docPath: string): void {
  const parts = docPath.split("/");
  if (parts.length <= 1) return;
  let prefix = "";
  const updates: Record<string, boolean> = {};
  for (let i = 0; i < parts.length - 1; i += 1) {
    prefix += `${parts[i]!}/`;
    updates[prefix] = true;
    void loadTreePrefix(prefix);
  }
  expandedFolders.update((prev) => ({ ...prev, ...updates }));
}

export async function resolveBookEntryDoc(
  book: ShelfBook,
): Promise<string | null> {
  if (book.kind === "file") return book.path;
  const resume = selectResumeDoc(progressList(), book.path);
  if (resume) return resume;
  const session = authSession();
  if (!session) return null;
  return resolveFirstDoc(book.path, async (prefix) => {
    const cached = await loadTreePrefix(prefix);
    if (cached) return cached;
    return fetchTree(session.serverUrl, session.token, prefix);
  });
}

export function upsertLocalProgress(entry: ProgressEntry): void {
  progressList.update((prev) => {
    const filtered = prev.filter((item) => item.path !== entry.path);
    return [entry, ...filtered];
  });
}

export async function removeLibraryItem(
  kind: "file" | "folder",
  path: string,
): Promise<boolean> {
  const session = authSession();
  if (!session || session.readOnly) return false;
  if (kind === "file") {
    await deleteLibraryFile(session.serverUrl, session.token, path);
  } else {
    await deleteLibraryFolder(session.serverUrl, session.token, path);
  }
  await refreshLibrary();
  return true;
}

export function resetLibraryState(): void {
  treeCache.set({});
  expandedFolders.set({});
  progressList.set([]);
  libraryError.set(null);
  shelfQuery.set("");
}
