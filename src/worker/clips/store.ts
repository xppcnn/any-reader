import {
  MAX_CLIP_TAGS,
  normalizeClipTag,
  normalizeClipTagList,
  safeClipTitle,
  type ClipImage,
  type ClipProgressState,
  type ClipReadFilter,
  type ClipRecord,
  type ClipSourceKind,
  type ClipStatus,
  type ClipTagSource,
  type ClipTagSummary,
  type ClipTranslationState,
} from '../../shared/clips';
import { isValidKey } from '../../shared/path';
import {
  TRANSLATION_PROMPT_VERSION,
  TRANSLATION_TARGET_LANG,
  type TranslationJobStatus,
} from '../../shared/translation';

const DOC_LOOKUP_CHUNK = 80;
const TERMINAL_JOB_VISIBLE_MS = 24 * 60 * 60_000;

function isNoSuchTableError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? '');
  return /no such table/i.test(msg);
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

interface Row {
  id: string;
  source_url: string;
  title: string;
  status: ClipStatus;
  file_path: string;
  created_at: number;
  updated_at: number;
  error: string;
  warnings: string;
  images: string;
  archived_at: number | null;
}

function map(row: Row): ClipRecord {
  let warnings: string[] = [];
  let images: ClipImage[] = [];
  try {
    warnings = JSON.parse(row.warnings) as string[];
  } catch {
    /* ignore malformed */
  }
  try {
    images = JSON.parse(row.images) as ClipImage[];
  } catch {
    /* ignore malformed */
  }
  return {
    id: row.id,
    sourceUrl: row.source_url,
    title: row.title,
    status: row.status,
    filePath: row.file_path,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    error: row.error,
    warnings,
    images,
    archivedAt: row.archived_at,
  };
}

export type ClipListMode = 'active' | 'archived' | 'all';

export interface ListClipsOptions {
  limit?: number;
  offset?: number;
  tags?: string[];
  untagged?: boolean;
  hasFile?: boolean;
  q?: string;
  source?: ClipSourceKind;
  status?: 'failed';
  read?: ClipReadFilter;
}

function archiveWhereSql(mode: ClipListMode, alias = ''): string {
  const col = alias ? `${alias}.archived_at` : 'archived_at';
  if (mode === 'active') return `${col} IS NULL`;
  if (mode === 'archived') return `${col} IS NOT NULL`;
  return '';
}

function sourceFilterSql(source: ClipSourceKind, col: string): { sql: string; params: string[] } {
  const xHosts = [
    'https://x.com/%',
    'http://x.com/%',
    'https://www.x.com/%',
    'https://mobile.x.com/%',
    'https://twitter.com/%',
    'http://twitter.com/%',
    'https://www.twitter.com/%',
    'https://mobile.twitter.com/%',
  ];
  const wechatPattern = 'https://mp.weixin.qq.com/%';
  const wechatHttpPattern = 'http://mp.weixin.qq.com/%';
  if (source === 'wechat') {
    return { sql: `(LOWER(${col}) LIKE ? OR LOWER(${col}) LIKE ?)`, params: [wechatPattern, wechatHttpPattern] };
  }
  if (source === 'x') {
    return { sql: `(${xHosts.map(() => `LOWER(${col}) LIKE ?`).join(' OR ')})`, params: xHosts };
  }
  // 'web': neither wechat nor x
  return {
    sql: `NOT (LOWER(${col}) LIKE ? OR LOWER(${col}) LIKE ? OR ${xHosts.map(() => `LOWER(${col}) LIKE ?`).join(' OR ')})`,
    params: [wechatPattern, wechatHttpPattern, ...xHosts],
  };
}

export async function listClips(
  db: D1Database,
  mode: boolean | ClipListMode = false,
  options: ListClipsOptions = {},
): Promise<{ clips: ClipRecord[]; hasMore: boolean }> {
  const resolved: ClipListMode = typeof mode === 'boolean' ? (mode ? 'all' : 'active') : mode;
  const limit = Math.min(200, Math.max(1, Math.floor(options.limit ?? 50)));
  const offset = Math.max(0, Math.floor(options.offset ?? 0));

  const conditions: string[] = [];
  const params: unknown[] = [];

  const archiveCond = archiveWhereSql(resolved, 'c');
  if (archiveCond) conditions.push(archiveCond);

  if (options.hasFile) {
    conditions.push("c.file_path != ''");
  }

  if (options.status === 'failed') {
    conditions.push("c.status = 'failed'");
  }

  if (options.source) {
    const sf = sourceFilterSql(options.source, 'c.source_url');
    conditions.push(sf.sql);
    params.push(...sf.params);
  }

  let needsProgressJoin = false;
  if (options.read === 'unread') {
    needsProgressJoin = true;
    conditions.push("c.file_path != '' AND (p.fraction IS NULL OR p.fraction <= 0)");
  } else if (options.read === 'reading') {
    needsProgressJoin = true;
    conditions.push("c.file_path != '' AND p.fraction > 0 AND p.fraction < 0.98");
  } else if (options.read === 'done') {
    needsProgressJoin = true;
    conditions.push("c.file_path != '' AND p.fraction >= 0.98");
  }

  const normalizedTags = (options.tags ?? [])
    .map((t) => normalizeClipTag(t))
    .filter((t): t is string => Boolean(t));

  if (options.untagged) {
    conditions.push('NOT EXISTS (SELECT 1 FROM clip_tags ct WHERE ct.clip_id = c.id)');
  } else if (normalizedTags.length > 0) {
    for (const tag of normalizedTags) {
      conditions.push('EXISTS (SELECT 1 FROM clip_tags ct WHERE ct.clip_id = c.id AND LOWER(ct.tag) = LOWER(?))');
      params.push(tag);
    }
  }

  const trimmedQ = options.q?.trim().slice(0, 100) ?? '';
  if (trimmedQ) {
    const like = `%${escapeLike(trimmedQ.toLowerCase())}%`;
    conditions.push(
      "(LOWER(c.title) LIKE ? ESCAPE '\\' OR LOWER(c.source_url) LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM clip_tags ct WHERE ct.clip_id = c.id AND LOWER(ct.tag) LIKE ? ESCAPE '\\'))",
    );
    params.push(like, like, like);
  }

  const joinSql = needsProgressJoin ? 'LEFT JOIN reading_progress p ON p.doc_path = c.file_path ' : '';
  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')} ` : '';
  const sql = `SELECT c.* FROM clips c ${joinSql}${whereSql}ORDER BY c.created_at DESC, c.id DESC LIMIT ? OFFSET ?`;

  try {
    const { results } = await db
      .prepare(sql)
      .bind(...params, limit + 1, offset)
      .all<Row>();
    const hasMore = results.length > limit;
    const slice = hasMore ? results.slice(0, limit) : results;
    return { clips: slice.map(map), hasMore };
  } catch (error) {
    if (isNoSuchTableError(error) && (options.untagged || normalizedTags.length > 0 || trimmedQ)) {
      // Legacy DB without clip_tags: filtering by explicit tags matches nothing;
      // otherwise preserve every non-tag filter (archive, hasFile, status, source, read, title/url q).
      if (!options.untagged && normalizedTags.length > 0) {
        return { clips: [], hasMore: false };
      }
      const fallbackConds: string[] = [];
      const fallbackParams: unknown[] = [];
      if (archiveCond) fallbackConds.push(archiveCond);
      if (options.hasFile) fallbackConds.push("c.file_path != ''");
      if (options.status === 'failed') fallbackConds.push("c.status = 'failed'");
      if (options.source) {
        const sf = sourceFilterSql(options.source, 'c.source_url');
        fallbackConds.push(sf.sql);
        fallbackParams.push(...sf.params);
      }
      if (options.read === 'unread') {
        fallbackConds.push("c.file_path != '' AND (p.fraction IS NULL OR p.fraction <= 0)");
      } else if (options.read === 'reading') {
        fallbackConds.push("c.file_path != '' AND p.fraction > 0 AND p.fraction < 0.98");
      } else if (options.read === 'done') {
        fallbackConds.push("c.file_path != '' AND p.fraction >= 0.98");
      }
      if (trimmedQ) {
        const like = `%${escapeLike(trimmedQ.toLowerCase())}%`;
        fallbackConds.push("(LOWER(c.title) LIKE ? ESCAPE '\\' OR LOWER(c.source_url) LIKE ? ESCAPE '\\')");
        fallbackParams.push(like, like);
      }
      const fbWhere = fallbackConds.length > 0 ? `WHERE ${fallbackConds.join(' AND ')} ` : '';
      const { results } = await db
        .prepare(`SELECT c.* FROM clips c ${joinSql}${fbWhere}ORDER BY c.created_at DESC, c.id DESC LIMIT ? OFFSET ?`)
        .bind(...fallbackParams, limit + 1, offset)
        .all<Row>();
      const hasMore = results.length > limit;
      return { clips: (hasMore ? results.slice(0, limit) : results).map(map), hasMore };
    }
    throw error;
  }
}

export async function getClipCounts(
  db: D1Database,
  mode: ClipListMode = 'active',
): Promise<{ active: number; archived: number; untagged?: number; untaggedReady?: number }> {
  const row = await db
    .prepare(
      'SELECT COALESCE(SUM(CASE WHEN archived_at IS NULL THEN 1 ELSE 0 END), 0) AS active, COALESCE(SUM(CASE WHEN archived_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS archived FROM clips',
    )
    .first<{ active: number; archived: number }>();
  const base = {
    active: Number(row?.active ?? 0),
    archived: Number(row?.archived ?? 0),
  };

  try {
    const scope = archiveWhereSql(mode, 'c');
    const whereClause = scope ? `WHERE ${scope} AND` : 'WHERE';
    const untaggedRow = await db
      .prepare(
        `SELECT COUNT(*) AS untagged, COALESCE(SUM(CASE WHEN c.file_path != '' THEN 1 ELSE 0 END), 0) AS untagged_ready
         FROM clips c
         ${whereClause} NOT EXISTS (SELECT 1 FROM clip_tags ct WHERE ct.clip_id = c.id)`,
      )
      .first<{ untagged: number; untagged_ready: number }>();
    return {
      ...base,
      untagged: Number(untaggedRow?.untagged ?? 0),
      untaggedReady: Number(untaggedRow?.untagged_ready ?? 0),
    };
  } catch (error) {
    if (isNoSuchTableError(error)) return base;
    throw error;
  }
}

export async function listAllTagNames(db: D1Database): Promise<string[]> {
  try {
    const { results } = await db
      .prepare(
        'SELECT ct.tag, COUNT(*) AS cnt FROM clip_tags ct INNER JOIN clips c ON c.id = ct.clip_id GROUP BY ct.tag ORDER BY cnt DESC, ct.tag ASC LIMIT 200',
      )
      .all<{ tag: string; cnt: number }>();
    return (results ?? []).map((r) => r.tag);
  } catch (error) {
    if (isNoSuchTableError(error)) return [];
    throw error;
  }
}

export async function listClipTagSummaries(db: D1Database, mode: ClipListMode = 'active'): Promise<ClipTagSummary[]> {
  try {
    const scope = archiveWhereSql(mode, 'c');
    const where = scope ? `WHERE ${scope} ` : '';
    const { results } = await db
      .prepare(
        `SELECT ct.tag AS name, COUNT(DISTINCT ct.clip_id) AS count
         FROM clip_tags ct
         INNER JOIN clips c ON c.id = ct.clip_id
         ${where}GROUP BY ct.tag
         ORDER BY count DESC, ct.tag ASC
         LIMIT 200`,
      )
      .all<{ name: string; count: number }>();
    return (results ?? []).map((r) => ({ name: r.name, count: Number(r.count) || 0 }));
  } catch (error) {
    if (isNoSuchTableError(error)) return [];
    throw error;
  }
}

export async function attachClipTags(db: D1Database, clips: ClipRecord[]): Promise<ClipRecord[]> {
  if (clips.length === 0) return clips;
  const ids = clips.map((c) => c.id);
  const byClipId = new Map<string, string[]>();

  for (let start = 0; start < ids.length; start += DOC_LOOKUP_CHUNK) {
    const chunk = ids.slice(start, start + DOC_LOOKUP_CHUNK);
    const placeholders = chunk.map(() => '?').join(', ');
    try {
      const { results } = await db
        .prepare(
          `SELECT clip_id, tag FROM clip_tags WHERE clip_id IN (${placeholders}) ORDER BY created_at ASC, tag ASC`,
        )
        .bind(...chunk)
        .all<{ clip_id: string; tag: string }>();
      for (const row of results ?? []) {
        const list = byClipId.get(row.clip_id) ?? [];
        list.push(row.tag);
        byClipId.set(row.clip_id, list);
      }
    } catch (error) {
      if (isNoSuchTableError(error)) return clips;
      throw error;
    }
  }

  return clips.map((clip) => ({ ...clip, tags: byClipId.get(clip.id) ?? [] }));
}

export async function hasAnyClipTags(db: D1Database, clipId: string): Promise<boolean> {
  try {
    const row = await db.prepare('SELECT 1 AS found FROM clip_tags WHERE clip_id = ? LIMIT 1').bind(clipId).first<{ found: number }>();
    return Boolean(row);
  } catch (error) {
    if (isNoSuchTableError(error)) return false;
    throw error;
  }
}

export async function setClipTags(
  db: D1Database,
  clipId: string,
  rawTags: unknown,
  source: ClipTagSource = 'user',
  now = Date.now(),
): Promise<string[]> {
  const existingLibraryTags = await listAllTagNames(db);
  const normalized = normalizeClipTagList(rawTags, existingLibraryTags, MAX_CLIP_TAGS);
  const statements: D1PreparedStatement[] = [
    db.prepare('DELETE FROM clip_tags WHERE clip_id = ?').bind(clipId),
    ...normalized.map((tag, index) =>
      db
        .prepare('INSERT OR IGNORE INTO clip_tags (clip_id, tag, source, created_at) VALUES (?, ?, ?, ?)')
        .bind(clipId, tag, source, now + index),
    ),
    db.prepare('UPDATE clips SET updated_at = ? WHERE id = ?').bind(now, clipId),
  ];

  try {
    if (typeof db.batch === 'function') {
      await db.batch(statements);
    } else {
      for (const stmt of statements) await stmt.run();
    }
  } catch (error) {
    if (isNoSuchTableError(error)) return [];
    throw error;
  }
  return normalized;
}

export async function appendClipTags(
  db: D1Database,
  clipId: string,
  rawTags: unknown,
  source: ClipTagSource = 'user',
  now = Date.now(),
): Promise<string[]> {
  let current: string[] = [];
  try {
    const { results } = await db
      .prepare('SELECT tag FROM clip_tags WHERE clip_id = ? ORDER BY created_at ASC, tag ASC')
      .bind(clipId)
      .all<{ tag: string }>();
    current = (results ?? []).map((r) => r.tag);
  } catch (error) {
    if (isNoSuchTableError(error)) return [];
    throw error;
  }
  const existingLibraryTags = await listAllTagNames(db);
  const combined = normalizeClipTagList(
    [...current, ...(Array.isArray(rawTags) ? rawTags : [])],
    existingLibraryTags,
    MAX_CLIP_TAGS,
  );
  const currentLower = new Set(current.map((t) => t.toLowerCase()));
  const toInsert = combined.filter((t) => !currentLower.has(t.toLowerCase()));
  if (toInsert.length === 0) return current;

  const statements: D1PreparedStatement[] = [
    ...toInsert.map((tag, index) =>
      db
        .prepare('INSERT OR IGNORE INTO clip_tags (clip_id, tag, source, created_at) VALUES (?, ?, ?, ?)')
        .bind(clipId, tag, source, now + index),
    ),
    db.prepare('UPDATE clips SET updated_at = ? WHERE id = ?').bind(now, clipId),
  ];
  if (typeof db.batch === 'function') await db.batch(statements);
  else for (const stmt of statements) await stmt.run();
  return combined;
}

export async function mergeAiClipTags(
  db: D1Database,
  clipId: string,
  rawAiTags: string[],
  now = Date.now(),
): Promise<{ tags: string[]; addedTags: string[] }> {
  const stillExists = await db.prepare('SELECT id FROM clips WHERE id = ?').bind(clipId).first<{ id: string }>();
  if (!stillExists) return { tags: [], addedTags: [] };

  let existingRows: Array<{ tag: string; source: string }> = [];
  try {
    const { results } = await db
      .prepare('SELECT tag, source FROM clip_tags WHERE clip_id = ? ORDER BY created_at ASC, tag ASC')
      .bind(clipId)
      .all<{ tag: string; source: string }>();
    existingRows = results ?? [];
  } catch (error) {
    if (isNoSuchTableError(error)) return { tags: [], addedTags: [] };
    throw error;
  }

  const userTags = existingRows.filter((r) => r.source === 'user').map((r) => r.tag);
  const existingLibraryTags = await listAllTagNames(db);
  const userLower = new Set(userTags.map((t) => t.toLowerCase()));
  const slotsLeft = Math.max(0, MAX_CLIP_TAGS - userTags.length);
  const candidateAi = normalizeClipTagList(rawAiTags, existingLibraryTags, MAX_CLIP_TAGS).filter(
    (t) => !userLower.has(t.toLowerCase()),
  );
  const addedTags = candidateAi.slice(0, slotsLeft);

  // If AI yielded no valid new tags, keep existing AI tags intact instead of wiping them.
  if (addedTags.length === 0) {
    return { tags: existingRows.map((r) => r.tag), addedTags: [] };
  }

  const statements: D1PreparedStatement[] = [
    db.prepare("DELETE FROM clip_tags WHERE clip_id = ? AND source = 'ai'").bind(clipId),
    ...addedTags.map((tag, index) =>
      db
        .prepare("INSERT OR IGNORE INTO clip_tags (clip_id, tag, source, created_at) VALUES (?, ?, 'ai', ?)")
        .bind(clipId, tag, now + index),
    ),
    db.prepare('UPDATE clips SET updated_at = ? WHERE id = ?').bind(now, clipId),
  ];

  if (typeof db.batch === 'function') await db.batch(statements);
  else for (const stmt of statements) await stmt.run();

  return { tags: [...userTags, ...addedTags], addedTags };
}

export async function renameOrMergeClipTag(
  db: D1Database,
  rawFrom: string,
  rawTo: string,
): Promise<{ ok: true; from: string; to: string } | { ok: false; error: string }> {
  const from = normalizeClipTag(rawFrom);
  let to = normalizeClipTag(rawTo);
  if (!from || !to) return { ok: false, error: '标签名不能为空或超过 24 字' };

  // When merging into a different tag name, canonicalize case to any existing tag to avoid AI/ai duplicates.
  if (from.toLowerCase() !== to.toLowerCase()) {
    const existing = await listAllTagNames(db);
    const canonical = existing.find((item) => item.toLowerCase() === to!.toLowerCase());
    if (canonical) to = canonical;
  }
  if (from === to) return { ok: true, from, to };

  try {
    const statements: D1PreparedStatement[] = [
      db
        .prepare(
          'INSERT OR IGNORE INTO clip_tags (clip_id, tag, source, created_at) SELECT clip_id, ?, source, created_at FROM clip_tags WHERE tag = ?',
        )
        .bind(to, from),
      db.prepare('DELETE FROM clip_tags WHERE tag = ?').bind(from),
    ];
    if (typeof db.batch === 'function') await db.batch(statements);
    else for (const stmt of statements) await stmt.run();
    return { ok: true, from, to };
  } catch (error) {
    if (isNoSuchTableError(error)) return { ok: true, from, to };
    throw error;
  }
}

export async function deleteClipTag(db: D1Database, rawTag: string): Promise<string | null> {
  const tag = normalizeClipTag(rawTag);
  if (!tag) return null;
  try {
    await db.prepare('DELETE FROM clip_tags WHERE LOWER(tag) = LOWER(?)').bind(tag).run();
  } catch (error) {
    if (!isNoSuchTableError(error)) throw error;
  }
  return tag;
}

export async function getClip(db: D1Database, id: string): Promise<ClipRecord | null> {
  const row = await db.prepare('SELECT * FROM clips WHERE id = ?').bind(id).first<Row>();
  if (!row) return null;
  const [withTags] = await attachClipTags(db, [map(row)]);
  return withTags ?? map(row);
}

export async function createClip(
  db: D1Database,
  url: string,
  canonical: string,
  now: number,
  initialTags?: unknown,
): Promise<{ clip: ClipRecord; created: boolean }> {
  const existing = await db.prepare('SELECT * FROM clips WHERE canonical_url = ?').bind(canonical).first<Row>();
  if (existing) {
    if (existing.archived_at !== null) {
      await db.prepare('UPDATE clips SET archived_at = NULL, updated_at = ? WHERE id = ?').bind(now, existing.id).run();
    }
    if (Array.isArray(initialTags) && initialTags.length > 0) {
      await appendClipTags(db, existing.id, initialTags, 'user', now);
    }
    const latest = await getClip(db, existing.id);
    return { clip: latest ?? map(existing), created: false };
  }
  const id = `${now.toString(36)}-${crypto.randomUUID().slice(0, 8)}`;
  const title = new URL(url).hostname;
  await db
    .prepare('INSERT OR IGNORE INTO clips (id, source_url, canonical_url, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(id, url, canonical, title, now, now)
    .run();
  const row = await db.prepare('SELECT * FROM clips WHERE canonical_url = ?').bind(canonical).first<Row>();
  if (!row) throw new Error('保存收藏失败');
  if (Array.isArray(initialTags) && initialTags.length > 0) {
    await appendClipTags(db, row.id, initialTags, 'user', now);
  }
  const latest = await getClip(db, row.id);
  return { clip: latest ?? map(row), created: row.id === id };
}

export async function retryClip(db: D1Database, id: string, now: number): Promise<(ClipRecord & { version: number }) | null> {
  const row = await db
    .prepare(
      "UPDATE clips SET status = 'queued', version = version + 1, attempts = 0, lease_until = 0, error = '', updated_at = ? WHERE id = ? RETURNING *, version AS task_version",
    )
    .bind(now, id)
    .first<Row & { task_version: number }>();
  if (!row) return null;
  const [withTags] = await attachClipTags(db, [map(row)]);
  return { ...(withTags ?? map(row)), version: row.task_version };
}

export async function refetchClip(db: D1Database, id: string, now: number): Promise<(ClipRecord & { version: number }) | null> {
  const row = await db
    .prepare(
      "UPDATE clips SET status = 'queued', version = version + 1, attempts = 0, lease_until = 0, error = '', archived_at = NULL, updated_at = ? WHERE id = ? RETURNING *, version AS task_version",
    )
    .bind(now, id)
    .first<Row & { task_version: number }>();
  if (!row) return null;
  const [withTags] = await attachClipTags(db, [map(row)]);
  return { ...(withTags ?? map(row)), version: row.task_version };
}

export async function queueArchiveClipImages(
  db: D1Database,
  id: string,
  now: number,
): Promise<{ clip: ClipRecord; version: number; enqueued: boolean } | { error: string; status: 400 | 404 }> {
  const existingRow = await db
    .prepare('SELECT *, lease_until AS current_lease, version AS current_version FROM clips WHERE id = ?')
    .bind(id)
    .first<Row & { current_lease: number; current_version: number }>();
  if (!existingRow) return { error: '收藏不存在', status: 404 };
  const [existingWithTags] = await attachClipTags(db, [map(existingRow)]);
  const existing = existingWithTags ?? map(existingRow);
  if (!existing.filePath) return { error: '请先保存正文后再转存配图', status: 400 };
  const hasUnsaved = existing.images.some((img) => img.status !== 'saved');
  if (!hasUnsaved) return { error: '该文章没有待转存的配图', status: 400 };
  if (existing.status === 'queued' || (existing.status === 'processing' && existingRow.current_lease > now)) {
    return { clip: existing, version: existingRow.current_version, enqueued: false };
  }
  const nextImages: ClipImage[] = existing.images.map((img) =>
    img.status === 'saved' ? img : { ...img, status: 'pending', error: '' },
  );
  const row = await db
    .prepare(
      "UPDATE clips SET status = 'queued', images = ?, version = version + 1, attempts = 0, lease_until = 0, error = '', updated_at = ? WHERE id = ? AND version = ? RETURNING *, version AS task_version",
    )
    .bind(JSON.stringify(nextImages), now, id, existingRow.current_version)
    .first<Row & { task_version: number }>();
  if (!row) {
    const latest = await getClip(db, id);
    return latest
      ? { clip: latest, version: existingRow.current_version, enqueued: false }
      : { error: '收藏不存在', status: 404 };
  }
  const [updated] = await attachClipTags(db, [map(row)]);
  return { clip: updated ?? map(row), version: row.task_version, enqueued: true };
}

/** Updates pre-archive image annotations & Q&A asset_key from external URL to the newly saved R2 key (batch-efficient). */
export async function migrateImageAssetKeys(db: D1Database, docPath: string, newlySavedImages: ClipImage[]): Promise<void> {
  const targets = newlySavedImages.filter((img) => img.status === 'saved' && img.key && img.source);
  if (targets.length === 0) return;

  const statements: D1PreparedStatement[] = [];
  for (const img of targets) {
    statements.push(
      db.prepare('UPDATE annotations SET asset_key = ? WHERE doc_path = ? AND asset_key = ?').bind(img.key, docPath, img.source),
      db.prepare('UPDATE qa_history SET asset_key = ? WHERE doc_path = ? AND asset_key = ?').bind(img.key, docPath, img.source),
    );
  }

  try {
    if (typeof db.batch === 'function') {
      await db.batch(statements);
    } else {
      for (const stmt of statements) await stmt.run();
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : '';
    if (/no such table/i.test(msg)) return;
    throw error;
  }
}

export async function attachClipTranslations(
  db: D1Database,
  clips: ClipRecord[],
  now = Date.now(),
): Promise<ClipRecord[]> {
  const paths = Array.from(new Set(clips.map((c) => c.filePath).filter(Boolean)));
  if (paths.length === 0) return clips;

  const cachedByPath = new Map<string, number>();
  const jobByPath = new Map<
    string,
    { id: string; status: TranslationJobStatus; doneCount: number; totalCount: number; failedCount: number; error: string }
  >();
  const cutoff = now - TERMINAL_JOB_VISIBLE_MS;

  for (let start = 0; start < paths.length; start += DOC_LOOKUP_CHUNK) {
    const chunk = paths.slice(start, start + DOC_LOOKUP_CHUNK);
    const placeholders = chunk.map(() => '?').join(', ');

    try {
      const counts = await db
        .prepare(
          `SELECT doc_path, COUNT(*) AS cached_count
           FROM translations
           WHERE target_lang = ? AND prompt_version = ? AND doc_path IN (${placeholders})
           GROUP BY doc_path`,
        )
        .bind(TRANSLATION_TARGET_LANG, TRANSLATION_PROMPT_VERSION, ...chunk)
        .all<{ doc_path: string; cached_count: number }>();
      for (const row of counts.results ?? []) {
        cachedByPath.set(row.doc_path, Number(row.cached_count) || 0);
      }
    } catch (error) {
      if (!isNoSuchTableError(error)) throw error;
    }

    try {
      const jobs = await db
        .prepare(
          `SELECT id, doc_path, status, done_count, total_count, failed_count, error
           FROM translation_jobs
           WHERE target_lang = ? AND prompt_version = ? AND doc_path IN (${placeholders})
             AND (status IN ('queued', 'running') OR updated_at >= ?)
           ORDER BY CASE WHEN status IN ('queued', 'running') THEN 0 ELSE 1 END, updated_at DESC, created_at DESC`,
        )
        .bind(TRANSLATION_TARGET_LANG, TRANSLATION_PROMPT_VERSION, ...chunk, cutoff)
        .all<{
          id: string;
          doc_path: string;
          status: TranslationJobStatus;
          done_count: number;
          total_count: number;
          failed_count: number;
          error: string;
        }>();
      for (const row of jobs.results ?? []) {
        if (!jobByPath.has(row.doc_path)) {
          jobByPath.set(row.doc_path, {
            id: row.id,
            status: row.status,
            doneCount: Number(row.done_count) || 0,
            totalCount: Number(row.total_count) || 0,
            failedCount: Number(row.failed_count) || 0,
            error: row.error ?? '',
          });
        }
      }
    } catch (error) {
      if (!isNoSuchTableError(error)) throw error;
    }
  }

  return clips.map((clip) => {
    if (!clip.filePath) return clip;
    const cachedCount = cachedByPath.get(clip.filePath) ?? 0;
    const job = jobByPath.get(clip.filePath);
    if (cachedCount === 0 && !job) return clip;
    const translation: ClipTranslationState = {
      cachedCount,
      jobId: job?.id ?? null,
      jobStatus: job?.status ?? null,
      doneCount: job?.doneCount ?? 0,
      totalCount: job?.totalCount ?? 0,
      failedCount: job?.failedCount ?? 0,
      error: job?.error ?? '',
    };
    return { ...clip, translation };
  });
}

export async function attachClipProgress(db: D1Database, clips: ClipRecord[]): Promise<ClipRecord[]> {
  const paths = Array.from(new Set(clips.map((c) => c.filePath).filter(Boolean)));
  if (paths.length === 0) return clips;

  const byPath = new Map<string, ClipProgressState>();
  for (let start = 0; start < paths.length; start += DOC_LOOKUP_CHUNK) {
    const chunk = paths.slice(start, start + DOC_LOOKUP_CHUNK);
    const placeholders = chunk.map(() => '?').join(', ');
    try {
      const rows = await db
        .prepare(`SELECT doc_path, fraction, updated_at FROM reading_progress WHERE doc_path IN (${placeholders})`)
        .bind(...chunk)
        .all<{ doc_path: string; fraction: number; updated_at: number }>();
      for (const row of rows.results ?? []) {
        byPath.set(row.doc_path, {
          fraction: Number(row.fraction) || 0,
          updatedAt: Number(row.updated_at) || 0,
        });
      }
    } catch (error) {
      if (!isNoSuchTableError(error)) throw error;
    }
  }

  return clips.map((clip) => {
    if (!clip.filePath) return clip;
    const progress = byPath.get(clip.filePath);
    return progress ? { ...clip, progress } : clip;
  });
}

export async function deleteClip(env: Env, id: string): Promise<boolean> {
  const existing = await getClip(env.DB, id);
  if (!existing) return false;

  // Delete the clip row and its tags first so any concurrent worker stops before writing R2.
  await env.DB.prepare('DELETE FROM clips WHERE id = ?').bind(id).run();
  try {
    await env.DB.prepare('DELETE FROM clip_tags WHERE clip_id = ?').bind(id).run();
  } catch (error) {
    if (!isNoSuchTableError(error)) throw error;
  }

  if (existing.filePath) {
    const cleanups: Array<[string, string]> = [
      ['DELETE FROM reading_progress WHERE doc_path = ?', existing.filePath],
      ['DELETE FROM annotations WHERE doc_path = ?', existing.filePath],
      ['DELETE FROM qa_history WHERE doc_path = ?', existing.filePath],
      ['DELETE FROM translations WHERE doc_path = ?', existing.filePath],
      ['DELETE FROM translation_jobs WHERE doc_path = ?', existing.filePath],
    ];
    for (const [sql, param] of cleanups) {
      try {
        await env.DB.prepare(sql).bind(param).run();
      } catch (error) {
        if (!isNoSuchTableError(error)) throw error;
      }
    }
  }

  const keysToDelete = new Set<string>();
  if (existing.filePath && existing.filePath.startsWith('剪藏/') && isValidKey(existing.filePath)) {
    keysToDelete.add(existing.filePath);
  }
  const assetPrefix = `剪藏/.assets/${existing.id}/`;
  for (const img of existing.images) {
    if (img.key && img.key.startsWith(assetPrefix) && isValidKey(img.key)) {
      keysToDelete.add(img.key);
    }
  }
  try {
    let cursor: string | undefined;
    for (;;) {
      const listed = await env.BUCKET.list({ prefix: assetPrefix, cursor, limit: 1000 });
      for (const obj of listed.objects ?? []) {
        if (obj.key.startsWith(assetPrefix)) keysToDelete.add(obj.key);
      }
      if (!listed.truncated || !listed.cursor) break;
      cursor = listed.cursor;
    }
  } catch {
    // Best-effort sweep of partial asset uploads.
  }

  if (keysToDelete.size > 0) {
    const allKeys = Array.from(keysToDelete);
    for (let i = 0; i < allKeys.length; i += 500) {
      await env.BUCKET.delete(allKeys.slice(i, i + 500));
    }
  }

  return true;
}

export async function saveClipMarkdown(
  env: Env,
  clip: ClipRecord,
  title: string,
  markdown: string,
  warnings: string[],
  status: 'ready' | 'partial',
  now: number,
  images?: ClipImage[],
): Promise<ClipRecord> {
  const stillExists = await env.DB.prepare('SELECT id FROM clips WHERE id = ?').bind(clip.id).first<{ id: string }>();
  if (!stillExists) return clip;
  const date = new Date(clip.createdAt).toISOString().slice(0, 10);
  const path =
    clip.filePath && clip.filePath.startsWith('剪藏/') && isValidKey(clip.filePath)
      ? clip.filePath
      : `剪藏/${date}-${safeClipTitle(title)}-${clip.id.slice(-8)}.md`;
  if (!isValidKey(path)) throw new Error('生成文件路径失败');
  const frontmatter = [
    '---',
    `title: ${JSON.stringify(title)}`,
    `source: ${JSON.stringify(clip.sourceUrl)}`,
    `created: ${new Date(clip.createdAt).toISOString()}`,
    '---',
    '',
    '',
  ].join('\n');
  await env.BUCKET.put(path, frontmatter + markdown, { httpMetadata: { contentType: 'text/markdown; charset=utf-8' } });
  if (images) {
    await env.DB.prepare(
      "UPDATE clips SET title = ?, file_path = ?, status = ?, warnings = ?, images = ?, error = '', lease_until = 0, updated_at = ? WHERE id = ?",
    )
      .bind(title, path, status, JSON.stringify(warnings), JSON.stringify(images), now, clip.id)
      .run();
  } else {
    await env.DB.prepare(
      "UPDATE clips SET title = ?, file_path = ?, status = ?, warnings = ?, error = '', lease_until = 0, updated_at = ? WHERE id = ?",
    )
      .bind(title, path, status, JSON.stringify(warnings), now, clip.id)
      .run();
  }
  return (await getClip(env.DB, clip.id)) ?? clip;
}
