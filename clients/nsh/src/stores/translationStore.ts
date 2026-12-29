import { signal } from "nsh";
import {
  CLIENT_BATCH_MAX_CHARS,
  CLIENT_BATCH_MAX_ITEMS,
  isActiveTranslationJobStatus,
  MAX_TRANSLATION_JOB_ITEMS,
  TRANSLATION_TARGET_LANG,
  type TranslateBatchItemInput,
  type TranslationJobSummary,
  type TranslationMode,
} from "../../../../src/shared/translation";
import type { AstTranslatableSegment } from "../markdown/parser";
import {
  cancelTranslationJob,
  clearDocTranslations,
  createTranslationJob,
  fetchTranslationJob,
  fetchTranslations,
  translateBatch,
} from "../services/http";
import { authSession } from "./authStore";

export type SegmentStatus = "idle" | "loading" | "done" | "error";

export const translationMode = signal<TranslationMode>("original");
export const translationsByHash = signal<Record<string, string>>({});
export const segmentStatusByHash = signal<Record<string, SegmentStatus>>({});
export const activeTranslationJob = signal<TranslationJobSummary | null>(null);
export const translationError = signal<string | null>(null);
export const translationBusy = signal<boolean>(false);

let activeDocPath: string | null = null;
let activeAbort: AbortController | null = null;
let pollTimer: ReturnType<typeof setTimeout> | null = null;

function stopPolling(): void {
  if (pollTimer !== null) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
}

export function resetTranslationState(): void {
  stopPolling();
  if (activeAbort) {
    activeAbort.abort();
    activeAbort = null;
  }
  activeDocPath = null;
  translationMode.set("original");
  translationsByHash.set({});
  segmentStatusByHash.set({});
  activeTranslationJob.set(null);
  translationError.set(null);
  translationBusy.set(false);
}

export async function loadDocTranslations(
  docPath: string,
  segments: AstTranslatableSegment[],
): Promise<void> {
  const session = authSession();
  if (!session) return;

  stopPolling();
  if (activeAbort) activeAbort.abort();
  const controller = new AbortController();
  activeAbort = controller;
  activeDocPath = docPath;

  translationError.set(null);
  translationsByHash.set({});
  segmentStatusByHash.set({});
  activeTranslationJob.set(null);

  if (segments.length === 0) return;

  try {
    const [cachedRes, jobRes] = await Promise.all([
      fetchTranslations(
        session.serverUrl,
        session.token,
        docPath,
        controller.signal,
      ),
      fetchTranslationJob(
        session.serverUrl,
        session.token,
        docPath,
        controller.signal,
      ).catch(() => ({ job: null })),
    ]);

    if (controller.signal.aborted || activeDocPath !== docPath) return;

    const items = cachedRes.items ?? {};
    translationsByHash.set(items);

    const statusMap: Record<string, SegmentStatus> = {};
    for (const seg of segments) {
      if (items[seg.hash]) statusMap[seg.hash] = "done";
    }
    segmentStatusByHash.set(statusMap);
    activeTranslationJob.set(jobRes.job ?? null);

    if (jobRes.job && isActiveTranslationJobStatus(jobRes.job.status)) {
      scheduleJobPoll(docPath, segments);
    }
  } catch (err) {
    if (controller.signal.aborted) return;
    translationError.set(
      err instanceof Error ? err.message : "读取翻译缓存失败",
    );
  }
}

function scheduleJobPoll(
  docPath: string,
  segments: AstTranslatableSegment[],
): void {
  stopPolling();
  pollTimer = setTimeout(async () => {
    const session = authSession();
    if (!session || activeDocPath !== docPath) return;
    try {
      const [jobRes, cachedRes] = await Promise.all([
        fetchTranslationJob(session.serverUrl, session.token, docPath),
        fetchTranslations(session.serverUrl, session.token, docPath),
      ]);
      if (activeDocPath !== docPath) return;
      activeTranslationJob.set(jobRes.job ?? null);
      const items = cachedRes.items ?? {};
      translationsByHash.set(items);
      segmentStatusByHash.update((prev) => {
        const next = { ...prev };
        for (const seg of segments) {
          if (items[seg.hash]) next[seg.hash] = "done";
        }
        return next;
      });
      if (jobRes.job && isActiveTranslationJobStatus(jobRes.job.status)) {
        scheduleJobPoll(docPath, segments);
      }
    } catch {
      // ignore transient poll failure
    }
  }, 3000);
}

/** Chunks missing segments respecting CLIENT_BATCH_MAX_ITEMS (6) and CLIENT_BATCH_MAX_CHARS (2400). */
export function buildTranslationBatches(
  segments: AstTranslatableSegment[],
  existing: Record<string, string>,
): TranslateBatchItemInput[][] {
  const seen = new Set<string>();
  const missing: TranslateBatchItemInput[] = [];
  for (const seg of segments) {
    if (existing[seg.hash] || seen.has(seg.hash)) continue;
    seen.add(seg.hash);
    missing.push({ hash: seg.hash, text: seg.sourceText, kind: seg.kind });
  }

  const batches: TranslateBatchItemInput[][] = [];
  let current: TranslateBatchItemInput[] = [];
  let currentChars = 0;

  for (const item of missing) {
    const itemLen = item.text.length;
    if (
      current.length > 0 &&
      (current.length >= CLIENT_BATCH_MAX_ITEMS ||
        currentChars + itemLen > CLIENT_BATCH_MAX_CHARS)
    ) {
      batches.push(current);
      current = [];
      currentChars = 0;
    }
    current.push(item);
    currentChars += itemLen;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

export async function translateMissingSegments(
  docPath: string,
  segments: AstTranslatableSegment[],
  maxBatches = 4,
): Promise<void> {
  const session = authSession();
  if (!session || session.readOnly || !session.features.ai) return;
  if (activeDocPath !== docPath) return;

  const job = activeTranslationJob();
  if (job && isActiveTranslationJobStatus(job.status)) return;

  const batches = buildTranslationBatches(segments, translationsByHash()).slice(
    0,
    maxBatches,
  );
  if (batches.length === 0) return;

  translationBusy.set(true);
  translationError.set(null);

  try {
    for (const batch of batches) {
      if (activeDocPath !== docPath) break;
      const batchHashes = batch.map((b) => b.hash!).filter(Boolean);
      segmentStatusByHash.update((prev) => {
        const next = { ...prev };
        for (const h of batchHashes) next[h] = "loading";
        return next;
      });

      try {
        const res = await translateBatch(
          session.serverUrl,
          session.token,
          {
            docPath,
            targetLang: TRANSLATION_TARGET_LANG,
            items: batch,
          },
          activeAbort?.signal,
        );
        if (activeDocPath !== docPath) break;

        translationsByHash.update((prev) => ({
          ...prev,
          ...res.translations,
        }));
        segmentStatusByHash.update((prev) => {
          const next = { ...prev };
          for (const h of Object.keys(res.translations)) next[h] = "done";
          for (const h of res.failed) next[h] = "error";
          return next;
        });
      } catch (err) {
        if (activeAbort?.signal.aborted) break;
        translationError.set(
          err instanceof Error ? err.message : "翻译请求失败",
        );
        segmentStatusByHash.update((prev) => {
          const next = { ...prev };
          for (const h of batchHashes) next[h] = "error";
          return next;
        });
        break;
      }
    }
  } finally {
    translationBusy.set(false);
  }
}

export function setTranslationMode(
  nextMode: TranslationMode,
  docPath: string | null,
  segments: AstTranslatableSegment[],
): void {
  translationMode.set(nextMode);
  if (nextMode !== "original" && docPath && segments.length > 0) {
    void translateMissingSegments(docPath, segments);
  }
}

export async function startBackgroundTranslation(
  docPath: string,
  segments: AstTranslatableSegment[],
): Promise<void> {
  const session = authSession();
  if (!session || session.readOnly || !session.features.ai) return;

  const seen = new Set<string>();
  const items: TranslateBatchItemInput[] = [];
  for (const seg of segments) {
    if (seen.has(seg.hash)) continue;
    seen.add(seg.hash);
    items.push({ hash: seg.hash, text: seg.sourceText, kind: seg.kind });
    if (items.length >= MAX_TRANSLATION_JOB_ITEMS) break;
  }
  if (items.length === 0) return;

  translationBusy.set(true);
  translationError.set(null);
  try {
    const res = await createTranslationJob(session.serverUrl, session.token, {
      docPath,
      targetLang: TRANSLATION_TARGET_LANG,
      items,
    });
    if (res.job) {
      activeTranslationJob.set(res.job);
      if (isActiveTranslationJobStatus(res.job.status)) {
        scheduleJobPoll(docPath, segments);
      }
    }
  } catch (err) {
    translationError.set(
      err instanceof Error ? err.message : "启动后台全篇翻译失败",
    );
  } finally {
    translationBusy.set(false);
  }
}

export async function cancelActiveJob(): Promise<void> {
  const session = authSession();
  const job = activeTranslationJob();
  if (!session || session.readOnly || !job) return;
  try {
    await cancelTranslationJob(session.serverUrl, session.token, job.id);
    stopPolling();
    activeTranslationJob.set({ ...job, status: "cancelled" });
  } catch (err) {
    translationError.set(
      err instanceof Error ? err.message : "取消翻译任务失败",
    );
  }
}

export async function retranslateDoc(
  docPath: string,
  segments: AstTranslatableSegment[],
): Promise<void> {
  const session = authSession();
  if (!session || session.readOnly || !session.features.ai) return;
  try {
    await clearDocTranslations(session.serverUrl, session.token, docPath);
    translationsByHash.set({});
    segmentStatusByHash.set({});
    activeTranslationJob.set(null);
    if (translationMode() !== "original") {
      await translateMissingSegments(docPath, segments);
    }
  } catch (err) {
    translationError.set(err instanceof Error ? err.message : "清除翻译失败");
  }
}

export interface PlaceholderPiece {
  kind: "text" | "code" | "math";
  text: string;
}

const PLACEHOLDER_SPLIT_RE = /(\{\{[CM]\d+\}\})/g;
const PLACEHOLDER_PARSE_RE = /^\{\{([CM])(\d+)\}\}$/;

/** Safely splits a translated string around `{{C0}}` / `{{M0}}` placeholders. */
export function restoreTranslationPlaceholders(
  translated: string,
  codeTexts: string[],
  mathTexts: string[],
): PlaceholderPiece[] {
  const pieces: PlaceholderPiece[] = [];
  for (const part of translated.split(PLACEHOLDER_SPLIT_RE)) {
    if (!part) continue;
    const match = PLACEHOLDER_PARSE_RE.exec(part);
    if (match) {
      const kind = match[1] === "C" ? "code" : "math";
      const idx = Number(match[2]);
      const original = kind === "code" ? codeTexts[idx] : mathTexts[idx];
      if (original !== undefined) {
        pieces.push({ kind, text: original });
        continue;
      }
    }
    pieces.push({ kind: "text", text: part });
  }
  return pieces;
}
