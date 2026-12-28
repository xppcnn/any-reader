import type { Hono } from 'hono';
import { requireOwner } from '../auth';
import { isAiConfigured } from '../ai';
import {
  applyImageDefinitions,
  imageWarning,
  normalizeClipUrl,
  type ClipReadFilter,
  type ClipSourceKind,
} from '../../shared/clips';
import { generateClipTags } from './autotag';
import { isPermanentClipError } from './policy';
import {
  attachClipProgress,
  attachClipTags,
  attachClipTranslations,
  createClip,
  deleteClip,
  deleteClipTag,
  getClip,
  getClipCounts,
  hasAnyClipTags,
  listAllTagNames,
  listClips,
  listClipTagSummaries,
  mergeAiClipTags,
  migrateImageAssetKeys,
  queueArchiveClipImages,
  refetchClip,
  renameOrMergeClipTag,
  retryClip,
  saveClipMarkdown,
  setClipTags,
  type ClipListMode,
} from './store';

const UUID = /^[a-z0-9-]{8,64}$/;
const VALID_SOURCES = new Set<ClipSourceKind>(['web', 'wechat', 'x']);
const VALID_READ = new Set<ClipReadFilter>(['unread', 'reading', 'done']);

function allowedOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  return origin !== null && origin === new URL(request.url).origin;
}

export function registerClipRoutes(app: Hono<{ Bindings: Env }>): void {
  app.get('/api/clips', requireOwner, async (c) => {
    const archivedParam = c.req.query('archived');
    const mode: ClipListMode = archivedParam === 'only' ? 'archived' : archivedParam === '1' ? 'all' : 'active';
    const rawLimit = Number(c.req.query('limit'));
    const rawOffset = Number(c.req.query('offset'));
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : 50;
    const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? rawOffset : 0;
    const tags = c.req.queries('tag') ?? [];
    const untagged = c.req.query('untagged') === '1';
    const hasFile = c.req.query('hasFile') === '1';
    const q = c.req.query('q') ?? '';
    const rawSource = c.req.query('source') ?? '';
    const source = VALID_SOURCES.has(rawSource as ClipSourceKind) ? (rawSource as ClipSourceKind) : undefined;
    const status = c.req.query('status') === 'failed' ? 'failed' : undefined;
    const rawRead = c.req.query('read') ?? '';
    const read = VALID_READ.has(rawRead as ClipReadFilter) ? (rawRead as ClipReadFilter) : undefined;

    const [{ clips, hasMore }, counts, tagSummaries] = await Promise.all([
      listClips(c.env.DB, mode, { limit, offset, tags, untagged, hasFile, q, source, status, read }),
      getClipCounts(c.env.DB, mode),
      listClipTagSummaries(c.env.DB, mode),
    ]);
    const withTags = await attachClipTags(c.env.DB, clips);
    const withTranslations = await attachClipTranslations(c.env.DB, withTags);
    const enriched = await attachClipProgress(c.env.DB, withTranslations);
    return c.json({ clips: enriched, counts, tags: tagSummaries, hasMore });
  });

  app.post('/api/clips', requireOwner, async (c) => {
    if (!allowedOrigin(c.req.raw)) return c.json({ error: '请求来源无效' }, 403);
    let body: { url?: unknown; tags?: unknown };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: '请求体格式错误' }, 400);
    }
    if (typeof body.url !== 'string') return c.json({ error: '请输入网页地址' }, 400);
    const canonical = normalizeClipUrl(body.url);
    if (!canonical) return c.json({ error: '只支持不含账号密码的 HTTP(S) 网页地址' }, 400);
    const now = Date.now();
    const { clip, created } = await createClip(c.env.DB, canonical, canonical, now, body.tags);
    if (created && c.env.CLIPS_QUEUE) {
      try {
        await c.env.CLIPS_QUEUE.send({ clipId: clip.id, version: 1, attempt: 0 });
      } catch {
        /* link is durable; scheduled scanner retries delivery */
      }
    }
    return c.json({ clip, created }, created ? 201 : 200);
  });

  app.put('/api/clips/:id/tags', requireOwner, async (c) => {
    if (!allowedOrigin(c.req.raw)) return c.json({ error: '请求来源无效' }, 403);
    const id = c.req.param('id');
    if (!UUID.test(id)) return c.json({ error: '非法收藏 ID' }, 400);
    const existing = await getClip(c.env.DB, id);
    if (!existing) return c.json({ error: '收藏不存在' }, 404);
    let body: { tags?: unknown };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: '请求体格式错误' }, 400);
    }
    if (!Array.isArray(body.tags)) return c.json({ error: '标签格式错误' }, 400);
    const tags = await setClipTags(c.env.DB, id, body.tags, 'user', Date.now());
    const updated = await getClip(c.env.DB, id);
    return c.json({ clip: updated ?? { ...existing, tags } });
  });

  app.post('/api/clips/:id/auto-tag', requireOwner, async (c) => {
    if (!allowedOrigin(c.req.raw)) return c.json({ error: '请求来源无效' }, 403);
    const id = c.req.param('id');
    if (!UUID.test(id)) return c.json({ error: '非法收藏 ID' }, 400);
    if (!isAiConfigured(c.env)) return c.json({ error: '服务端未配置 AI 模型' }, 503);
    const clip = await getClip(c.env.DB, id);
    if (!clip) return c.json({ error: '收藏不存在' }, 404);
    if (!clip.filePath) return c.json({ error: '正文尚未保存，暂时无法自动打标' }, 400);
    const object = await c.env.BUCKET.get(clip.filePath);
    if (!object) return c.json({ error: '已保存的正文文件不存在' }, 404);
    try {
      const markdown = await object.text();
      const existingTags = await listAllTagNames(c.env.DB);
      const suggested = await generateClipTags(c.env, {
        title: clip.title,
        sourceUrl: clip.sourceUrl,
        markdown,
        existingTags,
      });
      const { addedTags } = await mergeAiClipTags(c.env.DB, clip.id, suggested, Date.now());
      const updated = (await getClip(c.env.DB, clip.id)) ?? clip;
      return c.json({ clip: updated, addedTags });
    } catch (error) {
      return c.json({ error: error instanceof Error && error.message ? error.message : 'AI 自动打标失败，请稍后重试' }, 502);
    }
  });

  app.patch('/api/clip-tags', requireOwner, async (c) => {
    if (!allowedOrigin(c.req.raw)) return c.json({ error: '请求来源无效' }, 403);
    let body: { from?: unknown; to?: unknown };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: '请求体格式错误' }, 400);
    }
    if (typeof body.from !== 'string' || typeof body.to !== 'string') {
      return c.json({ error: '请提供原标签名与新标签名' }, 400);
    }
    const result = await renameOrMergeClipTag(c.env.DB, body.from, body.to);
    if (!result.ok) return c.json({ error: result.error }, 400);
    return c.json(result);
  });

  app.delete('/api/clip-tags', requireOwner, async (c) => {
    if (!allowedOrigin(c.req.raw)) return c.json({ error: '请求来源无效' }, 403);
    const rawTag = c.req.query('tag') ?? '';
    const deleted = await deleteClipTag(c.env.DB, rawTag);
    if (!deleted) return c.json({ error: '非法标签名' }, 400);
    return c.json({ ok: true, tag: deleted });
  });

  app.post('/api/clips/:id/retry', requireOwner, async (c) => {
    if (!allowedOrigin(c.req.raw)) return c.json({ error: '请求来源无效' }, 403);
    if (!UUID.test(c.req.param('id'))) return c.json({ error: '非法收藏 ID' }, 400);
    const clip = await retryClip(c.env.DB, c.req.param('id'), Date.now());
    if (!clip) return c.json({ error: '收藏不存在' }, 404);
    if (c.env.CLIPS_QUEUE) {
      try {
        await c.env.CLIPS_QUEUE.send({ clipId: clip.id, version: clip.version, attempt: 0 });
      } catch {
        /* scanner retries */
      }
    }
    const { version: _version, ...record } = clip;
    return c.json({ clip: record });
  });

  app.post('/api/clips/:id/refetch', requireOwner, async (c) => {
    if (!allowedOrigin(c.req.raw)) return c.json({ error: '请求来源无效' }, 403);
    if (!UUID.test(c.req.param('id'))) return c.json({ error: '非法收藏 ID' }, 400);
    const clip = await refetchClip(c.env.DB, c.req.param('id'), Date.now());
    if (!clip) return c.json({ error: '收藏不存在' }, 404);
    if (c.env.CLIPS_QUEUE) {
      try {
        await c.env.CLIPS_QUEUE.send({ clipId: clip.id, version: clip.version, attempt: 0, refetch: true });
      } catch {
        /* scanner retries */
      }
    }
    const { version: _version, ...record } = clip;
    return c.json({ clip: record });
  });

  app.post('/api/clips/:id/archive-images', requireOwner, async (c) => {
    if (!allowedOrigin(c.req.raw)) return c.json({ error: '请求来源无效' }, 403);
    if (!UUID.test(c.req.param('id'))) return c.json({ error: '非法收藏 ID' }, 400);
    const queued = await queueArchiveClipImages(c.env.DB, c.req.param('id'), Date.now());
    if ('error' in queued) return c.json({ error: queued.error }, queued.status);
    if (queued.enqueued && c.env.CLIPS_QUEUE) {
      try {
        await c.env.CLIPS_QUEUE.send({ clipId: queued.clip.id, version: queued.version, attempt: 0 });
      } catch {
        /* scanner retries */
      }
    }
    return c.json({ clip: queued.clip });
  });

  app.put('/api/clips/:id/content', requireOwner, async (c) => {
    if (!allowedOrigin(c.req.raw)) return c.json({ error: '请求来源无效' }, 403);
    const id = c.req.param('id');
    if (!UUID.test(id)) return c.json({ error: '非法收藏 ID' }, 400);
    const clip = await getClip(c.env.DB, id);
    if (!clip) return c.json({ error: '收藏不存在' }, 404);
    let body: { title?: unknown; markdown?: unknown };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: '请求体格式错误' }, 400);
    }
    if (typeof body.markdown !== 'string' || !body.markdown.trim() || body.markdown.length > 400_000) {
      return c.json({ error: '请粘贴 1–400000 字的正文' }, 400);
    }
    const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 300) : clip.title;
    try {
      const saved = await saveClipMarkdown(c.env, clip, title, body.markdown.trim(), ['正文由手动补录'], 'partial', Date.now());
      return c.json({ clip: saved });
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : '保存正文失败' }, 500);
    }
  });

  app.patch('/api/clips/:id/archive', requireOwner, async (c) => {
    if (!allowedOrigin(c.req.raw)) return c.json({ error: '请求来源无效' }, 403);
    const id = c.req.param('id');
    if (!UUID.test(id)) return c.json({ error: '非法收藏 ID' }, 400);
    let body: { archived?: unknown };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: '请求体格式错误' }, 400);
    }
    if (typeof body.archived !== 'boolean') return c.json({ error: '参数错误' }, 400);
    await c.env.DB.prepare('UPDATE clips SET archived_at = ?, updated_at = ? WHERE id = ?')
      .bind(body.archived ? Date.now() : null, Date.now(), id)
      .run();
    const clip = await getClip(c.env.DB, id);
    return clip ? c.json({ clip }) : c.json({ error: '收藏不存在' }, 404);
  });

  app.delete('/api/clips/:id', requireOwner, async (c) => {
    if (!allowedOrigin(c.req.raw)) return c.json({ error: '请求来源无效' }, 403);
    const id = c.req.param('id');
    if (!UUID.test(id)) return c.json({ error: '非法收藏 ID' }, 400);
    const deleted = await deleteClip(c.env, id);
    if (!deleted) return c.json({ error: '收藏不存在' }, 404);
    return c.json({ ok: true, id });
  });
}

export interface ClipJob {
  clipId: string;
  version: number;
  attempt?: number;
  refetch?: boolean;
}

export async function processClip(env: Env, job: ClipJob): Promise<void> {
  const now = Date.now();
  const claimed = await env.DB.prepare(
    "UPDATE clips SET status = 'processing', attempts = attempts + 1, lease_until = ?, updated_at = ? WHERE id = ? AND version = ? AND (status = 'queued' OR (status = 'processing' AND lease_until < ?)) RETURNING *",
  )
    .bind(now + 5 * 60_000, now, job.clipId, job.version, now)
    .first<{ id: string; file_path: string; attempts: number }>();
  if (!claimed) return;
  try {
    const clip = await getClip(env.DB, job.clipId);
    if (!clip) return;
    const { saveClipImages } = await import('./images');
    const allowlist = env.CLIP_ALLOWED_HOSTS ?? '';
    if (claimed.file_path && !job.refetch) {
      const object = await env.BUCKET.get(claimed.file_path);
      if (!object) throw new Error('已保存的正文文件不存在');
      const prevSavedRefs = new Set(clip.images.filter((img) => img.status === 'saved').map((img) => img.ref));
      const images = await saveClipImages(env, clip.id, clip.images, allowlist);
      const newlySaved = images.filter((img) => img.status === 'saved' && !prevSavedRefs.has(img.ref));
      const warning = imageWarning(images);
      const warnings = [...clip.warnings.filter((item) => !item.includes('张配图')), ...(warning ? [warning] : [])];
      const currentVersion = await env.DB.prepare('SELECT version FROM clips WHERE id = ?')
        .bind(clip.id)
        .first<{ version: number }>();
      if (!currentVersion || currentVersion.version !== job.version) return;
      const updated = applyImageDefinitions(await object.text(), images);
      await env.BUCKET.put(claimed.file_path, updated, { httpMetadata: { contentType: 'text/markdown; charset=utf-8' } });
      await migrateImageAssetKeys(env.DB, claimed.file_path, newlySaved);
      await env.DB.prepare(
        "UPDATE clips SET status = ?, warnings = ?, images = ?, error = '', lease_until = 0, updated_at = ? WHERE id = ? AND version = ?",
      )
        .bind(warnings.length ? 'partial' : 'ready', JSON.stringify(warnings), JSON.stringify(images), Date.now(), clip.id, job.version)
        .run();
      return;
    }
    const { fetchArticle } = await import('./extract');
    const article = await fetchArticle(clip.sourceUrl, allowlist, clip.id);
    const savedMarkdown = applyImageDefinitions(article.markdown, article.images);
    await saveClipMarkdown(
      env,
      clip,
      article.title,
      savedMarkdown,
      article.warnings,
      article.warnings.length ? 'partial' : 'ready',
      Date.now(),
      article.images,
    );

    // Best-effort automatic AI tagging: only when AI is configured and the clip has no tags yet.
    if (isAiConfigured(env)) {
      try {
        const alreadyTagged = await hasAnyClipTags(env.DB, clip.id);
        if (!alreadyTagged) {
          const existingTags = await listAllTagNames(env.DB);
          const aiTags = await generateClipTags(env, {
            title: article.title,
            sourceUrl: clip.sourceUrl,
            markdown: savedMarkdown,
            existingTags,
          });
          if (aiTags.length > 0 && !(await hasAnyClipTags(env.DB, clip.id))) {
            await mergeAiClipTags(env.DB, clip.id, aiTags, Date.now());
          }
        }
      } catch {
        // AI auto-tag failure must never degrade a successfully saved clip.
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 300) : '正文提取失败';
    const permanent = isPermanentClipError(error);
    const final = permanent || claimed.attempts >= 3;
    await env.DB.prepare("UPDATE clips SET status = ?, error = ?, lease_until = 0, updated_at = ? WHERE id = ? AND version = ?")
      .bind(final ? 'failed' : 'queued', message, Date.now(), job.clipId, job.version)
      .run();
    if (!permanent) throw error;
  }
}

export async function sweepClips(env: Env): Promise<void> {
  const cutoff = Date.now() - 60_000;
  const { results } = await env.DB.prepare(
    "SELECT id, version FROM clips WHERE version > 0 AND attempts < 3 AND ((status = 'queued' AND updated_at < ?) OR (status = 'processing' AND lease_until < ?)) LIMIT 20",
  )
    .bind(cutoff, Date.now())
    .all<{ id: string; version: number }>();
  for (const row of results) {
    try {
      await env.CLIPS_QUEUE?.send({ clipId: row.id, version: row.version, attempt: 0 });
    } catch {
      /* next sweep */
    }
  }
}
