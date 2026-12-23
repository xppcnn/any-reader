import type { Hono } from 'hono';
import { isValidKey } from '../shared/path';
import {
  hashTranslationSource,
  JOB_BATCH_MAX_CHARS,
  JOB_BATCH_MAX_ITEMS,
  MAX_TRANSLATE_ITEM_CHARS,
  MAX_TRANSLATION_JOB_BODY_BYTES,
  MAX_TRANSLATION_JOB_ITEMS,
  normalizeTranslationSource,
  TRANSLATION_PROMPT_VERSION,
  TRANSLATION_TARGET_LANG,
  type CreateTranslationJobResponse,
  type TranslationJobGetResponse,
  type TranslationJobStatus,
  type TranslationJobSummary,
  type TranslationSegmentKind,
} from '../shared/translation';
import { isAiConfigured } from './ai';
import { requireOwner } from './auth';
import {
  allowedOrigin,
  callUpstreamTranslate,
  findCachedHashes,
  upsertTranslations,
  VALID_TRANSLATION_KINDS,
  type ValidatedTranslationItem,
} from './translations';

export const TRANSLATIONS_QUEUE_NAME = 'any-reader-translations';

export interface TranslationQueueMessage {
  jobId: string;
  version: number;
}

export interface ProcessTranslationJobResult {
  retryDelaySeconds: number | null;
}

interface TranslationJobRow {
  id: string;
  doc_path: string;
  target_lang: 'zh';
  prompt_version: number;
  status: TranslationJobStatus;
  version: number;
  lease_until: number;
  total_count: number;
  done_count: number;
  failed_count: number;
  next_index: number;
  attempts: number;
  error: string;
  items_json: string;
  created_at: number;
  updated_at: number;
}

const JOB_ID_RE = /^[a-z0-9-]{8,64}$/;
const LEASE_MS = 2 * 60_000;
const UPSTREAM_TIMEOUT_MS = 45_000;
const MAX_BATCH_ATTEMPTS = 4;
const RETRY_DELAYS_SEC = [15, 30, 60] as const;
const RELAY_DELAY_SEC = 1;
const CACHE_LOOKAHEAD = 40;
const STALE_QUEUED_MS = 90_000;
const TERMINAL_VISIBLE_MS = 24 * 60 * 60_000;
const TERMINAL_RETENTION_MS = 30 * 24 * 60 * 60_000;

function isNoSuchTableError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? '');
  return /no such table/i.test(msg);
}

function isUniqueConstraintError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? '');
  return /unique constraint/i.test(msg);
}

function toSummary(row: TranslationJobRow): TranslationJobSummary {
  return {
    id: row.id,
    docPath: row.doc_path,
    targetLang: row.target_lang,
    status: row.status,
    totalCount: row.total_count,
    doneCount: row.done_count,
    failedCount: row.failed_count,
    error: row.error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function getActiveTranslationJob(
  db: D1Database,
  docPath: string,
  targetLang: string,
): Promise<TranslationJobSummary | null> {
  try {
    const row = await db
      .prepare(
        `SELECT * FROM translation_jobs
         WHERE doc_path = ? AND target_lang = ? AND prompt_version = ?
           AND status IN ('queued', 'running')
         ORDER BY updated_at DESC
         LIMIT 1`,
      )
      .bind(docPath, targetLang, TRANSLATION_PROMPT_VERSION)
      .first<TranslationJobRow>();
    return row ? toSummary(row) : null;
  } catch (error) {
    if (isNoSuchTableError(error)) return null;
    throw error;
  }
}

export async function getLatestVisibleTranslationJob(
  db: D1Database,
  docPath: string,
  targetLang: string,
  now = Date.now(),
): Promise<TranslationJobSummary | null> {
  const active = await getActiveTranslationJob(db, docPath, targetLang);
  if (active) return active;

  try {
    const cutoff = now - TERMINAL_VISIBLE_MS;
    const row = await db
      .prepare(
        `SELECT * FROM translation_jobs
         WHERE doc_path = ? AND target_lang = ? AND prompt_version = ?
           AND updated_at >= ?
         ORDER BY updated_at DESC, created_at DESC
         LIMIT 1`,
      )
      .bind(docPath, targetLang, TRANSLATION_PROMPT_VERSION, cutoff)
      .first<TranslationJobRow>();
    return row ? toSummary(row) : null;
  } catch (error) {
    if (isNoSuchTableError(error)) return null;
    throw error;
  }
}

export async function clearDocTranslationJobsAndCache(
  db: D1Database,
  docPath: string,
  targetLang: string,
): Promise<void> {
  const deleteCacheStmt = db
    .prepare('DELETE FROM translations WHERE doc_path = ? AND target_lang = ?')
    .bind(docPath, targetLang);

  try {
    const deleteJobsStmt = db
      .prepare('DELETE FROM translation_jobs WHERE doc_path = ? AND target_lang = ?')
      .bind(docPath, targetLang);
    if (typeof db.batch === 'function') {
      await db.batch([deleteJobsStmt, deleteCacheStmt]);
    } else {
      await deleteJobsStmt.run();
      await deleteCacheStmt.run();
    }
  } catch (error) {
    if (isNoSuchTableError(error)) {
      await deleteCacheStmt.run();
      return;
    }
    throw error;
  }
}

function validateCreateJobInput(
  input: unknown,
): { ok: true; value: { docPath: string; targetLang: 'zh'; items: ValidatedTranslationItem[] } } | { ok: false; error: string } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: '请求体格式错误' };
  }
  const record = input as Record<string, unknown>;
  const docPath = typeof record.docPath === 'string' ? record.docPath : '';
  if (!isValidKey(docPath)) return { ok: false, error: '非法文件路径' };

  const targetLang = record.targetLang === undefined ? TRANSLATION_TARGET_LANG : record.targetLang;
  if (targetLang !== TRANSLATION_TARGET_LANG) return { ok: false, error: '当前仅支持英译中（zh）' };

  if (
    !Array.isArray(record.items) ||
    record.items.length === 0 ||
    record.items.length > MAX_TRANSLATION_JOB_ITEMS
  ) {
    return { ok: false, error: `后台翻译段落数需在 1–${MAX_TRANSLATION_JOB_ITEMS} 段之间` };
  }

  const deduped = new Map<string, ValidatedTranslationItem>();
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
    const kind: TranslationSegmentKind =
      typeof entry.kind === 'string' && VALID_TRANSLATION_KINDS.has(entry.kind)
        ? (entry.kind as TranslationSegmentKind)
        : 'paragraph';
    const hash = hashTranslationSource(normalized);
    if (deduped.has(hash)) continue;
    deduped.set(hash, { hash, text: normalized, kind });
  }

  if (deduped.size === 0) return { ok: false, error: '缺少可翻译内容' };
  return { ok: true, value: { docPath, targetLang: 'zh', items: Array.from(deduped.values()) } };
}

export function registerTranslationJobRoutes(app: Hono<{ Bindings: Env }>): void {
  app.get('/api/translations/job', requireOwner, async (c) => {
    const docPath = c.req.query('path') ?? '';
    if (!isValidKey(docPath)) return c.json({ error: '非法文件路径' }, 400);
    const lang = c.req.query('lang') ?? TRANSLATION_TARGET_LANG;
    if (lang !== TRANSLATION_TARGET_LANG) return c.json({ error: '当前仅支持英译中（zh）' }, 400);

    const job = await getLatestVisibleTranslationJob(c.env.DB, docPath, lang);
    const response: TranslationJobGetResponse = { job };
    return c.json(response);
  });

  app.post('/api/translations/jobs', requireOwner, async (c) => {
    if (!allowedOrigin(c.req.raw)) return c.json({ error: '请求来源无效' }, 403);
    if (!isAiConfigured(c.env)) return c.json({ error: 'AI 服务未配置' }, 503);
    if (!c.env.TRANSLATIONS_QUEUE) return c.json({ error: '后台翻译队列未配置' }, 503);

    const rawText = await c.req.text();
    if (new TextEncoder().encode(rawText).byteLength > MAX_TRANSLATION_JOB_BODY_BYTES) {
      return c.json({ error: '请求体过大（上限 512 KB）' }, 413);
    }

    let body: unknown;
    try {
      body = JSON.parse(rawText);
    } catch {
      return c.json({ error: '请求体格式错误' }, 400);
    }

    const parsed = validateCreateJobInput(body);
    if (!parsed.ok) return c.json({ error: parsed.error }, 400);
    const { docPath, targetLang, items } = parsed.value;

    const existingActive = await getActiveTranslationJob(c.env.DB, docPath, targetLang);
    if (existingActive) {
      const response: CreateTranslationJobResponse = {
        job: existingActive,
        created: false,
        alreadyCached: false,
      };
      return c.json(response, 200);
    }

    const cached = await findCachedHashes(
      c.env.DB,
      docPath,
      targetLang,
      items.map((item) => item.hash),
    );
    const missing = items.filter((item) => !cached.has(item.hash));
    if (missing.length === 0) {
      const response: CreateTranslationJobResponse = {
        job: null,
        created: false,
        alreadyCached: true,
      };
      return c.json(response, 200);
    }

    const now = Date.now();
    const id = `${now.toString(36)}-${crypto.randomUUID().slice(0, 8)}`;
    const itemsJson = JSON.stringify(missing);

    try {
      await c.env.DB.prepare(
        `INSERT INTO translation_jobs (
           id, doc_path, target_lang, prompt_version, status, version, lease_until,
           total_count, done_count, failed_count, next_index, attempts, error, items_json,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, 'queued', 1, 0, ?, 0, 0, 0, 0, '', ?, ?, ?)`,
      )
        .bind(id, docPath, targetLang, TRANSLATION_PROMPT_VERSION, missing.length, itemsJson, now, now)
        .run();
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        const concurrent = await getActiveTranslationJob(c.env.DB, docPath, targetLang);
        if (concurrent) {
          const response: CreateTranslationJobResponse = {
            job: concurrent,
            created: false,
            alreadyCached: false,
          };
          return c.json(response, 200);
        }
      }
      throw error;
    }

    const job: TranslationJobSummary = {
      id,
      docPath,
      targetLang,
      status: 'queued',
      totalCount: missing.length,
      doneCount: 0,
      failedCount: 0,
      error: '',
      createdAt: now,
      updatedAt: now,
    };

    try {
      await c.env.TRANSLATIONS_QUEUE.send({ jobId: id, version: 1 });
    } catch {
      // D1 row is durable; Cron sweepTranslationJobs will redeliver.
    }

    const response: CreateTranslationJobResponse = {
      job,
      created: true,
      alreadyCached: false,
    };
    return c.json(response, 201);
  });

  app.delete('/api/translations/jobs/:id', requireOwner, async (c) => {
    if (!allowedOrigin(c.req.raw)) return c.json({ error: '请求来源无效' }, 403);
    const id = c.req.param('id');
    if (!JOB_ID_RE.test(id)) return c.json({ error: '非法任务 ID' }, 400);

    const now = Date.now();
    const cancelled = await c.env.DB.prepare(
      `UPDATE translation_jobs
       SET status = 'cancelled', version = version + 1, lease_until = 0, items_json = '[]', updated_at = ?
       WHERE id = ? AND status IN ('queued', 'running')
       RETURNING *`,
    )
      .bind(now, id)
      .first<TranslationJobRow>();

    if (cancelled) {
      const response: TranslationJobGetResponse = { job: toSummary(cancelled) };
      return c.json(response, 200);
    }

    const existing = await c.env.DB.prepare('SELECT * FROM translation_jobs WHERE id = ?')
      .bind(id)
      .first<TranslationJobRow>();
    if (!existing) return c.json({ error: '后台任务不存在' }, 404);

    const response: TranslationJobGetResponse = { job: toSummary(existing) };
    return c.json(response, 200);
  });
}

function parseJobItems(raw: string): ValidatedTranslationItem[] | null {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return null;
    const out: ValidatedTranslationItem[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') return null;
      const rec = item as Record<string, unknown>;
      if (typeof rec.hash !== 'string' || typeof rec.text !== 'string' || typeof rec.kind !== 'string') {
        return null;
      }
      out.push({
        hash: rec.hash,
        text: rec.text,
        kind: (VALID_TRANSLATION_KINDS.has(rec.kind) ? rec.kind : 'paragraph') as TranslationSegmentKind,
      });
    }
    return out;
  } catch {
    return null;
  }
}

export async function processTranslationJob(
  env: Env,
  message: TranslationQueueMessage,
): Promise<ProcessTranslationJobResult> {
  if (!message || typeof message.jobId !== 'string' || typeof message.version !== 'number') {
    return { retryDelaySeconds: null };
  }

  const now = Date.now();
  const claimed = await env.DB.prepare(
    `UPDATE translation_jobs
     SET status = 'running',
         version = CASE WHEN status = 'running' THEN version + 1 ELSE version END,
         lease_until = ?,
         updated_at = ?
     WHERE id = ? AND version = ?
       AND (status = 'queued' OR (status = 'running' AND lease_until < ?))
     RETURNING *`,
  )
    .bind(now + LEASE_MS, now, message.jobId, message.version, now)
    .first<TranslationJobRow>();

  if (!claimed) {
    return { retryDelaySeconds: null };
  }

  const items = parseJobItems(claimed.items_json);
  if (!items) {
    await env.DB.prepare(
      `UPDATE translation_jobs
       SET status = 'failed', error = '任务数据异常', items_json = '[]', lease_until = 0, updated_at = ?
       WHERE id = ? AND version = ? AND status = 'running'`,
    )
      .bind(Date.now(), claimed.id, claimed.version)
      .run();
    return { retryDelaySeconds: null };
  }

  // Scan from next_index, skipping any already-cached hashes in D1, and collect 1 batch (<=6 items / <=2400 chars).
  let cursor = Math.max(0, Math.min(claimed.next_index, items.length));
  let skippedBeforeBatch = 0;
  let skippedInsideBatch = 0;
  let batchStartCursor = cursor;
  const batch: ValidatedTranslationItem[] = [];
  let batchChars = 0;

  while (cursor < items.length && batch.length < JOB_BATCH_MAX_ITEMS) {
    const windowEnd = Math.min(items.length, cursor + CACHE_LOOKAHEAD);
    const slice = items.slice(cursor, windowEnd);
    const cached = await findCachedHashes(
      env.DB,
      claimed.doc_path,
      claimed.target_lang,
      slice.map((item) => item.hash),
    );

    let stoppedByCharBudget = false;
    for (let i = 0; i < slice.length; i += 1) {
      const item = slice[i]!;
      if (cached.has(item.hash)) {
        if (batch.length === 0) {
          skippedBeforeBatch += 1;
          cursor += 1;
          batchStartCursor = cursor;
        } else {
          skippedInsideBatch += 1;
          cursor += 1;
        }
        continue;
      }

      if (batch.length >= JOB_BATCH_MAX_ITEMS) {
        stoppedByCharBudget = true;
        break;
      }
      if (batch.length > 0 && batchChars + item.text.length > JOB_BATCH_MAX_CHARS) {
        stoppedByCharBudget = true;
        break;
      }

      if (batch.length === 0) {
        batchStartCursor = cursor;
      }
      batch.push(item);
      batchChars += item.text.length;
      cursor += 1;
    }

    if (stoppedByCharBudget) break;
  }

  const batchEndCursor = cursor;

  // All remaining items were already cached in D1.
  if (batch.length === 0) {
    const finalStatus: TranslationJobStatus = claimed.failed_count > 0 ? 'partial' : 'done';
    const nextDone = Math.min(claimed.total_count, claimed.done_count + skippedBeforeBatch);
    await env.DB.prepare(
      `UPDATE translation_jobs
       SET status = ?, next_index = ?, done_count = ?, attempts = 0, error = '', items_json = '[]', lease_until = 0, updated_at = ?
       WHERE id = ? AND version = ? AND status = 'running'`,
    )
      .bind(finalStatus, items.length, nextDone, Date.now(), claimed.id, claimed.version)
      .run();
    return { retryDelaySeconds: null };
  }

  if (!isAiConfigured(env)) {
    await env.DB.prepare(
      `UPDATE translation_jobs
       SET status = 'failed', next_index = ?, done_count = ?, error = 'AI 服务未配置', items_json = '[]', lease_until = 0, updated_at = ?
       WHERE id = ? AND version = ? AND status = 'running'`,
    )
      .bind(batchStartCursor, claimed.done_count + skippedBeforeBatch, Date.now(), claimed.id, claimed.version)
      .run();
    return { retryDelaySeconds: null };
  }

  const upstream = await callUpstreamTranslate(env, batch, AbortSignal.timeout(UPSTREAM_TIMEOUT_MS));

  if (!upstream.ok) {
    const nextAttempts = claimed.attempts + 1;
    const terminal = !upstream.retryable || nextAttempts >= MAX_BATCH_ATTEMPTS;
    const progressDone = claimed.done_count + skippedBeforeBatch;

    if (terminal) {
      await env.DB.prepare(
        `UPDATE translation_jobs
         SET status = 'failed', next_index = ?, done_count = ?, attempts = ?, error = ?, items_json = '[]', lease_until = 0, updated_at = ?
         WHERE id = ? AND version = ? AND status = 'running'`,
      )
        .bind(batchStartCursor, progressDone, nextAttempts, upstream.message, Date.now(), claimed.id, claimed.version)
        .run();
      return { retryDelaySeconds: null };
    }

    const requeued = await env.DB.prepare(
      `UPDATE translation_jobs
       SET status = 'queued', next_index = ?, done_count = ?, attempts = ?, error = ?, lease_until = 0, updated_at = ?
       WHERE id = ? AND version = ? AND status = 'running'`,
    )
      .bind(batchStartCursor, progressDone, nextAttempts, upstream.message, Date.now(), claimed.id, claimed.version)
      .run();
    if ((requeued.meta?.changes ?? 0) === 0) {
      return { retryDelaySeconds: null };
    }
    const delay = RETRY_DELAYS_SEC[Math.min(nextAttempts - 1, RETRY_DELAYS_SEC.length - 1)]!;
    return { retryDelaySeconds: delay };
  }

  // Re-check job status and version right before writing translations so cancelled/deleted/reclaimed jobs never write stale rows.
  const verify = await env.DB.prepare('SELECT status, version FROM translation_jobs WHERE id = ?')
    .bind(claimed.id)
    .first<{ status: TranslationJobStatus; version: number }>();
  if (!verify || verify.version !== claimed.version || verify.status !== 'running') {
    return { retryDelaySeconds: null };
  }

  const writeNow = Date.now();
  if (upstream.translated.size > 0) {
    await upsertTranslations(
      env.DB,
      claimed.doc_path,
      claimed.target_lang,
      env.AI_MODEL ?? '',
      upstream.translated,
      writeNow,
    );
  }

  const batchDone = upstream.translated.size;
  const batchFailed = batch.length - batchDone;
  const nextDone = claimed.done_count + skippedBeforeBatch + skippedInsideBatch + batchDone;
  const nextFailed = claimed.failed_count + batchFailed;
  const hasMore = batchEndCursor < items.length;

  if (hasMore) {
    const updateRes = await env.DB.prepare(
      `UPDATE translation_jobs
       SET status = 'queued', next_index = ?, done_count = ?, failed_count = ?, attempts = 0, error = '', lease_until = 0, updated_at = ?
       WHERE id = ? AND version = ? AND status = 'running'`,
    )
      .bind(batchEndCursor, nextDone, nextFailed, writeNow, claimed.id, claimed.version)
      .run();

    if ((updateRes.meta?.changes ?? 0) > 0 && env.TRANSLATIONS_QUEUE) {
      try {
        await env.TRANSLATIONS_QUEUE.send(
          { jobId: claimed.id, version: claimed.version },
          { delaySeconds: RELAY_DELAY_SEC },
        );
      } catch {
        // Durable queued state in D1; Cron sweeper will redeliver.
      }
    }
    return { retryDelaySeconds: null };
  }

  const finalStatus: TranslationJobStatus = nextFailed > 0 ? 'partial' : 'done';
  await env.DB.prepare(
    `UPDATE translation_jobs
     SET status = ?, next_index = ?, done_count = ?, failed_count = ?, attempts = 0, error = '', items_json = '[]', lease_until = 0, updated_at = ?
     WHERE id = ? AND version = ? AND status = 'running'`,
  )
    .bind(finalStatus, items.length, nextDone, nextFailed, writeNow, claimed.id, claimed.version)
    .run();

  return { retryDelaySeconds: null };
}

export async function sweepTranslationJobs(env: Env): Promise<void> {
  const now = Date.now();
  const staleCutoff = now - STALE_QUEUED_MS;
  const retentionCutoff = now - TERMINAL_RETENTION_MS;

  try {
    const { results } = await env.DB.prepare(
      `SELECT id, version FROM translation_jobs
       WHERE attempts < ?
         AND ((status = 'queued' AND updated_at < ?) OR (status = 'running' AND lease_until < ?))
       ORDER BY updated_at ASC
       LIMIT 10`,
    )
      .bind(MAX_BATCH_ATTEMPTS, staleCutoff, now)
      .all<{ id: string; version: number }>();

    for (const row of results ?? []) {
      try {
        await env.TRANSLATIONS_QUEUE?.send({ jobId: row.id, version: row.version });
      } catch {
        // Retry on next Cron sweep.
      }
    }

    await env.DB.prepare(
      `DELETE FROM translation_jobs
       WHERE status IN ('done', 'partial', 'failed', 'cancelled') AND updated_at < ?`,
    )
      .bind(retentionCutoff)
      .run();
  } catch (error) {
    if (isNoSuchTableError(error)) return;
    throw error;
  }
}
