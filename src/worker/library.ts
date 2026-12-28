import { isValidKey, isValidPrefix } from '../shared/path';

const R2_DELETE_CHUNK = 500;

function isNoSuchTableError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? '');
  return /no such table/i.test(msg);
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  return origin !== null && origin === new URL(request.url).origin;
}

async function deleteR2Keys(bucket: R2Bucket, keys: string[]): Promise<void> {
  for (let i = 0; i < keys.length; i += R2_DELETE_CHUNK) {
    const chunk = keys.slice(i, i + R2_DELETE_CHUNK);
    if (chunk.length > 0) await bucket.delete(chunk);
  }
}

async function listAllR2Keys(bucket: R2Bucket, prefix: string): Promise<string[]> {
  const keys: string[] = [];
  let cursor: string | undefined;
  for (;;) {
    const listed = await bucket.list({ prefix, cursor, limit: 1000 });
    for (const obj of listed.objects ?? []) {
      if (obj.key.startsWith(prefix)) keys.push(obj.key);
    }
    if (!listed.truncated || !listed.cursor) break;
    cursor = listed.cursor;
  }
  return keys;
}

export async function deleteLibraryFile(env: Env, key: string): Promise<{ ok: true; path: string }> {
  if (!isValidKey(key)) throw new Error('非法文件路径');

  const keysToDelete = new Set<string>([key]);

  if (env.DB) {
    // Also clean matching clip rows and their .assets/<id>/ directories if this file came from clips.
    try {
      const { results } = await env.DB.prepare('SELECT id FROM clips WHERE file_path = ?').bind(key).all<{ id: string }>();
      for (const row of results ?? []) {
        const assetKeys = await listAllR2Keys(env.BUCKET, `剪藏/.assets/${row.id}/`);
        for (const assetKey of assetKeys) keysToDelete.add(assetKey);
      }
      if ((results ?? []).length > 0) {
        for (const row of results ?? []) {
          try {
            await env.DB.prepare('DELETE FROM clip_tags WHERE clip_id = ?').bind(row.id).run();
          } catch (error) {
            if (!isNoSuchTableError(error)) throw error;
          }
        }
        await env.DB.prepare('DELETE FROM clips WHERE file_path = ?').bind(key).run();
      }
    } catch (error) {
      if (!isNoSuchTableError(error)) throw error;
    }

    const statements = [
      'DELETE FROM reading_progress WHERE doc_path = ?',
      'DELETE FROM annotations WHERE doc_path = ?',
      'DELETE FROM qa_history WHERE doc_path = ?',
      'DELETE FROM translations WHERE doc_path = ?',
      'DELETE FROM translation_jobs WHERE doc_path = ?',
    ];
    for (const sql of statements) {
      try {
        await env.DB.prepare(sql).bind(key).run();
      } catch (error) {
        if (!isNoSuchTableError(error)) throw error;
      }
    }
  }

  await deleteR2Keys(env.BUCKET, Array.from(keysToDelete));
  return { ok: true, path: key };
}

export async function deleteLibraryFolder(
  env: Env,
  prefix: string,
): Promise<{ ok: true; prefix: string; deletedCount: number }> {
  if (!prefix || !prefix.endsWith('/') || !isValidPrefix(prefix)) {
    throw new Error('非法目录前缀');
  }

  const keys = await listAllR2Keys(env.BUCKET, prefix);
  await deleteR2Keys(env.BUCKET, keys);

  if (env.DB) {
    const pattern = `${escapeLike(prefix)}%`;
    const statements = [
      "DELETE FROM reading_progress WHERE doc_path LIKE ? ESCAPE '\\'",
      "DELETE FROM annotations WHERE doc_path LIKE ? ESCAPE '\\'",
      "DELETE FROM qa_history WHERE doc_path LIKE ? ESCAPE '\\'",
      "DELETE FROM translations WHERE doc_path LIKE ? ESCAPE '\\'",
      "DELETE FROM translation_jobs WHERE doc_path LIKE ? ESCAPE '\\'",
      "DELETE FROM clip_tags WHERE clip_id IN (SELECT id FROM clips WHERE file_path LIKE ? ESCAPE '\\')",
      "DELETE FROM clips WHERE file_path LIKE ? ESCAPE '\\'",
    ];
    for (const sql of statements) {
      try {
        await env.DB.prepare(sql).bind(pattern).run();
      } catch (error) {
        if (!isNoSuchTableError(error)) throw error;
      }
    }
  }

  return { ok: true, prefix, deletedCount: keys.length };
}
