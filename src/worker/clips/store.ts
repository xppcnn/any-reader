import type { ClipImage, ClipRecord, ClipStatus } from '../../shared/clips';
import { isValidKey } from '../../shared/path';
import { safeClipTitle } from '../../shared/clips';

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

export async function listClips(db: D1Database, includeArchived = false): Promise<ClipRecord[]> {
  const where = includeArchived ? '' : 'WHERE archived_at IS NULL ';
  const { results } = await db.prepare(`SELECT * FROM clips ${where}ORDER BY created_at DESC, id DESC LIMIT 200`).all<Row>();
  return results.map(map);
}

export async function getClip(db: D1Database, id: string): Promise<ClipRecord | null> {
  const row = await db.prepare('SELECT * FROM clips WHERE id = ?').bind(id).first<Row>();
  return row ? map(row) : null;
}

export async function createClip(db: D1Database, url: string, canonical: string, now: number): Promise<{ clip: ClipRecord; created: boolean }> {
  const existing = await db.prepare('SELECT * FROM clips WHERE canonical_url = ?').bind(canonical).first<Row>();
  if (existing) return { clip: map(existing), created: false };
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

export async function saveClipMarkdown(env: Env, clip: ClipRecord, title: string, markdown: string, warnings: string[], status: 'ready' | 'partial', now: number, images?: ClipImage[]): Promise<ClipRecord> {
  const date = new Date(clip.createdAt).toISOString().slice(0, 10);
  const path = `剪藏/${date}-${safeClipTitle(title)}-${clip.id.slice(-8)}.md`;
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
  return (await getClip(env.DB, clip.id))!;
}
