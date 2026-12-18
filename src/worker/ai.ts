import { isValidKey } from '../shared/path';
import type { AskHistoryMessage, AskRequest, AskTargetType } from '../shared/types';

const TARGET_TYPES: ReadonlySet<string> = new Set(['text', 'image', 'mermaid', 'pdf_page']);
const MAX_BODY_CHARS = 6_500_000;
const MAX_QUESTION = 2000;
const MAX_HISTORY = 12;
const MAX_HISTORY_CHARS = 6000;
const MAX_QUOTE = 4000;
const MAX_SURROUNDING = 6000;
const MAX_MERMAID = 20000;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_DATA_URL = 6_000_000;
const IMAGE_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
};
const TEXT_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

const SYSTEM_PROMPT = [
  '你是嵌入在 Any Reader 阅读器里的中文伴读助手，帮助用户理解当前技术文档。',
  '回答必须紧扣用户正在看的原文、图片或图表与提供的上下文，不要编造；信息不足或看不清就明确说明。',
  '回答简洁清晰，保留专业术语，可使用少量 Markdown。',
].join('');

export type AskValidation = { ok: true; value: AskRequest } | { ok: false; error: string };

function cleanText(value: unknown, max: number): string | null {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') return null;
  const cleaned = value.replace(TEXT_CONTROL, '');
  if (cleaned.length > max) return null;
  return cleaned;
}

export function isAiConfigured(env: Env): boolean {
  return Boolean(env.AI_BASE_URL && env.AI_MODEL && env.AI_API_KEY);
}

/** Accepts either a base URL (.../v1) or the full .../chat/completions endpoint. */
export function resolveChatEndpoint(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (/\/chat\/completions$/i.test(trimmed)) return trimmed;
  return `${trimmed}/chat/completions`;
}

export function validateAskInput(input: unknown): AskValidation {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: '请求体格式错误' };
  const record = input as Record<string, unknown>;

  const docPath = typeof record.docPath === 'string' ? record.docPath : '';
  if (!isValidKey(docPath)) return { ok: false, error: '非法文件路径' };

  const rawTarget = record.targetType === undefined ? 'text' : record.targetType;
  if (typeof rawTarget !== 'string' || !TARGET_TYPES.has(rawTarget)) return { ok: false, error: '非法提问目标类型' };
  const targetType = rawTarget as AskTargetType;

  const question = cleanText(record.question, MAX_QUESTION);
  if (question === null || !question.trim()) return { ok: false, error: '问题不能为空或过长' };

  const quote = cleanText(record.quote, MAX_QUOTE);
  if (quote === null) return { ok: false, error: '选中原文过长或格式错误' };
  const surroundingText = cleanText(record.surroundingText, MAX_SURROUNDING);
  if (surroundingText === null) return { ok: false, error: '上下文过长或格式错误' };
  const sectionTitle = cleanText(record.sectionTitle, 200);
  if (sectionTitle === null) return { ok: false, error: '章节标题过长' };
  const rawMermaid = cleanText(record.mermaidSource, MAX_MERMAID);
  if (rawMermaid === null) return { ok: false, error: 'Mermaid 源码过长' };
  const mermaidSource = rawMermaid;

  const imageKeyRaw = record.imageKey;
  let imageKey: string | undefined;
  if (imageKeyRaw !== undefined && imageKeyRaw !== null && imageKeyRaw !== '') {
    if (typeof imageKeyRaw !== 'string' || !isValidKey(imageKeyRaw)) return { ok: false, error: '非法图片路径' };
    imageKey = imageKeyRaw;
  }

  let imageDataUrl: string | undefined;
  if (record.imageDataUrl !== undefined && record.imageDataUrl !== null && record.imageDataUrl !== '') {
    if (typeof record.imageDataUrl !== 'string' || record.imageDataUrl.length > MAX_DATA_URL) {
      return { ok: false, error: '图片数据过大或格式错误' };
    }
    if (!/^data:image\/(?:png|jpe?g|webp|gif);base64,/i.test(record.imageDataUrl)) {
      return { ok: false, error: '不支持的图片格式' };
    }
    imageDataUrl = record.imageDataUrl;
  }

  if (targetType === 'image' && !imageKey && !imageDataUrl) return { ok: false, error: '缺少图片' };
  if (targetType === 'pdf_page' && !imageDataUrl) return { ok: false, error: '缺少 PDF 页图' };
  if (targetType === 'mermaid' && !mermaidSource.trim()) return { ok: false, error: '缺少 Mermaid 源码' };
  if (targetType === 'text' && !quote.trim() && !surroundingText.trim()) {
    return { ok: false, error: '缺少提问上下文' };
  }

  const history: AskHistoryMessage[] = [];
  if (record.history !== undefined) {
    if (!Array.isArray(record.history) || record.history.length > MAX_HISTORY) {
      return { ok: false, error: '历史消息过多或格式错误' };
    }
    for (const item of record.history) {
      if (!item || typeof item !== 'object') return { ok: false, error: '历史消息格式错误' };
      const entry = item as Record<string, unknown>;
      const role = entry.role === 'user' || entry.role === 'assistant' ? entry.role : null;
      const content = cleanText(entry.content, MAX_HISTORY_CHARS);
      if (!role || content === null || !content.trim()) return { ok: false, error: '历史消息格式错误' };
      history.push({ role, content });
    }
  }

  return {
    ok: true,
    value: {
      docPath,
      targetType,
      quote: quote.trim(),
      surroundingText,
      sectionTitle: sectionTitle.trim(),
      blockAnchor: typeof record.blockAnchor === 'string' ? record.blockAnchor.slice(0, 120) : '',
      startOffset: typeof record.startOffset === 'number' ? record.startOffset : 0,
      endOffset: typeof record.endOffset === 'number' ? record.endOffset : 0,
      assetKey: typeof record.assetKey === 'string' ? record.assetKey.slice(0, 1024) : '',
      imageKey,
      imageDataUrl,
      mermaidSource: mermaidSource || undefined,
      question: question.trim(),
      history,
    },
  };
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

interface ResolvedImage {
  dataUrl: string;
}

async function resolveImage(env: Env, input: AskRequest): Promise<ResolvedImage | { error: string; status: number } | null> {
  if (input.imageDataUrl) return { dataUrl: input.imageDataUrl };
  if (!input.imageKey) return null;
  const extension = input.imageKey.slice(input.imageKey.lastIndexOf('.') + 1).toLowerCase();
  const mime = IMAGE_MIME[extension];
  if (!mime) return { error: '图片格式不支持，请压缩为 JPEG 后重试', status: 415 };
  const object = await env.BUCKET.get(input.imageKey);
  if (!object) return { error: '图片不存在', status: 404 };
  if (object.size > MAX_IMAGE_BYTES) return { error: '图片过大（上限 4MB），请压缩后重试', status: 413 };
  const bytes = new Uint8Array(await object.arrayBuffer());
  return { dataUrl: `data:${mime};base64,${bytesToBase64(bytes)}` };
}

function buildContextText(input: AskRequest): string {
  const lines: string[] = [];
  if (input.sectionTitle) lines.push(`章节：${input.sectionTitle}`);
  if (input.targetType === 'text') {
    if (input.quote) lines.push(`用户选中的原文：\n${input.quote}`);
    if (input.surroundingText) lines.push(`所在段落与上下文：\n${input.surroundingText.slice(0, 2000)}`);
  } else if (input.targetType === 'mermaid') {
    lines.push(`用户正在看的 Mermaid 图表源码：\n\`\`\`mermaid\n${(input.mermaidSource ?? '').slice(0, 6000)}\n\`\`\``);
    if (input.quote) lines.push(`图表说明：${input.quote}`);
    if (input.surroundingText) lines.push(`所在上下文：\n${input.surroundingText.slice(0, 1800)}`);
  } else if (input.targetType === 'image') {
    lines.push('用户正在查看文档中的一张图片。');
    if (input.quote) lines.push(`图片说明：${input.quote}`);
    if (input.surroundingText) lines.push(`图片所在上下文：\n${input.surroundingText.slice(0, 1800)}`);
  } else {
    lines.push('用户正在查看 PDF 中的一页图像。');
    if (input.quote) lines.push(`页说明：${input.quote}`);
    if (input.surroundingText) lines.push(`该页文本摘录：\n${input.surroundingText.slice(0, 1800)}`);
  }
  return lines.join('\n\n');
}

export function buildUpstreamMessages(
  input: AskRequest,
  imageDataUrl: string | null,
): Array<{ role: string; content: unknown }> {
  const context = buildContextText(input);
  const system = context ? `${SYSTEM_PROMPT}\n\n【当前上下文】\n${context}` : SYSTEM_PROMPT;
  const messages: Array<{ role: string; content: unknown }> = [{ role: 'system', content: system }];
  for (const item of input.history ?? []) messages.push({ role: item.role, content: item.content });
  if (imageDataUrl) {
    messages.push({
      role: 'user',
      content: [
        { type: 'text', text: input.question },
        { type: 'image_url', image_url: { url: imageDataUrl } },
      ],
    });
  } else {
    messages.push({ role: 'user', content: input.question });
  }
  return messages;
}

const SSE_HEADERS = {
  'Content-Type': 'text/event-stream; charset=utf-8',
  'Cache-Control': 'no-cache, no-transform',
  'Connection': 'keep-alive',
  'X-Accel-Buffering': 'no',
} as const;

function sseEvent(payload: unknown): string {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

function sseTextResponse(content: string): Response {
  return new Response(sseEvent({ delta: content }) + sseEvent({ done: true }), { status: 200, headers: SSE_HEADERS });
}

function errorJson(error: string, status: number): Response {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

function extractErrorMessage(status: number): string {
  if (status === 401 || status === 403) return 'AI 服务鉴权失败，请检查 Worker Secret AI_API_KEY';
  if (status === 429) return 'AI 服务请求过于频繁，请稍后重试';
  return `AI 服务返回错误（${status}）`;
}

/** Proxies one question to an OpenAI-compatible Chat Completions endpoint and normalizes SSE. */
export async function handleAsk(env: Env, input: AskRequest, signal?: AbortSignal): Promise<Response> {
  if (!isAiConfigured(env)) return errorJson('AI 服务未配置', 503);

  const image = await resolveImage(env, input);
  if (image && 'error' in image) return errorJson(image.error, image.status);
  const imageDataUrl = image ? image.dataUrl : null;

  const endpoint = resolveChatEndpoint(env.AI_BASE_URL ?? '');
  let upstream: Response;
  try {
    upstream = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.AI_API_KEY ?? ''}`,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body: JSON.stringify({
        model: env.AI_MODEL,
        stream: true,
        messages: buildUpstreamMessages(input, imageDataUrl),
      }),
      signal,
    });
  } catch (error: unknown) {
    const name = (error as { name?: string } | null)?.name;
    if (name === 'AbortError') return errorJson('已取消', 499);
    return errorJson('无法连接 AI 服务', 502);
  }

  if (!upstream.ok) {
    try {
      await upstream.text();
    } catch {
      // ignore upstream body read errors
    }
    return errorJson(extractErrorMessage(upstream.status), 502);
  }

  const contentType = upstream.headers.get('content-type') ?? '';
  if (!contentType.includes('text/event-stream') || !upstream.body) {
    try {
      const data = (await upstream.json()) as { choices?: Array<{ message?: { content?: string } }> };
      const content = data.choices?.[0]?.message?.content ?? '';
      if (typeof content === 'string' && content) return sseTextResponse(content);
    } catch {
      // fall through to error
    }
    return errorJson('AI 服务返回了无法解析的响应', 502);
  }

  const upstreamBody = upstream.body;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const encoder = new TextEncoder();
      const decoder = new TextDecoder();
      const reader = upstreamBody.getReader();
      let buffer = '';
      const send = (payload: unknown) => {
        controller.enqueue(encoder.encode(sseEvent(payload)));
      };
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let newline = buffer.indexOf('\n');
          while (newline >= 0) {
            const line = buffer.slice(0, newline).trim();
            buffer = buffer.slice(newline + 1);
            newline = buffer.indexOf('\n');
            if (!line.startsWith('data:')) continue;
            const raw = line.slice(5).trim();
            if (!raw || raw === '[DONE]') continue;
            try {
              const parsed = JSON.parse(raw) as {
                choices?: Array<{ delta?: { content?: unknown }; message?: { content?: unknown } }>;
                error?: unknown;
              };
              if (parsed.error) {
                send({ error: 'AI 服务返回错误' });
                continue;
              }
              const delta = parsed.choices?.[0]?.delta?.content ?? parsed.choices?.[0]?.message?.content;
              if (typeof delta === 'string' && delta) send({ delta });
            } catch {
              // ignore malformed upstream chunks
            }
          }
        }
        send({ done: true });
      } catch {
        // client disconnected or upstream read error; close quietly
      } finally {
        try {
          await reader.cancel();
        } catch {
          // ignore
        }
        try {
          controller.close();
        } catch {
          // ignore
        }
      }
    },
    cancel() {
      void upstreamBody.cancel();
    },
  });

  return new Response(stream, { status: 200, headers: SSE_HEADERS });
}

export { MAX_BODY_CHARS };
