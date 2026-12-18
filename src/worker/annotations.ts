import { isValidKey } from '../shared/path';
import type {
  Annotation,
  AnnotationColor,
  AnnotationCreateRequest,
  AnnotationQAEntry,
  AnnotationTargetType,
  AnnotationUpdateRequest,
  ProgressKind,
} from '../shared/types';

const KINDS: ReadonlySet<string> = new Set(['markdown', 'text', 'pdf']);
const TARGET_TYPES: ReadonlySet<string> = new Set(['text', 'image', 'mermaid', 'pdf_page']);
const COLORS: ReadonlySet<string> = new Set(['yellow', 'green', 'blue']);

const MAX_QUOTE = 4000;
const MAX_NOTE = 4000;
const MAX_CONTEXT = 200;
const MAX_ANCHOR = 120;
const MAX_ASSET_KEY = 1024;
const MAX_QA_JSON = 32768;
const MAX_QA_TURNS = 64;
const MAX_QA_TEXT = 16000;
const DEFAULT_LIMIT = 200;
const MAX_LIMIT = 1000;

// Control characters except newline / tab are stripped; anchors and keys lose all controls.
const TEXT_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const ALL_CONTROL = /[\u0000-\u001f\u007f]/g;

interface Row {
  id: string;
  doc_path: string;
  doc_kind: string;
  target_type: string;
  block_anchor: string;
  start_offset: number;
  end_offset: number;
  quote: string;
  prefix: string;
  suffix: string;
  asset_key: string;
  color: string;
  note: string;
  qa_json: string;
  created_at: number;
  updated_at: number;
}

export type AnnotationValidation<T> = { ok: true; value: T } | { ok: false; error: string };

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

function parseQa(value: unknown): AnnotationQAEntry[] | null {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) return null;
  if (value.length > MAX_QA_TURNS) return null;
  const entries: AnnotationQAEntry[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') return null;
    const record = item as Record<string, unknown>;
    const question = cleanText(record.question, MAX_QA_TEXT);
    const answer = cleanText(record.answer, MAX_QA_TEXT);
    if (question === null || answer === null || !question.trim() || !answer.trim()) return null;
    const entry: AnnotationQAEntry = { question, answer };
    if (typeof record.createdAt === 'number' && Number.isFinite(record.createdAt)) entry.createdAt = record.createdAt;
    entries.push(entry);
  }
  const serialized = JSON.stringify(entries);
  if (serialized.length > MAX_QA_JSON) return null;
  return entries;
}

function rowToAnnotation(row: Row): Annotation {
  let qa: AnnotationQAEntry[] = [];
  try {
    const parsed: unknown = JSON.parse(row.qa_json || '[]');
    if (Array.isArray(parsed)) qa = parsed as AnnotationQAEntry[];
  } catch {
    qa = [];
  }
  return {
    id: row.id,
    docPath: row.doc_path,
    docKind: (KINDS.has(row.doc_kind) ? row.doc_kind : 'markdown') as ProgressKind,
    targetType: (TARGET_TYPES.has(row.target_type) ? row.target_type : 'text') as AnnotationTargetType,
    blockAnchor: row.block_anchor,
    startOffset: row.start_offset,
    endOffset: row.end_offset,
    quote: row.quote,
    prefix: row.prefix,
    suffix: row.suffix,
    assetKey: row.asset_key,
    color: (COLORS.has(row.color) ? row.color : 'yellow') as AnnotationColor,
    note: row.note,
    qa,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function validateAnnotationCreate(input: unknown): AnnotationValidation<AnnotationCreateRequest> {
  if (!input || typeof input !== 'object') return { ok: false, error: '请求体格式错误' };
  const record = input as Record<string, unknown>;

  const docPath = typeof record.docPath === 'string' ? record.docPath : '';
  if (!isValidKey(docPath)) return { ok: false, error: '非法文件路径' };

  const rawKind = record.docKind === undefined ? 'markdown' : record.docKind;
  if (typeof rawKind !== 'string' || !KINDS.has(rawKind)) return { ok: false, error: '非法文档类型' };

  const rawTarget = record.targetType === undefined ? 'text' : record.targetType;
  if (typeof rawTarget !== 'string' || !TARGET_TYPES.has(rawTarget)) return { ok: false, error: '非法摘录目标类型' };

  const rawColor = record.color === undefined ? 'yellow' : record.color;
  if (typeof rawColor !== 'string' || !COLORS.has(rawColor)) return { ok: false, error: '非法高亮颜色' };

  const blockAnchor = cleanToken(record.blockAnchor, MAX_ANCHOR);
  if (blockAnchor === null) return { ok: false, error: '非法块锚点' };
  const assetKey = cleanToken(record.assetKey, MAX_ASSET_KEY);
  if (assetKey === null) return { ok: false, error: '非法资源标识' };

  const startOffset = cleanOffset(record.startOffset);
  const endOffset = cleanOffset(record.endOffset);
  if (startOffset === null || endOffset === null || endOffset < startOffset) {
    return { ok: false, error: '非法字符偏移' };
  }

  const quote = cleanText(record.quote, MAX_QUOTE);
  if (quote === null) return { ok: false, error: '摘录原文过长或格式错误' };
  const prefix = cleanText(record.prefix, MAX_CONTEXT);
  if (prefix === null) return { ok: false, error: '上下文前缀过长' };
  const suffix = cleanText(record.suffix, MAX_CONTEXT);
  if (suffix === null) return { ok: false, error: '上下文后缀过长' };
  const note = cleanText(record.note, MAX_NOTE);
  if (note === null) return { ok: false, error: '笔记过长' };

  const qa = parseQa(record.qa);
  if (qa === null) return { ok: false, error: '问答记录格式错误或过长' };

  if (!quote.trim() && !assetKey) return { ok: false, error: '缺少摘录原文或图片' };

  return {
    ok: true,
    value: {
      docPath,
      docKind: rawKind as ProgressKind,
      targetType: rawTarget as AnnotationTargetType,
      blockAnchor,
      startOffset,
      endOffset,
      quote,
      prefix,
      suffix,
      assetKey,
      color: rawColor as AnnotationColor,
      note,
      qa,
    },
  };
}

export function validateAnnotationUpdate(input: unknown): AnnotationValidation<AnnotationUpdateRequest> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: '请求体格式错误' };
  const record = input as Record<string, unknown>;
  const update: AnnotationUpdateRequest = {};
  let fields = 0;

  if (record.note !== undefined) {
    const note = cleanText(record.note, MAX_NOTE);
    if (note === null) return { ok: false, error: '笔记过长' };
    update.note = note;
    fields += 1;
  }
  if (record.color !== undefined) {
    if (typeof record.color !== 'string' || !COLORS.has(record.color)) return { ok: false, error: '非法高亮颜色' };
    update.color = record.color as AnnotationColor;
    fields += 1;
  }
  if (record.qa !== undefined) {
    const qa = parseQa(record.qa);
    if (qa === null) return { ok: false, error: '问答记录格式错误或过长' };
    update.qa = qa;
    fields += 1;
  }
  if (fields === 0) return { ok: false, error: '没有可更新的字段' };
  return { ok: true, value: update };
}

export function parseAnnotationLimit(raw: string | undefined | null): number {
  if (!raw) return DEFAULT_LIMIT;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) return DEFAULT_LIMIT;
  return Math.min(parsed, MAX_LIMIT);
}

export interface ListAnnotationsOptions {
  path?: string;
  q?: string;
  limit?: number;
}

export async function listAnnotations(env: Env, options: ListAnnotationsOptions = {}): Promise<Annotation[]> {
  const limit = Math.min(Math.max(1, options.limit ?? DEFAULT_LIMIT), MAX_LIMIT);
  const q = (options.q ?? '').trim().toLowerCase();
  let rows: Row[];
  if (options.path !== undefined) {
    const result = await env.DB.prepare(
      `SELECT id, doc_path, doc_kind, target_type, block_anchor, start_offset, end_offset, quote, prefix, suffix,
              asset_key, color, note, qa_json, created_at, updated_at
       FROM annotations WHERE doc_path = ? ORDER BY created_at DESC LIMIT ?`,
    )
      .bind(options.path, MAX_LIMIT)
      .all<Row>();
    rows = result.results ?? [];
  } else {
    const result = await env.DB.prepare(
      `SELECT id, doc_path, doc_kind, target_type, block_anchor, start_offset, end_offset, quote, prefix, suffix,
              asset_key, color, note, qa_json, created_at, updated_at
       FROM annotations ORDER BY updated_at DESC LIMIT ?`,
    )
      .bind(MAX_LIMIT)
      .all<Row>();
    rows = result.results ?? [];
  }
  let annotations = rows.map(rowToAnnotation);
  if (q) {
    annotations = annotations.filter((item) => {
      const haystack = [
        item.quote,
        item.note,
        item.assetKey,
        item.docPath,
        ...item.qa.flatMap((turn) => [turn.question, turn.answer]),
      ]
        .join('\n')
        .toLowerCase();
      return haystack.includes(q);
    });
  }
  return annotations.slice(0, limit);
}

export async function getAnnotation(env: Env, id: string): Promise<Annotation | null> {
  const row = await env.DB.prepare(
    `SELECT id, doc_path, doc_kind, target_type, block_anchor, start_offset, end_offset, quote, prefix, suffix,
            asset_key, color, note, qa_json, created_at, updated_at
     FROM annotations WHERE id = ?`,
  )
    .bind(id)
    .first<Row>();
  return row ? rowToAnnotation(row) : null;
}

export async function createAnnotation(
  env: Env,
  input: AnnotationCreateRequest,
  now = Date.now(),
): Promise<Annotation> {
  const id = crypto.randomUUID();
  const qaJson = JSON.stringify(input.qa ?? []);
  const annotation: Annotation = {
    id,
    docPath: input.docPath,
    docKind: input.docKind ?? 'markdown',
    targetType: input.targetType ?? 'text',
    blockAnchor: input.blockAnchor ?? '',
    startOffset: input.startOffset ?? 0,
    endOffset: input.endOffset ?? 0,
    quote: input.quote ?? '',
    prefix: input.prefix ?? '',
    suffix: input.suffix ?? '',
    assetKey: input.assetKey ?? '',
    color: input.color ?? 'yellow',
    note: input.note ?? '',
    qa: input.qa ?? [],
    createdAt: now,
    updatedAt: now,
  };
  await env.DB.prepare(
    `INSERT INTO annotations (id, doc_path, doc_kind, target_type, block_anchor, start_offset, end_offset, quote, prefix, suffix, asset_key, color, note, qa_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      annotation.id,
      annotation.docPath,
      annotation.docKind,
      annotation.targetType,
      annotation.blockAnchor,
      annotation.startOffset,
      annotation.endOffset,
      annotation.quote,
      annotation.prefix,
      annotation.suffix,
      annotation.assetKey,
      annotation.color,
      annotation.note,
      qaJson,
      annotation.createdAt,
      annotation.updatedAt,
    )
    .run();
  return annotation;
}

export async function updateAnnotation(
  env: Env,
  id: string,
  update: AnnotationUpdateRequest,
  now = Date.now(),
): Promise<Annotation | null> {
  const existing = await getAnnotation(env, id);
  if (!existing) return null;
  const note = update.note !== undefined ? update.note : existing.note;
  const color = update.color !== undefined ? update.color : existing.color;
  const qa = update.qa !== undefined ? update.qa : existing.qa;
  const qaJson = JSON.stringify(qa);
  await env.DB.prepare('UPDATE annotations SET note = ?, color = ?, qa_json = ?, updated_at = ? WHERE id = ?')
    .bind(note, color, qaJson, now, id)
    .run();
  return { ...existing, note, color, qa, updatedAt: now };
}

export async function deleteAnnotation(env: Env, id: string): Promise<void> {
  await env.DB.prepare('DELETE FROM annotations WHERE id = ?').bind(id).run();
}
