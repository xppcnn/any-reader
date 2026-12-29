import { signal } from "nsh";
import type {
  AnnotationTargetType,
  AskHistoryMessage,
  AskTargetType,
  QaHistoryEntry,
} from "../../../../src/shared/types";
import {
  createQaEntry,
  deleteQaEntry,
  fetchQaHistory,
} from "../services/http";
import { streamAiAsk } from "../services/sse";
import { authSession } from "./authStore";
import { askOpen } from "./navStore";
import { currentDocPath, docRawText } from "./readerStore";

export interface AskContext {
  targetType: AskTargetType;
  quote?: string;
  surroundingText?: string;
  sectionTitle?: string;
  blockAnchor?: string;
  startOffset?: number;
  endOffset?: number;
  assetKey?: string;
  imageKey?: string;
  imageDataUrl?: string;
  mermaidSource?: string;
}

export interface AskTurn {
  question: string;
  answer: string;
}

export const askContext = signal<AskContext>({ targetType: "document" });
export const askTurns = signal<AskTurn[]>([]);
export const askStreaming = signal<boolean>(false);
export const askStreamingAnswer = signal<string>("");
export const askStreamingQuestion = signal<string>("");
export const askError = signal<string | null>(null);
export const qaHistory = signal<QaHistoryEntry[]>([]);

let activeAbort: AbortController | null = null;

export function openAskWithContext(ctx: AskContext): void {
  askContext.set(ctx);
  askError.set(null);
  askOpen.set(true);
}

export async function loadDocQaHistory(docPath: string): Promise<void> {
  const session = authSession();
  if (!session) return;
  try {
    const res = await fetchQaHistory(session.serverUrl, session.token, docPath);
    qaHistory.set(res.entries);
  } catch {
    qaHistory.set([]);
  }
}

export function stopAskStream(): void {
  if (activeAbort) {
    activeAbort.abort();
    activeAbort = null;
  }
  askStreaming.set(false);
}

export async function sendAskQuestion(rawQuestion: string): Promise<void> {
  const session = authSession();
  const docPath = currentDocPath();
  const question = rawQuestion.trim();
  if (!session || session.readOnly || !session.features.ai || !docPath || !question) {
    return;
  }

  stopAskStream();
  const controller = new AbortController();
  activeAbort = controller;

  const ctx = askContext();
  const history: AskHistoryMessage[] = [];
  for (const turn of askTurns().slice(-5)) {
    history.push({ role: "user", content: turn.question });
    history.push({ role: "assistant", content: turn.answer });
  }

  const surroundingText =
    ctx.surroundingText ??
    (ctx.targetType === "document"
      ? docRawText().slice(0, 18000)
      : ctx.quote ?? "");

  askStreaming.set(true);
  askStreamingQuestion.set(question);
  askStreamingAnswer.set("");
  askError.set(null);

  try {
    const { fullAnswer } = await streamAiAsk(
      session.serverUrl,
      session.token,
      {
        docPath,
        targetType: ctx.targetType,
        quote: ctx.quote,
        surroundingText,
        sectionTitle: ctx.sectionTitle,
        blockAnchor: ctx.blockAnchor,
        startOffset: ctx.startOffset,
        endOffset: ctx.endOffset,
        assetKey: ctx.assetKey,
        imageKey: ctx.imageKey,
        imageDataUrl: ctx.imageDataUrl,
        mermaidSource: ctx.mermaidSource,
        question,
        history,
      },
      {
        onDelta: (delta) => {
          askStreamingAnswer.update((prev) => prev + delta);
        },
      },
      controller.signal,
    );

    if (!controller.signal.aborted && fullAnswer.trim()) {
      askTurns.update((prev) => [...prev, { question, answer: fullAnswer }]);
      askStreamingAnswer.set("");
      askStreamingQuestion.set("");
    }
  } catch (err) {
    if (!controller.signal.aborted) {
      askError.set(err instanceof Error ? err.message : "AI 伴读请求失败");
    }
  } finally {
    if (activeAbort === controller) {
      activeAbort = null;
      askStreaming.set(false);
    }
  }
}

export async function saveTurnToQaHistory(turn: AskTurn): Promise<void> {
  const session = authSession();
  const docPath = currentDocPath();
  if (!session || session.readOnly || !docPath) return;

  const ctx = askContext();
  const targetType: AnnotationTargetType =
    ctx.targetType === "image" ||
    ctx.targetType === "mermaid" ||
    ctx.targetType === "pdf_page"
      ? ctx.targetType
      : "text";

  const res = await createQaEntry(session.serverUrl, session.token, {
    docPath,
    targetType,
    blockAnchor: ctx.blockAnchor ?? "",
    startOffset: ctx.startOffset ?? 0,
    endOffset: ctx.endOffset ?? 0,
    quote: ctx.quote ?? "",
    assetKey: ctx.assetKey ?? "",
    question: turn.question,
    answer: turn.answer,
  });
  qaHistory.update((prev) => [res.entry, ...prev]);
}

export async function removeQaHistoryItem(id: string): Promise<void> {
  const session = authSession();
  if (!session || session.readOnly) return;
  await deleteQaEntry(session.serverUrl, session.token, id);
  qaHistory.update((prev) => prev.filter((e) => e.id !== id));
}

export function resetAskState(): void {
  stopAskStream();
  askContext.set({ targetType: "document" });
  askTurns.set([]);
  askStreamingAnswer.set("");
  askStreamingQuestion.set("");
  askError.set(null);
  qaHistory.set([]);
}
