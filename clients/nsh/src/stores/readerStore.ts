import { computed, signal } from "nsh";
import { DeviceInfo } from "any-reader-nsh-native";
import type { ProgressEntry, ProgressKind } from "../../../../src/shared/types";
import { parseMarkdown, type ParsedMarkdown } from "../markdown/parser";
import {
  fetchFileText,
  fetchProgress,
  saveProgress,
} from "../services/http";
import { loadPrivateImageUri } from "../services/imageLoader";
import { parentPrefixOf } from "../utils/bookshelf";
import { viewerKindFor, type ViewerKind } from "../utils/viewerKind";
import {
  loadDocAnnotations,
  pendingSelection,
  resetAnnotationsState,
} from "./annotationsStore";
import { loadDocQaHistory, resetAskState } from "./askStore";
import { authSession } from "./authStore";
import {
  loadDocTranslations,
  resetTranslationState,
} from "./translationStore";
import {
  expandAncestorsOf,
  loadTreePrefix,
  treeCache,
  upsertLocalProgress,
} from "./libraryStore";
import { navigateToReader } from "./navStore";

import type { BlockJumpTarget } from "../utils/progress";

export interface DocJumpTarget extends BlockJumpTarget {
  seq: number;
}

let jumpSeq = 0;

export const currentDocPath = signal<string | null>(null);
export const currentViewerKind = computed<ViewerKind>(() => {
  const path = currentDocPath();
  return path ? viewerKindFor(path) : "unsupported";
});

export const docLoading = signal<boolean>(false);
export const docError = signal<string | null>(null);
export const docRawText = signal<string>("");
export const docParsedMd = signal<ParsedMarkdown | null>(null);
export const docImageUri = signal<string | null>(null);
export const docSavedProgress = signal<ProgressEntry | null>(null);
export const docJumpTarget = signal<DocJumpTarget | null>(null);
export const docJumpTargetAnchor = signal<string | null>(null);
export const docFromOfflineCache = signal<boolean>(false);

export function requestDocJump(target: BlockJumpTarget): void {
  jumpSeq += 1;
  docJumpTarget.set({
    seq: jumpSeq,
    anchor: target.anchor,
    quote: target.quote,
    assetKey: target.assetKey,
    startOffset: target.startOffset,
  });
  docJumpTargetAnchor.set(target.anchor ?? null);
}

export function clearDocJump(): void {
  docJumpTarget.set(null);
  docJumpTargetAnchor.set(null);
}

let activeAbort: AbortController | null = null;
let progressTimer: ReturnType<typeof setTimeout> | null = null;
let pendingProgressPayload: {
  path: string;
  kind: ProgressKind;
  anchor: string;
  index: number;
  fraction: number;
  total: number;
} | null = null;

/** Optional decoder hook upgraded in M2 by Rust `encoding_rs` for GBK/GB18030 support. */
let customTextDecoder: ((bytes: Uint8Array) => string) | undefined;
export function registerTextDecoder(
  decoder: (bytes: Uint8Array) => string,
): void {
  customTextDecoder = decoder;
}

/** Optional offline fallback hook upgraded in M3 by Rust `rusqlite` cache. */
export interface OfflineDocHook {
  saveDoc(path: string, bytes: Uint8Array, etag: string | null): void;
  loadDoc(path: string): Uint8Array | null;
}
let offlineHook: OfflineDocHook | null = null;
export function registerOfflineDocHook(hook: OfflineDocHook | null): void {
  offlineHook = hook;
}

/** Sibling readable files in the same folder for Previous/Next chapter navigation. */
export const siblingFiles = computed(() => {
  const path = currentDocPath();
  if (!path) return [];
  const prefix = parentPrefixOf(path);
  const tree = treeCache()[prefix];
  if (!tree) return [];
  return tree.files.filter((f) => viewerKindFor(f.path) !== "unsupported");
});

export const prevSiblingPath = computed<string | null>(() => {
  const path = currentDocPath();
  const list = siblingFiles();
  const idx = list.findIndex((f) => f.path === path);
  return idx > 0 ? (list[idx - 1]?.path ?? null) : null;
});

export const nextSiblingPath = computed<string | null>(() => {
  const path = currentDocPath();
  const list = siblingFiles();
  const idx = list.findIndex((f) => f.path === path);
  return idx >= 0 && idx < list.length - 1 ? (list[idx + 1]?.path ?? null) : null;
});

export async function flushPendingProgress(): Promise<void> {
  if (progressTimer !== null) {
    clearTimeout(progressTimer);
    progressTimer = null;
  }
  const payload = pendingProgressPayload;
  pendingProgressPayload = null;
  if (!payload) return;

  const session = authSession();
  if (!session || session.readOnly) return;

  try {
    const device = DeviceInfo.defaultName();
    const res = await saveProgress(session.serverUrl, session.token, {
      ...payload,
      device,
    });
    const entry: ProgressEntry = {
      ...payload,
      device,
      updatedAt: res.updatedAt,
    };
    upsertLocalProgress(entry);
    if (currentDocPath() === payload.path) {
      docSavedProgress.set(entry);
    }
  } catch {
    // Non-fatal; will retry on next scroll report
  }
}

export function reportReadingProgress(measurement: {
  kind: ProgressKind;
  anchor: string;
  index: number;
  fraction: number;
  total: number;
}): void {
  const path = currentDocPath();
  const session = authSession();
  if (!path || !session || session.readOnly) return;

  pendingProgressPayload = { path, ...measurement };
  if (progressTimer !== null) {
    clearTimeout(progressTimer);
  }
  progressTimer = setTimeout(() => {
    void flushPendingProgress();
  }, 600);
}

export async function openDocument(
  path: string,
  options: {
    targetAnchor?: string;
    targetQuote?: string;
    targetAssetKey?: string;
    targetStartOffset?: number;
  } = {},
): Promise<void> {
  const session = authSession();
  if (!session) return;

  await flushPendingProgress();
  if (activeAbort) {
    activeAbort.abort();
  }
  const controller = new AbortController();
  activeAbort = controller;

  currentDocPath.set(path);
  docLoading.set(true);
  docError.set(null);
  docRawText.set("");
  docParsedMd.set(null);
  docImageUri.set(null);
  docSavedProgress.set(null);
  docFromOfflineCache.set(false);
  if (
    options.targetAnchor ||
    options.targetQuote ||
    options.targetAssetKey ||
    typeof options.targetStartOffset === "number"
  ) {
    requestDocJump({
      anchor: options.targetAnchor,
      quote: options.targetQuote,
      assetKey: options.targetAssetKey,
      startOffset: options.targetStartOffset,
    });
  } else {
    clearDocJump();
  }
  pendingSelection.set(null);
  resetTranslationState();
  resetAskState();

  navigateToReader();
  expandAncestorsOf(path);
  void loadTreePrefix(parentPrefixOf(path));
  void loadDocAnnotations(path);
  void loadDocQaHistory(path);

  const kind = viewerKindFor(path);
  try {
    const progressPromise = fetchProgress(
      session.serverUrl,
      session.token,
      path,
      controller.signal,
    ).catch(() => ({ progress: null }));

    if (kind === "markdown" || kind === "text") {
      let text = "";
      try {
        const res = await fetchFileText(
          session.serverUrl,
          session.token,
          path,
          controller.signal,
          customTextDecoder,
        );
        text = res.text;
        offlineHook?.saveDoc(path, res.bytes, res.etag);
      } catch (networkErr) {
        const cached = offlineHook?.loadDoc(path) ?? null;
        if (cached) {
          text = customTextDecoder
            ? customTextDecoder(cached)
            : new TextDecoder("utf-8").decode(cached);
          docFromOfflineCache.set(true);
        } else {
          throw networkErr;
        }
      }
      if (controller.signal.aborted) return;
      docRawText.set(text);
      if (kind === "markdown") {
        const parsed = parseMarkdown(text);
        docParsedMd.set(parsed);
        void loadDocTranslations(path, parsed.segments);
      }
    } else if (kind === "image") {
      const uri = await loadPrivateImageUri(
        session.serverUrl,
        session.token,
        path,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      docImageUri.set(uri);
    }

    const prog = await progressPromise;
    if (controller.signal.aborted) return;
    if (prog.progress) {
      docSavedProgress.set(prog.progress);
    }
  } catch (err) {
    if (controller.signal.aborted) return;
    docError.set(
      err instanceof Error ? err.message : "加载文档失败，请稍后重试",
    );
  } finally {
    if (!controller.signal.aborted) {
      docLoading.set(false);
    }
  }
}

export function resetReaderState(): void {
  if (activeAbort) activeAbort.abort();
  if (progressTimer !== null) clearTimeout(progressTimer);
  pendingProgressPayload = null;
  currentDocPath.set(null);
  docRawText.set("");
  docParsedMd.set(null);
  docImageUri.set(null);
  docSavedProgress.set(null);
  clearDocJump();
  docError.set(null);
  docLoading.set(false);
  resetTranslationState();
  resetAnnotationsState();
  resetAskState();
}
