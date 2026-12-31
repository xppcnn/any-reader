import { computed, signal } from "nsh";
import type {
  Annotation,
  AnnotationColor,
  ProgressKind,
} from "../../../../src/shared/types";
import {
  createAnnotation,
  deleteAnnotation,
  fetchAnnotations,
  updateAnnotation,
} from "../services/http";
import { buildTextAnchor } from "../utils/annotations";
import type { SelectionTrigger } from "../viewers/MdReader";
import { authSession } from "./authStore";

export const docAnnotations = signal<Annotation[]>([]);
export const globalAnnotations = signal<Annotation[]>([]);
export const globalAnnotationsLoading = signal<boolean>(false);
export const globalAnnotationsError = signal<string | null>(null);
export const globalAnnotationsQuery = signal<string>("");
export const pendingSelection = signal<SelectionTrigger | null>(null);

let pendingClearTimer: ReturnType<typeof setTimeout> | null = null;

/** Immediately sets or clears the active text selection, cancelling any deferred clear. */
export function setPendingSelectionImmediate(sel: SelectionTrigger | null): void {
  if (pendingClearTimer !== null) {
    clearTimeout(pendingClearTimer);
    pendingClearTimer = null;
  }
  pendingSelection.set(sel);
}

/**
 * Defers clearing `pendingSelection` briefly on empty `onSelectionChange("")`
 * so Android touch-down on a `<SelectionToolbar>` Overlay button (which clears
 * the underlying native selection before `ACTION_UP` triggers `onPress`) still
 * delivers the button press reliably.
 */
export function scheduleClearPendingSelection(delayMs = 220): void {
  if (!pendingSelection()) return;
  if (pendingClearTimer !== null) {
    clearTimeout(pendingClearTimer);
  }
  pendingClearTimer = setTimeout(() => {
    pendingClearTimer = null;
    pendingSelection.set(null);
  }, delayMs);
}

export const docAnnotationsByAnchor = computed<Record<string, Annotation[]>>(
  () => {
    const map: Record<string, Annotation[]> = {};
    for (const ann of docAnnotations()) {
      const key = ann.blockAnchor || "block-0";
      const list = map[key];
      if (list) list.push(ann);
      else map[key] = [ann];
    }
    return map;
  },
);

export async function loadDocAnnotations(docPath: string): Promise<void> {
  const session = authSession();
  if (!session) return;
  try {
    const res = await fetchAnnotations(session.serverUrl, session.token, {
      path: docPath,
      limit: 200,
    });
    docAnnotations.set(res.annotations);
  } catch {
    docAnnotations.set([]);
  }
}

export async function loadGlobalAnnotations(query?: string): Promise<void> {
  const session = authSession();
  if (!session) return;
  const q = query !== undefined ? query : globalAnnotationsQuery();
  globalAnnotationsLoading.set(true);
  globalAnnotationsError.set(null);
  try {
    const res = await fetchAnnotations(session.serverUrl, session.token, {
      q: q.trim() || undefined,
      limit: 200,
    });
    globalAnnotations.set(res.annotations);
  } catch (err) {
    globalAnnotationsError.set(
      err instanceof Error ? err.message : "加载摘录列表失败",
    );
  } finally {
    globalAnnotationsLoading.set(false);
  }
}

export async function saveTextHighlight(input: {
  docPath: string;
  docKind: ProgressKind;
  blockAnchor: string;
  fullText: string;
  startOffset: number;
  endOffset: number;
  color: AnnotationColor;
  note?: string;
}): Promise<Annotation | null> {
  const session = authSession();
  if (!session || session.readOnly) return null;

  const anchor = buildTextAnchor(
    input.fullText,
    input.startOffset,
    input.endOffset,
  );
  if (!anchor) return null;

  const res = await createAnnotation(session.serverUrl, session.token, {
    docPath: input.docPath,
    docKind: input.docKind,
    targetType: "text",
    blockAnchor: input.blockAnchor,
    startOffset: anchor.startOffset,
    endOffset: anchor.endOffset,
    quote: anchor.quote,
    prefix: anchor.prefix,
    suffix: anchor.suffix,
    color: input.color,
    note: input.note ?? "",
  });

  docAnnotations.update((prev) => [res.annotation, ...prev]);
  globalAnnotations.update((prev) => [res.annotation, ...prev]);
  pendingSelection.set(null);
  return res.annotation;
}

export async function patchAnnotationItem(
  id: string,
  patch: { note?: string; color?: AnnotationColor },
): Promise<Annotation | null> {
  const session = authSession();
  if (!session || session.readOnly) return null;
  const res = await updateAnnotation(session.serverUrl, session.token, id, patch);
  docAnnotations.update((prev) =>
    prev.map((a) => (a.id === id ? res.annotation : a)),
  );
  globalAnnotations.update((prev) =>
    prev.map((a) => (a.id === id ? res.annotation : a)),
  );
  return res.annotation;
}

export async function removeAnnotationItem(id: string): Promise<boolean> {
  const session = authSession();
  if (!session || session.readOnly) return false;
  await deleteAnnotation(session.serverUrl, session.token, id);
  docAnnotations.update((prev) => prev.filter((a) => a.id !== id));
  globalAnnotations.update((prev) => prev.filter((a) => a.id !== id));
  return true;
}

export function resetAnnotationsState(): void {
  docAnnotations.set([]);
  globalAnnotations.set([]);
  pendingSelection.set(null);
}
