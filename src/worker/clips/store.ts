import type { ClipImage, ClipProgressState, ClipRecord, ClipStatus, ClipTranslationState } from '../../shared/clips';
import { isValidKey } from '../../shared/path';
import { safeClipTitle } from '../../shared/clips';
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

interface Row {
  id: string; source_url: string; title: string; status: ClipStatus; file_path: string;
  created_at: number; updated_at: number; error: string; warnings: string; images: string; archived_at: number | null;
}

function map(row: Row): ClipRecord {
  let warnings: string[] = [];
  let images: ClipImage[] = [];
  try { warnings = JSON.parse(row.warnings) as string[]; } catch { /* ignore malformed */ }
  try { images = JSON.parse(row.images) as ClipImage[]; } catch { /* ignore malformed */ }
  return { id: row.id, sourceUrl: row.source_url, title: row.title, status: row.status, filePath: row.file_path,
    createdAt: row.created_at, updatedAt: row.updated_at, error: row.error, warnings, images, archivedAt: row.archived_at };
}

export type ClipListMode = 'active' | 'archived' | 'all';

export async function listClips(
  db: D1Database,
  mode: boolean | ClipListMode = false,
  options: { limit?: number; offset?: number } = {},
): Promise<{ clips: ClipRecord[]; hasMore: boolean }> {
  const resolved: ClipListMode = typeof mode === 'boolean' ? (mode ? 'all' : 'active') : mode;
  const where =
    resolved === 'active'
      ? 'WHERE archived_at IS NULL '
      : resolved === 'archived'
        ? 'WHERE archived_at IS NOT NULL '
        : '';
  const limit = Math.min(200, Math.max(1, Math.floor(options.limit ?? 50)));
  const offset = Math.max(0, Math.floor(options.offset ?? 0));
  const { results } = await db
    .prepare(`SELECT * FROM clips ${where}ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`)
    .bind(limit + 1, offset)
    .all<Row>();
  const hasMore = results.length > limit;
  const slice = hasMore ? results.slice(0, limit) : results;
  return { clips: slice.map(map), hasMore };
}

export async function getClipCounts(db: D1Database): Promise<{ active: number; archived: number }> {
  const row = await db
    .prepare(
      'SELECT COALESCE(SUM(CASE WHEN archived_at IS NULL THEN 1 ELSE 0 END), 0) AS active, COALESCE(SUM(CASE WHEN archived_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS archived FROM clips',
    )
    .first<{ active: number; archived: number }>();
  return {
    active: Number(row?.active ?? 0),
    archived: Number(row?.archived ?? 0),
  };
}

export async function getClip(db: D1Database, id: string): Promise<ClipRecord | null> {
  const row = await db.prepare('SELECT * FROM clips WHERE id = ?').bind(id).first<Row>();
  return row ? map(row) : null;
}

export async function createClip(db: D1Database, url: string, canonical: string, now: number): Promise<{ clip: ClipRecord; created: boolean }> {
  const existing = await db.prepare('SELECT * FROM clips WHERE canonical_url = ?').bind(canonical).first<Row>();
  if (existing) {
    if (existing.archived_at !== null) {
      await db.prepare('UPDATE clips SET archived_at = NULL, updated_at = ? WHERE id = ?').bind(now, existing.id).run();
      const restored = await getClip(db, existing.id);
      if (restored) return { clip: restored, created: false };
    }
    return { clip: map(existing), created: false };
  }
  const id = `${now.toString(36)}-${crypto.randomUUID().slice(0, 8)}`;
  const title = new URL(url).hostname;
  await db.prepare('INSERT OR IGNORE INTO clips (id, source_url, canonical_url, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(id, url, canonical, title, now, now).run();
  const row = await db.prepare('SELECT * FROM clips WHERE canonical_url = ?').bind(canonical).first<Row>();
  if (!row) throw new Error('保存收藏失败');
  return { clip: map(row), created: row.id === id };
}

export async function retryClip(db: D1Database, id: string, now: number): Promise<(ClipRecord & { version: number }) | null> {
  const row = await db.prepare("UPDATE clips SET status = 'queued', version = version + 1, attempts = 0, lease_until = 0, error = '', updated_at = ? WHERE id = ? RETURNING *, version AS task_version")
    .bind(now, id).first<Row & { task_version: number }>();
  return row ? { ...map(row), version: row.task_version } : null;
}

export async function refetchClip(db: D1Database, id: string, now: number): Promise<(ClipRecord & { version: number }) | null> {
  const row = await db
    .prepare("UPDATE clips SET status = 'queued', version = version + 1, attempts = 0, lease_until = 0, error = '', archived_at = NULL, updated_at = ? WHERE id = ? RETURNING *, version AS task_version")
    .bind(now, id)
    .first<Row & { task_version: number }>();
  return row ? { ...map(row), version: row.task_version } : null;
}

export async function queueArchiveClipImages(
  db: D1Database,
  id: string,
  now: number,
): Promise<{ clip: ClipRecord; version: number; enqueued: boolean } | { error: string; status: 400 | 404 }> {
  const existingRow = await db.prepare('SELECT *, lease_until AS current_lease, version AS current_version FROM clips WHERE id = ?')
    .bind(id).first<Row & { current_lease: number; current_version: number }>();
  if (!existingRow) return { error: '收藏不存在', status: 404 };
  const existing = map(existingRow);
  if (!existing.filePath) return { error: '请先保存正文后再转存配图', status: 400 };
  const hasUnsaved = existing.images.some((img) => img.status !== 'saved');
  if (!hasUnsaved) return { error: '该文章没有待转存的配图', status: 400 };
  if (existing.status === 'queued' || (existing.status === 'processing' && existingRow.current_lease > now)) {
    return { clip: existing, version: existingRow.current_version, enqueued: false };
  }
  const nextImages: ClipImage[] = existing.images.map((img) =>
    img.status === 'saved' ? img : { ...img, status: 'pending', error: '' },
  );
  const row = await db.prepare(
    "UPDATE clips SET status = 'queued', images = ?, version = version + 1, attempts = 0, lease_until = 0, error = '', updated_at = ? WHERE id = ? AND version = ? RETURNING *, version AS task_version",
  ).bind(JSON.stringify(nextImages), now, id, existingRow.current_version).first<Row & { task_version: number }>();
  if (!row) {
    const latest = await getClip(db, id);
    return latest ? { clip: latest, version: existingRow.current_version, enqueued: false } : { error: '收藏不存在', status: 404 };
  }
  return { clip: map(row), version: row.task_version, enqueued: true };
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

  // Delete the clip row first so any concurrent worker stops before writing R2.
  await env.DB.prepare('DELETE FROM clips WHERE id = ?').bind(id).run();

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

  // Strictly scope R2 deletion to the clip's own file under 剪藏/ and its .assets/<id>/ directory.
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

export async function saveClipMarkdown(env: Env, clip: ClipRecord, title: string, markdown: string, warnings: string[], status: 'ready' | 'partial', now: number, images?: ClipImage[]): Promise<ClipRecord> {
  const stillExists = await env.DB.prepare('SELECT id FROM clips WHERE id = ?').bind(clip.id).first<{ id: string }>();
  if (!stillExists) return clip;
  const date = new Date(clip.createdAt).toISOString().slice(0, 10);
  const path =
    clip.filePath && clip.filePath.startsWith('剪藏/') && isValidKey(clip.filePath)
      ? clip.filePath
      : `剪藏/${date}-${safeClipTitle(title)}-${clip.id.slice(-8)}.md`;
  if (!isValidKey(path)) throw new Error('生成文件路径失败');
  const frontmatter = ['---', `title: ${JSON.stringify(title)}`, `source: ${JSON.stringify(clip.sourceUrl)}`, `created: ${new Date(clip.createdAt).toISOString()}`, '---', '', ''].join('\n');
  await env.BUCKET.put(path, frontmatter + markdown, { httpMetadata: { contentType: 'text/markdown; charset=utf-8' } });
  if (images) {
    await env.DB.prepare("UPDATE clips SET title = ?, file_path = ?, status = ?, warnings = ?, images = ?, error = '', lease_until = 0, updated_at = ? WHERE id = ?")
      .bind(title, path, status, JSON.stringify(warnings), JSON.stringify(images), now, clip.id).run();
  } else {
    await env.DB.prepare("UPDATE clips SET title = ?, file_path = ?, status = ?, warnings = ?, error = '', lease_until = 0, updated_at = ? WHERE id = ?")
      .bind(title, path, status, JSON.stringify(warnings), now, clip.id).run();
  }
  return (await getClip(env.DB, clip.id)) ?? clip;
}
