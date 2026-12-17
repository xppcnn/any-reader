import { isValidKey } from '../shared/path';
import type { ProgressEntry, ProgressKind, ProgressPutRequest, ProgressPutResponse } from '../shared/types';

const KINDS: ReadonlySet<string> = new Set(['markdown', 'text', 'pdf']);
const MAX_LIMIT = 5000;
const DEFAULT_LIMIT = 2000;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

interface Row {
  doc_path: string;
  kind: string;
  anchor: string;
  block_index: number;
  fraction: number;
  total: number;
  device: string;
  updated_at: number;
}

export type ProgressValidation =
  | { ok: true; value: Required<ProgressPutRequest> }
  | { ok: false; error: string };

export function clampFraction(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.round(value * 100) / 100;
  return Math.min(1, Math.max(0, rounded));
}

export function validateProgressInput(input: unknown): ProgressValidation {
  if (!input || typeof input !== 'object') return { ok: false, error: '请求体格式错误' };
  const record = input as Record<string, unknown>;

  const path = typeof record.path === 'string' ? record.path : '';
  if (!isValidKey(path)) return { ok: false, error: '非法文件路径' };

  const kind = typeof record.kind === 'string' ? record.kind : '';
  if (!KINDS.has(kind)) return { ok: false, error: '非法进度类型' };

  const anchor = typeof record.anchor === 'string' ? record.anchor.trim() : '';
  if (anchor.length < 1 || anchor.length > 120 || CONTROL_CHARS.test(anchor)) {
    return { ok: false, error: '非法块锚点' };
  }

  const index = typeof record.index === 'number' ? record.index : Number.NaN;
  const minIndex = kind === 'pdf' ? 1 : 0;
  if (!Number.isInteger(index) || index < minIndex || index > 100000) {
    return { ok: false, error: '非法进度索引' };
  }

  const rawFraction = typeof record.fraction === 'number' ? record.fraction : Number.NaN;
  if (!Number.isFinite(rawFraction)) return { ok: false, error: '非法进度比例' };

  const rawTotal = typeof record.total === 'number' ? record.total : 0;
  if (!Number.isInteger(rawTotal) || rawTotal < 0 || rawTotal > 100000) {
    return { ok: false, error: '非法进度总数' };
  }

  const rawDevice = typeof record.device === 'string' ? record.device.trim() : '';
  const device = rawDevice.replace(CONTROL_CHARS, '').slice(0, 64);

  return {
    ok: true,
    value: {
      path,
      kind: kind as ProgressKind,
      anchor,
      index,
      fraction: clampFraction(rawFraction),
      total: rawTotal,
      device,
    },
  };
}

function rowToEntry(row: Row): ProgressEntry {
  return {
    path: row.doc_path,
    kind: (KINDS.has(row.kind) ? row.kind : 'markdown') as ProgressKind,
    anchor: row.anchor,
    index: row.block_index,
    fraction: row.fraction,
    total: row.total,
    updatedAt: row.updated_at,
    device: row.device,
  };
}

export async function getProgress(env: Env, path: string): Promise<ProgressEntry | null> {
  const row = await env.DB.prepare(
    'SELECT doc_path, kind, anchor, block_index, fraction, total, device, updated_at FROM reading_progress WHERE doc_path = ?',
  )
    .bind(path)
    .first<Row>();
  return row ? rowToEntry(row) : null;
}

export async function listProgress(env: Env, rawLimit?: string | null): Promise<ProgressEntry[]> {
  let limit = DEFAULT_LIMIT;
  if (rawLimit !== undefined && rawLimit !== null && rawLimit !== '') {
    const parsed = Number(rawLimit);
    if (Number.isInteger(parsed) && parsed > 0) limit = Math.min(parsed, MAX_LIMIT);
  }
  const { results } = await env.DB.prepare(
    'SELECT doc_path, kind, anchor, block_index, fraction, total, device, updated_at FROM reading_progress ORDER BY updated_at DESC LIMIT ?',
  )
    .bind(limit)
    .all<Row>();
  return (results ?? []).map(rowToEntry);
}

export async function putProgress(
  env: Env,
  input: Required<ProgressPutRequest>,
  now = Date.now(),
): Promise<ProgressPutResponse> {
  await env.DB.prepare(
    `INSERT INTO reading_progress (doc_path, kind, anchor, block_index, fraction, total, device, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(doc_path) DO UPDATE SET
       kind = excluded.kind,
       anchor = excluded.anchor,
       block_index = excluded.block_index,
       fraction = excluded.fraction,
       total = excluded.total,
       device = excluded.device,
       updated_at = excluded.updated_at`,
  )
    .bind(input.path, input.kind, input.anchor, input.index, input.fraction, input.total, input.device, now)
    .run();
  return { ok: true, updatedAt: now };
}

export async function deleteProgress(env: Env, path: string): Promise<void> {
  await env.DB.prepare('DELETE FROM reading_progress WHERE doc_path = ?').bind(path).run();
}
