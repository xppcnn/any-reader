import { isValidKey } from '../shared/path';
import type { AnnotationTargetType, QaCreateRequest, QaHistoryEntry } from '../shared/types';

const TARGET_TYPES: ReadonlySet<string> = new Set(['text', 'image', 'mermaid', 'pdf_page']);
const MAX_QUOTE = 4000;
const MAX_ANCHOR = 120;
const MAX_ASSET_KEY = 1024;
const MAX_QUESTION = 2000;
const MAX_ANSWER = 32000;
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;
const TEXT_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const ALL_CONTROL = /[\u0000-\u001f\u007f]/g;

interface Row {
  id: string;
  doc_path: string;
  target_type: string;
  block_anchor: string;
  start_offset: number;
  end_offset: number;
  quote: string;
  asset_key: string;
  question: string;
  answer: string;
  created_at: number;
}

export type QaValidation<T> = { ok: true; value: T } | { ok: false; error: string };

function cleanText(value: unknown, max: number): string | null {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') return null;
  const cleaned = value.replace(TEXT_CONTROL, '');
  if (cleaned.length > max) return null;
  return cleaned;
}

function cleanToken(value: unknown, max: number): string | null {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') return null;
  const cleaned = value.replace(ALL_CONTROL, '').trim();
  if (cleaned.length > max) return null;
  return cleaned;
}

function cleanOffset(value: unknown): number | null {
  if (value === undefined || value === null) return 0;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 1_000_000) return null;
  return value;
}

function rowToEntry(row: Row): QaHistoryEntry {
  return {
    id: row.id,
    docPath: row.doc_path,
    targetType: (TARGET_TYPES.has(row.target_type) ? row.target_type : 'text') as AnnotationTargetType,
    blockAnchor: row.block_anchor,
    startOffset: row.start_offset,
    endOffset: row.end_offset,
    quote: row.quote,
    assetKey: row.asset_key,
    question: row.question,
    answer: row.answer,
    createdAt: row.created_at,
  };
}

export function validateQaInput(input: unknown): QaValidation<QaCreateRequest> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: '请求体格式错误' };
  const record = input as Record<string, unknown>;

  const docPath = typeof record.docPath === 'string' ? record.docPath : '';
  if (!isValidKey(docPath)) return { ok: false, error: '非法文件路径' };

  const rawTarget = record.targetType === undefined ? 'text' : record.targetType;
  if (typeof rawTarget !== 'string' || !TARGET_TYPES.has(rawTarget)) return { ok: false, error: '非法问答目标类型' };

  const blockAnchor = cleanToken(record.blockAnchor, MAX_ANCHOR);
  if (blockAnchor === null) return { ok: false, error: '非法块锚点' };
  const assetKey = cleanToken(record.assetKey, MAX_ASSET_KEY);
  if (assetKey === null) return { ok: false, error: '非法资源标识' };
  const startOffset = cleanOffset(record.startOffset);
  const endOffset = cleanOffset(record.endOffset);
  if (startOffset === null || endOffset === null || endOffset < startOffset) return { ok: false, error: '非法字符偏移' };

  const quote = cleanText(record.quote, MAX_QUOTE);
  if (quote === null) return { ok: false, error: '引文过长或格式错误' };
  const question = cleanText(record.question, MAX_QUESTION);
  if (question === null || question.trim().length === 0) return { ok: false, error: '问题不能为空或过长' };
  const answer = cleanText(record.answer, MAX_ANSWER);
  if (answer === null || answer.trim().length === 0) return { ok: false, error: '回答不能为空或过长' };

  return {
    ok: true,
    value: {
      docPath,
      targetType: rawTarget as AnnotationTargetType,
      blockAnchor,
      startOffset,
      endOffset,
      quote: quote.trim(),
      assetKey,
      question: question.trim(),
      answer,
    },
  };
}

export function parseQaLimit(raw: string | undefined | null): number {
  if (!raw) return DEFAULT_LIMIT;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) return DEFAULT_LIMIT;
  return Math.min(parsed, MAX_LIMIT);
}

export async function listQaHistory(env: Env, path: string, limit = DEFAULT_LIMIT): Promise<QaHistoryEntry[]> {
  const capped = Math.min(Math.max(1, limit), MAX_LIMIT);
  const result = await env.DB.prepare(
    `SELECT id, doc_path, target_type, block_anchor, start_offset, end_offset, quote, asset_key, question, answer, created_at
     FROM qa_history WHERE doc_path = ? ORDER BY created_at DESC LIMIT ?`,
  )
    .bind(path, capped)
    .all<Row>();
  return (result.results ?? []).map(rowToEntry);
}

export async function createQaHistory(env: Env, input: QaCreateRequest, now = Date.now()): Promise<QaHistoryEntry> {
  const entry: QaHistoryEntry = {
    id: crypto.randomUUID(),
    docPath: input.docPath,
    targetType: input.targetType ?? 'text',
    blockAnchor: input.blockAnchor ?? '',
    startOffset: input.startOffset ?? 0,
    endOffset: input.endOffset ?? 0,
    quote: input.quote ?? '',
    assetKey: input.assetKey ?? '',
    question: input.question,
    answer: input.answer,
    createdAt: now,
  };
  await env.DB.prepare(
    `INSERT INTO qa_history (id, doc_path, target_type, block_anchor, start_offset, end_offset, quote, asset_key, question, answer, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      entry.id,
      entry.docPath,
      entry.targetType,
      entry.blockAnchor,
      entry.startOffset,
      entry.endOffset,
      entry.quote,
      entry.assetKey,
      entry.question,
      entry.answer,
      entry.createdAt,
    )
    .run();
  return entry;
}

export async function deleteQaHistory(env: Env, id: string): Promise<void> {
  await env.DB.prepare('DELETE FROM qa_history WHERE id = ?').bind(id).run();
}
