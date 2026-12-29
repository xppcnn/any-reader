import { signal } from "nsh";
import {
  extractFirstUrlFromText,
  normalizeClipTagList,
  normalizeClipUrl,
  type ClipReadFilter,
  type ClipRecord,
  type ClipSourceKind,
  type ClipTagSummary,
} from "../../../../src/shared/clips";
import {
  archiveClip,
  archiveClipImages,
  autoTagClip,
  createClip,
  deleteClip,
  fetchClipsPage,
  refetchClip,
  retryClip,
  updateClipTags,
} from "../services/http";
import { authSession } from "./authStore";

export const clipsList = signal<ClipRecord[]>([]);
export const clipsTags = signal<ClipTagSummary[]>([]);
export const clipsCounts = signal<{
  active: number;
  archived: number;
  untagged?: number;
}>({ active: 0, archived: 0 });
export const clipsLoading = signal<boolean>(false);
export const clipsError = signal<string | null>(null);
export const clipsSubmitting = signal<boolean>(false);

// Filters
export const clipsArchivedFilter = signal<"active" | "archived">("active");
export const clipsSelectedTag = signal<string | null>(null);
export const clipsUntaggedOnly = signal<boolean>(false);
export const clipsSourceFilter = signal<ClipSourceKind | null>(null);
export const clipsReadFilter = signal<ClipReadFilter | null>(null);
export const clipsQuery = signal<string>("");

export async function loadClips(): Promise<void> {
  const session = authSession();
  if (!session) return;
  clipsLoading.set(true);
  clipsError.set(null);
  try {
    const res = await fetchClipsPage(session.serverUrl, session.token, {
      archived: clipsArchivedFilter(),
      tags: clipsSelectedTag() ? [clipsSelectedTag()!] : undefined,
      untagged: clipsUntaggedOnly(),
      source: clipsSourceFilter() ?? undefined,
      read: clipsReadFilter() ?? undefined,
      q: clipsQuery().trim() || undefined,
      limit: 60,
    });
    clipsList.set(res.clips);
    if (res.tags) clipsTags.set(res.tags);
    if (res.counts) clipsCounts.set(res.counts);
  } catch (err) {
    clipsError.set(err instanceof Error ? err.message : "加载剪藏库失败");
  } finally {
    clipsLoading.set(false);
  }
}

export async function submitNewClip(rawInput: string): Promise<boolean> {
  const session = authSession();
  if (!session || session.readOnly) return false;

  const url =
    normalizeClipUrl(rawInput) ?? extractFirstUrlFromText(rawInput);
  if (!url) {
    clipsError.set("未识别到有效的 HTTP(S) 链接，请粘贴网页、公众号或 X 链接");
    return false;
  }

  clipsSubmitting.set(true);
  clipsError.set(null);
  try {
    const res = await createClip(session.serverUrl, session.token, url);
    clipsList.update((prev) => [
      res.clip,
      ...prev.filter((c) => c.id !== res.clip.id),
    ]);
    await loadClips();
    return true;
  } catch (err) {
    clipsError.set(err instanceof Error ? err.message : "提交剪藏失败");
    return false;
  } finally {
    clipsSubmitting.set(false);
  }
}

export async function saveClipTagInput(
  id: string,
  rawCsv: string,
): Promise<void> {
  const session = authSession();
  if (!session || session.readOnly) return;
  const existingNames = clipsTags().map((t) => t.name);
  const rawList = rawCsv
    .split(/[,，\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
  const normalized = normalizeClipTagList(rawList, existingNames);
  const updated = await updateClipTags(
    session.serverUrl,
    session.token,
    id,
    normalized,
  );
  clipsList.update((prev) => prev.map((c) => (c.id === id ? updated : c)));
  void loadClips();
}

export async function runAutoTagClip(id: string): Promise<void> {
  const session = authSession();
  if (!session || session.readOnly || !session.features.ai) return;
  const res = await autoTagClip(session.serverUrl, session.token, id);
  clipsList.update((prev) => prev.map((c) => (c.id === id ? res.clip : c)));
  void loadClips();
}

export async function runClipAction(
  id: string,
  action: "retry" | "refetch" | "archive-images" | "archive" | "unarchive" | "delete",
): Promise<void> {
  const session = authSession();
  if (!session || session.readOnly) return;
  try {
    if (action === "delete") {
      await deleteClip(session.serverUrl, session.token, id);
      clipsList.update((prev) => prev.filter((c) => c.id !== id));
    } else if (action === "archive" || action === "unarchive") {
      await archiveClip(session.serverUrl, session.token, id, action === "archive");
      await loadClips();
    } else if (action === "retry") {
      const c = await retryClip(session.serverUrl, session.token, id);
      clipsList.update((prev) => prev.map((item) => (item.id === id ? c : item)));
    } else if (action === "refetch") {
      const c = await refetchClip(session.serverUrl, session.token, id);
      clipsList.update((prev) => prev.map((item) => (item.id === id ? c : item)));
    } else if (action === "archive-images") {
      const c = await archiveClipImages(session.serverUrl, session.token, id);
      clipsList.update((prev) => prev.map((item) => (item.id === id ? c : item)));
    }
  } catch (err) {
    clipsError.set(err instanceof Error ? err.message : "剪藏操作失败");
  }
}

export function resetClipsState(): void {
  clipsList.set([]);
  clipsTags.set([]);
  clipsError.set(null);
  clipsSelectedTag.set(null);
  clipsUntaggedOnly.set(false);
  clipsSourceFilter.set(null);
  clipsReadFilter.set(null);
  clipsQuery.set("");
}
