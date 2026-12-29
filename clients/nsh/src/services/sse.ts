import type { AskRequest } from "../../../../src/shared/types";
import { HttpError } from "./http";

export interface SseAskCallbacks {
  onDelta: (delta: string) => void;
  onDone?: () => void;
  onError?: (message: string) => void;
}

/** Parses SSE `data: {...}\n\n` frames incrementally from a text buffer. */
export function consumeSseBuffer(
  buffer: string,
  callbacks: SseAskCallbacks,
): { rest: string; finished: boolean; error: string | null } {
  const normalized = buffer.replace(/\r\n/g, "\n");
  const blocks = normalized.split("\n\n");
  const rest = blocks.pop() ?? "";
  let finished = false;
  let error: string | null = null;

  for (const block of blocks) {
    const dataLines: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) continue;
    const raw = dataLines.join("\n").trim();
    if (!raw || raw === "[DONE]") {
      finished = true;
      continue;
    }
    try {
      const payload = JSON.parse(raw) as {
        delta?: unknown;
        done?: unknown;
        error?: unknown;
      };
      if (typeof payload.delta === "string" && payload.delta) {
        callbacks.onDelta(payload.delta);
      }
      if (typeof payload.error === "string" && payload.error) {
        error = payload.error;
        callbacks.onError?.(payload.error);
      }
      if (payload.done === true) {
        finished = true;
      }
    } catch {
      // ignore malformed frame
    }
  }

  return { rest, finished, error };
}

/**
 * Streams an AI Ask response from `POST /api/ai/ask` using Bearer authentication.
 * Supports incremental ReadableStream chunks as well as buffered text responses.
 */
export async function streamAiAsk(
  serverUrl: string,
  token: string,
  payload: AskRequest,
  callbacks: SseAskCallbacks,
  signal?: AbortSignal,
): Promise<{ fullAnswer: string }> {
  let response: Response;
  try {
    response = await fetch(`${serverUrl}/api/ai/ask`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      body: JSON.stringify(payload),
      signal,
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    const detail =
      err instanceof Error && err.message ? `（${err.message}）` : "";
    throw new HttpError(0, `AI 请求失败：无法连接服务器${detail}`, true);
  }

  if (!response.ok) {
    let msg = `AI 请求失败（HTTP ${response.status}）`;
    try {
      const data = (await response.json()) as { error?: string };
      if (typeof data.error === "string" && data.error) msg = data.error;
    } catch {
      // ignore
    }
    throw new HttpError(response.status, msg, false);
  }

  let fullAnswer = "";
  const wrapped: SseAskCallbacks = {
    onDelta: (delta) => {
      fullAnswer += delta;
      callbacks.onDelta(delta);
    },
    onError: callbacks.onError,
  };

  let buffer = "";
  let streamError: string | null = null;

  if (response.body && typeof response.body.getReader === "function") {
    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8");
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const consumed = consumeSseBuffer(buffer, wrapped);
        buffer = consumed.rest;
        if (consumed.error) streamError = consumed.error;
      }
      buffer += decoder.decode();
    } finally {
      try {
        reader.releaseLock();
      } catch {
        // ignore
      }
    }
  } else {
    buffer = await response.text();
  }

  if (buffer.trim()) {
    const consumed = consumeSseBuffer(`${buffer}\n\n`, wrapped);
    if (consumed.error) streamError = consumed.error;
  }

  if (streamError) {
    throw new HttpError(502, streamError, false);
  }

  callbacks.onDone?.();
  return { fullAnswer };
}
