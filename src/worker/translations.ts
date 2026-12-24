import type { Hono } from 'hono';
import OpenAI from 'openai';
import { isValidKey } from '../shared/path';
import {
  BACKGROUND_JOB_ACTIVE_CODE,
  hashTranslationSource,
  MAX_TRANSLATE_BATCH_CHARS,
  MAX_TRANSLATE_BATCH_ITEMS,
  MAX_TRANSLATE_ITEM_CHARS,
  normalizeTranslationSource,
  TRANSLATION_PROMPT_VERSION,
  TRANSLATION_TARGET_LANG,
  type TranslateBatchResponse,
  type TranslationSegmentKind,
} from '../shared/translation';
import { isAiConfigured, resolveChatBaseUrl } from './ai';
import { requireOwner } from './auth';
import {
  clearDocTranslationJobsAndCache,
  getActiveTranslationJob,
  registerTranslationJobRoutes,
} from './translation-jobs';

export const VALID_TRANSLATION_KINDS: ReadonlySet<string> = new Set([
  'heading',
  'paragraph',
  'list',
  'quote',
  'table',
  'caption',
]);
const MAX_CACHED_ROWS = 2000;
const HASH_LOOKUP_CHUNK_SIZE = 80;

const SYSTEM_PROMPT = [
  '你是技术文档翻译专家。请将输入 JSON 数组中的外文（英文/日文/韩文等）技术文档片段翻译为自然、准确、流畅的简体中文。',
  '规则：',
  '1. 保留常见英文技术专有名词与缩写（如 API、Worker、React、DOM、HTTP、SQLite、TypeScript、Markdown 等）。',
  '2. 必须原样保留所有双花括号占位符（如 {{C0}}、{{M1}}）及其精确编号，不得翻译、删改或拆开。',
  '3. 仅返回严格合法的 JSON 对象，格式为 {"translations":[{"id":"<输入id>","text":"<简体中文译文>"}]}，不要输出任何额外解释或前后缀。',
].join('\n');

export interface ValidatedTranslationItem {
  hash: string;
  text: string;
  kind: TranslationSegmentKind;
}

interface ValidatedBatch {
  docPath: string;
  targetLang: 'zh';
  items: ValidatedTranslationItem[];
}

export function allowedOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  return origin !== null && origin === new URL(request.url).origin;
}

function validateBatchInput(input: unknown): { ok: true; value: ValidatedBatch } | { ok: false; error: string } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: '请求体格式错误' };
  }
  const record = input as Record<string, unknown>;
  const docPath = typeof record.docPath === 'string' ? record.docPath : '';
  if (!isValidKey(docPath)) return { ok: false, error: '非法文件路径' };

  const targetLang = record.targetLang === undefined ? TRANSLATION_TARGET_LANG : record.targetLang;
  if (targetLang !== TRANSLATION_TARGET_LANG) return { ok: false, error: '当前仅支持英译中（zh）' };

  if (!Array.isArray(record.items) || record.items.length === 0 || record.items.length > MAX_TRANSLATE_BATCH_ITEMS) {
    return { ok: false, error: `单批翻译条数需在 1–${MAX_TRANSLATE_BATCH_ITEMS} 条之间` };
  }

  const deduped = new Map<string, ValidatedTranslationItem>();
  let totalChars = 0;

  for (const raw of record.items) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { ok: false, error: '翻译条目格式错误' };
    }
    const entry = raw as Record<string, unknown>;
    if (typeof entry.text !== 'string') return { ok: false, error: '翻译正文格式错误' };
    const normalized = normalizeTranslationSource(entry.text);
    if (!normalized || normalized.length > MAX_TRANSLATE_ITEM_CHARS) {
      return { ok: false, error: `单段正文需在 1–${MAX_TRANSLATE_ITEM_CHARS} 字之间` };
    }
    const kind =
      typeof entry.kind === 'string' && VALID_TRANSLATION_KINDS.has(entry.kind)
        ? (entry.kind as TranslationSegmentKind)
        : 'paragraph';
    const hash = hashTranslationSource(normalized);
    if (deduped.has(hash)) continue;
    totalChars += normalized.length;
    if (totalChars > MAX_TRANSLATE_BATCH_CHARS) {
      return { ok: false, error: `单批总字数超过上限（${MAX_TRANSLATE_BATCH_CHARS} 字）` };
    }
    deduped.set(hash, { hash, text: normalized, kind });
  }

  if (deduped.size === 0) return { ok: false, error: '缺少可翻译内容' };
  return { ok: true, value: { docPath, targetLang: 'zh', items: Array.from(deduped.values()) } };
}

const PLACEHOLDER_TOKEN_RE = /\{\{[CM]\d+\}\}/g;

function extractPlaceholderSignature(text: string): string {
  const matches = text.match(PLACEHOLDER_TOKEN_RE);
  if (!matches || matches.length === 0) return '';
  return [...matches].sort().join('|');
}

function parseJsonPayload(raw: string): unknown {
  const trimmed = raw.trim();
  const fenceRe = /```(?:json)?\s*([\s\S]*?)\s*```/gi;
  let match: RegExpExecArray | null = fenceRe.exec(trimmed);
  while (match) {
    const candidate = (match[1] ?? '').trim();
    if (candidate) {
      try {
        return JSON.parse(candidate);
      } catch {
        // try next fenced block
      }
    }
    match = fenceRe.exec(trimmed);
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start < 0 || end <= start) return null;
    try {
      return JSON.parse(trimmed.slice(start, end + 1));
    } catch {
      return null;
    }
  }
}

export function parseUpstreamTranslations(raw: string, sourceById: Map<string, string>): Map<string, string> {
  const result = new Map<string, string>();
  const parsed = parseJsonPayload(raw);
  if (!parsed || typeof parsed !== 'object') return result;
  const list = (parsed as { translations?: unknown }).translations;
  if (!Array.isArray(list)) return result;

  const seenIds = new Set<string>();
  const duplicateIds = new Set<string>();

  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const id = (item as { id?: unknown }).id;
    const text = (item as { text?: unknown }).text;
    if (typeof id !== 'string') continue;
    const sourceText = sourceById.get(id);
    if (sourceText === undefined) continue;

    if (seenIds.has(id)) {
      duplicateIds.add(id);
      result.delete(id);
      continue;
    }
    seenIds.add(id);
    if (duplicateIds.has(id)) continue;

    if (typeof text !== 'string') continue;
    const cleanText = text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
    if (!cleanText) continue;
    if (extractPlaceholderSignature(cleanText) !== extractPlaceholderSignature(sourceText)) continue;
    result.set(id, cleanText);
  }
  return result;
}

export function mapUpstreamError(error: unknown): { message: string; status: number; retryable: boolean } {
  if (error instanceof OpenAI.APIConnectionTimeoutError) {
    return { message: 'AI 翻译请求超时，请稍后重试', status: 502, retryable: true };
  }
  if (error instanceof OpenAI.APIUserAbortError) {
    const causeName = (error as { cause?: { name?: string } | null }).cause?.name;
    if (causeName === 'TimeoutError') {
      return { message: 'AI 翻译请求超时，请稍后重试', status: 502, retryable: true };
    }
    return { message: '翻译已取消', status: 499, retryable: false };
  }
  if (error instanceof OpenAI.APIError) {
    const status = error.status;
    if (status === undefined || status === null) {
      return { message: '无法连接 AI 翻译服务', status: 502, retryable: true };
    }
    if (status === 401 || status === 403) {
      return { message: 'AI 服务鉴权失败，请检查 Worker Secret AI_API_KEY', status: 502, retryable: false };
    }
    if (status === 400 || status === 404 || status === 422) {
      return { message: `AI 翻译服务返回错误（${status}）`, status: 502, retryable: false };
    }
    if (status === 429) {
      return { message: 'AI 翻译请求过于频繁，请稍后重试', status: 502, retryable: true };
    }
    return { message: `AI 翻译服务返回错误（${status}）`, status: 502, retryable: status === 408 || status >= 500 };
  }
  const name = (error as { name?: string } | null)?.name;
  if (name === 'TimeoutError') return { message: 'AI 翻译请求超时，请稍后重试', status: 502, retryable: true };
  if (name === 'AbortError' || name === 'APIUserAbortError') {
    return { message: '翻译已取消', status: 499, retryable: false };
  }
  return { message: '无法连接 AI 翻译服务', status: 502, retryable: true };
}

export async function callUpstreamTranslate(
  env: Env,
  missing: ValidatedTranslationItem[],
  signal?: AbortSignal,
): Promise<
  | { ok: true; translated: Map<string, string> }
  | { ok: false; message: string; status: number; retryable: boolean }
> {
  const client = new OpenAI({
    apiKey: env.AI_API_KEY ?? '',
    baseURL: resolveChatBaseUrl(env.AI_BASE_URL ?? ''),
    maxRetries: 0,
  });

  let rawContent = '';
  try {
    const completion = await client.chat.completions.create(
      {
        model: env.AI_MODEL ?? '',
        temperature: 0.2,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          {
            role: 'user',
            content: JSON.stringify({
              items: missing.map((item) => ({ id: item.hash, kind: item.kind, text: item.text })),
            }),
          },
        ],
      },
      signal ? { signal } : undefined,
    );
    rawContent = completion.choices?.[0]?.message?.content ?? '';
  } catch (error: unknown) {
    const mapped = mapUpstreamError(error);
    return { ok: false, ...mapped };
  }

  const sourceById = new Map(missing.map((item) => [item.hash, item.text]));
  return { ok: true, translated: parseUpstreamTranslations(rawContent, sourceById) };
}

async function listDocTranslations(
  db: D1Database,
  docPath: string,
  targetLang: string,
  since?: number,
): Promise<{ items: Record<string, string>; serverTime: number }> {
  const res =
    typeof since === 'number' && Number.isFinite(since) && since > 0
      ? await db
          .prepare(
            'SELECT content_hash, translated, updated_at FROM translations WHERE doc_path = ? AND target_lang = ? AND prompt_version = ? AND updated_at >= ? LIMIT ?',
          )
          .bind(docPath, targetLang, TRANSLATION_PROMPT_VERSION, Math.floor(since), MAX_CACHED_ROWS)
          .all<{ content_hash: string; translated: string; updated_at?: number }>()
      : await db
          .prepare(
            'SELECT content_hash, translated, updated_at FROM translations WHERE doc_path = ? AND target_lang = ? AND prompt_version = ? LIMIT ?',
          )
          .bind(docPath, targetLang, TRANSLATION_PROMPT_VERSION, MAX_CACHED_ROWS)
          .all<{ content_hash: string; translated: string; updated_at?: number }>();
  const items: Record<string, string> = {};
  let maxUpdatedAt = 0;
  for (const row of res.results ?? []) {
    items[row.content_hash] = row.translated;
    if (typeof row.updated_at === 'number' && row.updated_at > maxUpdatedAt) {
      maxUpdatedAt = row.updated_at;
    }
  }
  return { items, serverTime: maxUpdatedAt > 0 ? maxUpdatedAt : Date.now() };
}

export async function findCachedHashes(
  db: D1Database,
  docPath: string,
  targetLang: string,
  hashes: string[],
): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  if (hashes.length === 0) return found;
  const unique = Array.from(new Set(hashes));
  for (let start = 0; start < unique.length; start += HASH_LOOKUP_CHUNK_SIZE) {
    const chunk = unique.slice(start, start + HASH_LOOKUP_CHUNK_SIZE);
    const placeholders = chunk.map(() => '?').join(', ');
    const res = await db
      .prepare(
        `SELECT content_hash, translated FROM translations WHERE doc_path = ? AND target_lang = ? AND prompt_version = ? AND content_hash IN (${placeholders})`,
      )
      .bind(docPath, targetLang, TRANSLATION_PROMPT_VERSION, ...chunk)
      .all<{ content_hash: string; translated: string }>();
    for (const row of res.results ?? []) {
      found.set(row.content_hash, row.translated);
    }
  }
  return found;
}

export async function upsertTranslations(
  db: D1Database,
  docPath: string,
  targetLang: string,
  model: string,
  entries: Map<string, string>,
  now: number,
): Promise<void> {
  if (entries.size === 0) return;
  const statements: D1PreparedStatement[] = [];
  for (const [hash, translated] of entries) {
    statements.push(
      db
        .prepare(
          `INSERT INTO translations (doc_path, content_hash, target_lang, prompt_version, translated, model, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(doc_path, content_hash, target_lang, prompt_version)
           DO UPDATE SET translated = excluded.translated, model = excluded.model, updated_at = excluded.updated_at`,
        )
        .bind(docPath, hash, targetLang, TRANSLATION_PROMPT_VERSION, translated, model, now, now),
    );
  }
  if (typeof db.batch === 'function') {
    await db.batch(statements);
  } else {
    for (const stmt of statements) await stmt.run();
  }
}

export function registerTranslationRoutes(app: Hono<{ Bindings: Env }>): void {
  app.get('/api/translations', requireOwner, async (c) => {
    const docPath = c.req.query('path') ?? '';
    if (!isValidKey(docPath)) return c.json({ error: '非法文件路径' }, 400);
    const lang = c.req.query('lang') ?? TRANSLATION_TARGET_LANG;
    if (lang !== TRANSLATION_TARGET_LANG) return c.json({ error: '当前仅支持英译中（zh）' }, 400);
    const rawSince = c.req.query('since');
    const parsedSince = rawSince ? Number(rawSince) : undefined;
    const since = typeof parsedSince === 'number' && Number.isFinite(parsedSince) && parsedSince > 0 ? parsedSince : undefined;
    const { items, serverTime } = await listDocTranslations(c.env.DB, docPath, lang, since);
    return c.json({ items, promptVersion: TRANSLATION_PROMPT_VERSION, serverTime });
  });

  app.post('/api/translations/batch', requireOwner, async (c) => {
    if (!allowedOrigin(c.req.raw)) return c.json({ error: '请求来源无效' }, 403);
    if (!isAiConfigured(c.env)) return c.json({ error: 'AI 服务未配置' }, 503);

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: '请求体格式错误' }, 400);
    }

    const parsed = validateBatchInput(body);
    if (!parsed.ok) return c.json({ error: parsed.error }, 400);
    const { docPath, targetLang, items } = parsed.value;

    const existing = await findCachedHashes(
      c.env.DB,
      docPath,
      targetLang,
      items.map((item) => item.hash),
    );

    const translations: Record<string, string> = {};
    const cached: string[] = [];
    const missing: ValidatedTranslationItem[] = [];

    for (const item of items) {
      const hit = existing.get(item.hash);
      if (hit !== undefined) {
        translations[item.hash] = hit;
        cached.push(item.hash);
      } else {
        missing.push(item);
      }
    }

    if (missing.length === 0) {
      const response: TranslateBatchResponse = { translations, failed: [], cached };
      return c.json(response);
    }

    const activeJob = await getActiveTranslationJob(c.env.DB, docPath, targetLang);
    if (activeJob) {
      return c.json(
        { error: '后台全篇翻译正在进行中', code: BACKGROUND_JOB_ACTIVE_CODE, job: activeJob },
        409,
      );
    }

    const upstream = await callUpstreamTranslate(c.env, missing, c.req.raw.signal);
    if (!upstream.ok) {
      return c.json({ error: upstream.message }, upstream.status as 502);
    }

    const fresh = upstream.translated;
    if (fresh.size > 0) {
      await upsertTranslations(c.env.DB, docPath, targetLang, c.env.AI_MODEL ?? '', fresh, Date.now());
    }

    const failed: string[] = [];
    for (const item of missing) {
      const translated = fresh.get(item.hash);
      if (translated !== undefined) translations[item.hash] = translated;
      else failed.push(item.hash);
    }

    const response: TranslateBatchResponse = { translations, failed, cached };
    return c.json(response);
  });

  app.delete('/api/translations', requireOwner, async (c) => {
    if (!allowedOrigin(c.req.raw)) return c.json({ error: '请求来源无效' }, 403);
    const docPath = c.req.query('path') ?? '';
    if (!isValidKey(docPath)) return c.json({ error: '非法文件路径' }, 400);
    const lang = c.req.query('lang') ?? TRANSLATION_TARGET_LANG;
    if (lang !== TRANSLATION_TARGET_LANG) return c.json({ error: '当前仅支持英译中（zh）' }, 400);
    await clearDocTranslationJobsAndCache(c.env.DB, docPath, lang);
    return c.json({ ok: true });
  });

  registerTranslationJobRoutes(app);
}
