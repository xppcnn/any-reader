import { prepareImageRefs } from '../../shared/clips';
import type { ExtractedClip } from './extract';
import { PermanentClipError } from './policy';

const X_STATUS_RE = /^\/(?:(i\/web|i)\/status|([A-Za-z0-9_]{1,30})\/(?:status|statuses|article))\/(\d{1,25})(?:\/|$)/i;
const MAX_THREAD_TWEETS = 10;

export interface ParsedXTarget {
  screenName: string;
  statusId: string;
}

export function parseXUrl(rawUrl: string): ParsedXTarget | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  const m = X_STATUS_RE.exec(url.pathname);
  if (!m) return null;
  const screenName = m[2] || 'i';
  const statusId = m[3] ?? '';
  if (!statusId) return null;
  return { screenName, statusId };
}

interface FxAuthor {
  name?: string;
  screen_name?: string;
}

interface FxPhoto {
  url?: string;
  altText?: string;
}

interface FxVideo {
  thumbnail_url?: string;
  url?: string;
}

interface FxArticleBlock {
  type?: string;
  text?: string;
  entityRanges?: Array<{ key?: number; offset?: number; length?: number }>;
}

interface FxArticleEntityValue {
  type?: string;
  data?: {
    url?: string;
    mediaId?: string;
    mediaItems?: Array<{ mediaId?: string }>;
  };
}

type FxArticleEntityEntry =
  | { key?: string | number; value?: FxArticleEntityValue; data?: FxArticleEntityValue['data'] }
  | FxArticleEntityValue;

interface FxArticle {
  title?: string;
  preview_text?: string;
  cover_media?: { media_info?: { original_img_url?: string } };
  media_entities?: Record<string, { media_info?: { original_img_url?: string } }>;
  content?: {
    blocks?: FxArticleBlock[];
    entityMap?: Record<string, FxArticleEntityEntry> | FxArticleEntityEntry[];
  };
}

interface FxTweet {
  id?: string;
  url?: string;
  text?: string;
  raw_text?: { text?: string; facets?: Array<{ type?: string; display?: string; replacement?: string; original?: string }> };
  author?: FxAuthor;
  created_at?: string;
  created_timestamp?: number;
  replying_to?: string | null;
  replying_to_status?: string | null;
  media?: { photos?: FxPhoto[]; videos?: FxVideo[] };
  quote?: FxTweet;
  article?: FxArticle | null;
}

interface FxResponse {
  code?: number;
  message?: string;
  tweet?: FxTweet;
}

interface VxResponse {
  tweetID?: string;
  tweetURL?: string;
  text?: string;
  user_name?: string;
  user_screen_name?: string;
  date?: string;
  date_epoch?: number;
  mediaURLs?: string[];
  media_extended?: Array<{ type?: string; url?: string; thumbnail_url?: string; altText?: string }>;
  qrt?: VxResponse | null;
  article?: { title?: string; preview_text?: string } | null;
}

function formatDate(timestamp?: number, fallback?: string): string {
  if (typeof timestamp === 'number' && Number.isFinite(timestamp) && timestamp > 0) {
    const ms = timestamp > 1e12 ? timestamp : timestamp * 1000;
    return new Date(ms).toISOString().slice(0, 10);
  }
  if (fallback) {
    const parsed = Date.parse(fallback);
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString().slice(0, 10);
  }
  return '';
}

function sanitizeLineText(text: string): string {
  return text.replace(/<\/?script\b[^>]*>/gi, '').replace(/\r\n?/g, '\n').trim();
}

function renderTweetBodyText(tweet: FxTweet): string {
  let text = tweet.raw_text?.text || tweet.text || '';
  for (const facet of tweet.raw_text?.facets ?? []) {
    if (facet.type === 'url' && facet.original && facet.replacement) {
      text = text.replaceAll(facet.original, facet.replacement);
    }
  }
  return sanitizeLineText(text);
}

function lookupArticleEntity(
  entityMap: Record<string, FxArticleEntityEntry> | FxArticleEntityEntry[] | undefined,
  key: number | string | undefined,
): FxArticleEntityValue | undefined {
  if (!entityMap || key === undefined) return undefined;
  const k = String(key);
  let entry: FxArticleEntityEntry | undefined;
  if (Array.isArray(entityMap)) {
    entry = entityMap.find((item) => item && 'key' in item && String(item.key) === k) ?? entityMap[Number(k)];
  } else {
    entry = entityMap[k];
  }
  if (!entry) return undefined;
  if ('value' in entry && entry.value) return entry.value;
  return entry as FxArticleEntityValue;
}

function renderArticleBlocks(article: FxArticle): string {
  const lines: string[] = [];
  const coverUrl = article.cover_media?.media_info?.original_img_url;
  if (coverUrl && /^https?:\/\//i.test(coverUrl)) {
    lines.push(`![封面](${coverUrl})`);
    lines.push('');
  }

  const blocks = article.content?.blocks ?? [];
  const entityMap = article.content?.entityMap;
  const mediaEntities = article.media_entities ?? {};

  if (blocks.length === 0) {
    if (article.preview_text) lines.push(sanitizeLineText(article.preview_text));
    return lines.join('\n').trim();
  }

  let orderedIndex = 0;
  for (const block of blocks) {
    const type = block.type ?? 'unstyled';
    if (type !== 'ordered-list-item') orderedIndex = 0;

    if (type === 'atomic') {
      for (const range of block.entityRanges ?? []) {
        const entity = lookupArticleEntity(entityMap, range.key);
        const mediaIds: string[] = [];
        for (const item of entity?.data?.mediaItems ?? []) {
          if (item.mediaId) mediaIds.push(item.mediaId);
        }
        if (entity?.data?.mediaId) mediaIds.push(entity.data.mediaId);
        for (const mediaId of mediaIds) {
          const url = mediaEntities[mediaId]?.media_info?.original_img_url;
          if (url && /^https?:\/\//i.test(url)) {
            lines.push(`![配图](${url})`);
            lines.push('');
          }
        }
      }
      continue;
    }

    const text = sanitizeLineText(block.text ?? '');
    if (!text) continue;
    if (type === 'header-one') lines.push(`# ${text}`, '');
    else if (type === 'header-two') lines.push(`## ${text}`, '');
    else if (type === 'header-three') lines.push(`### ${text}`, '');
    else if (type === 'blockquote') lines.push(`> ${text.replace(/\n/g, '\n> ')}`, '');
    else if (type === 'unordered-list-item') lines.push(`- ${text}`);
    else if (type === 'ordered-list-item') {
      orderedIndex += 1;
      lines.push(`${orderedIndex}. ${text}`);
    } else if (type === 'code-block') {
      lines.push('```', text, '```', '');
    } else {
      lines.push(text, '');
    }
  }
  return lines.join('\n').trim();
}

function renderSingleFxTweet(tweet: FxTweet, headingPrefix?: string): { markdown: string; hasVideo: boolean } {
  const parts: string[] = [];
  if (headingPrefix) parts.push(`### ${headingPrefix}`, '');

  const articleMd = tweet.article ? renderArticleBlocks(tweet.article) : '';
  if (articleMd) {
    parts.push(articleMd, '');
  } else {
    const body = renderTweetBodyText(tweet);
    if (body) parts.push(body, '');
  }

  for (const photo of tweet.media?.photos ?? []) {
    if (photo.url && /^https?:\/\//i.test(photo.url)) {
      const alt = (photo.altText || '配图').replace(/[\[\]\r\n]/g, ' ').slice(0, 120);
      parts.push(`![${alt}](${photo.url})`, '');
    }
  }

  let hasVideo = false;
  for (const video of tweet.media?.videos ?? []) {
    hasVideo = true;
    if (video.thumbnail_url && /^https?:\/\//i.test(video.thumbnail_url)) {
      parts.push(`![视频封面](${video.thumbnail_url})`, '');
    }
  }
  if (hasVideo) {
    parts.push('> 含视频内容，请点击原文链接观看。', '');
  }

  if (tweet.quote) {
    const qHandle = tweet.quote.author?.screen_name ? `@${tweet.quote.author.screen_name}` : '引用推文';
    const qName = tweet.quote.author?.name ? `${tweet.quote.author.name} (${qHandle})` : qHandle;
    const qText = renderTweetBodyText(tweet.quote);
    if (qText) {
      parts.push(`> **引用 ${qName}**`, `> ${qText.replace(/\n/g, '\n> ')}`, '');
    }
    for (const photo of tweet.quote.media?.photos ?? []) {
      if (photo.url && /^https?:\/\//i.test(photo.url)) {
        parts.push(`![引用配图](${photo.url})`, '');
      }
    }
  }

  return { markdown: parts.join('\n').trim(), hasVideo };
}

async function fetchFxTweet(screenName: string, statusId: string): Promise<{ ok: true; tweet: FxTweet } | { ok: false; permanent: boolean; message: string }> {
  const url = `https://api.fxtwitter.com/${encodeURIComponent(screenName)}/status/${encodeURIComponent(statusId)}`;
  let res: Response;
  try {
    res = await fetch(url, {
      headers: { 'User-Agent': 'AnyReader/1.0', Accept: 'application/json' },
      signal: AbortSignal.timeout(12000),
    });
  } catch {
    return { ok: false, permanent: false, message: '无法连接 FxTwitter 接口' };
  }
  if (res.status === 404) {
    return { ok: false, permanent: true, message: '该 X 推文不存在或仅限登录可见，已保留原始链接' };
  }
  if (res.status === 401 || res.status === 403) {
    // Only treat as permanent when JSON confirms tweet-level private/not-found; WAF/rate-limit 403 falls back to VxTwitter.
    try {
      const errData = (await res.json()) as FxResponse;
      if (errData.code === 404 || errData.code === 401 || errData.message === 'NOT_FOUND' || errData.message === 'PRIVATE_TWEET') {
        return { ok: false, permanent: true, message: '该 X 推文不存在或仅限登录可见，已保留原始链接' };
      }
    } catch {
      // non-JSON 403 (e.g. Cloudflare WAF) -> retry via fallback
    }
    return { ok: false, permanent: false, message: `FxTwitter 返回 ${res.status}` };
  }
  if (!res.ok) {
    return { ok: false, permanent: false, message: `FxTwitter 返回 ${res.status}` };
  }
  let data: FxResponse;
  try {
    data = (await res.json()) as FxResponse;
  } catch {
    return { ok: false, permanent: false, message: 'FxTwitter 返回数据格式异常' };
  }
  if (data.code === 404 || data.code === 401 || data.message === 'NOT_FOUND' || data.message === 'PRIVATE_TWEET') {
    return { ok: false, permanent: true, message: '该 X 推文不存在或仅限登录可见，已保留原始链接' };
  }
  if (!data.tweet) {
    return { ok: false, permanent: false, message: 'FxTwitter 未返回推文数据' };
  }
  return { ok: true, tweet: data.tweet };
}

function vxToFxTweet(vx: VxResponse): FxTweet {
  const photos: FxPhoto[] = [];
  const videos: FxVideo[] = [];
  if (Array.isArray(vx.media_extended) && vx.media_extended.length > 0) {
    for (const item of vx.media_extended) {
      if (item.type === 'image' && item.url) photos.push({ url: item.url, altText: item.altText });
      else if (item.thumbnail_url) videos.push({ thumbnail_url: item.thumbnail_url, url: item.url });
    }
  } else {
    for (const url of vx.mediaURLs ?? []) {
      if (/\.(?:png|jpe?g|webp|gif)(?:\?|$)/i.test(url) || url.includes('pbs.twimg.com/media')) {
        photos.push({ url });
      }
    }
  }
  return {
    id: vx.tweetID,
    url: vx.tweetURL,
    text: vx.text ?? '',
    author: { name: vx.user_name, screen_name: vx.user_screen_name },
    created_at: vx.date,
    created_timestamp: vx.date_epoch,
    media: { photos, videos },
    quote: vx.qrt ? vxToFxTweet(vx.qrt) : undefined,
    article: vx.article ? { title: vx.article.title, preview_text: vx.article.preview_text } : null,
  };
}

async function fetchVxTweet(screenName: string, statusId: string): Promise<{ ok: true; tweet: FxTweet } | { ok: false; permanent: boolean; message: string }> {
  const url = `https://api.vxtwitter.com/${encodeURIComponent(screenName)}/status/${encodeURIComponent(statusId)}`;
  let res: Response;
  try {
    res = await fetch(url, {
      headers: { 'User-Agent': 'AnyReader/1.0', Accept: 'application/json' },
      signal: AbortSignal.timeout(12000),
    });
  } catch {
    return { ok: false, permanent: false, message: '无法连接 VxTwitter 备用接口' };
  }
  if (res.status === 404) {
    return { ok: false, permanent: true, message: '该 X 推文不存在或仅限登录可见，已保留原始链接' };
  }
  if (res.status === 401 || res.status === 403) {
    // Only treat as permanent when JSON confirms tweet-level private/not-found; WAF/rate-limit 403 falls back to VxTwitter.
    try {
      const errData = (await res.json()) as FxResponse;
      if (errData.code === 404 || errData.code === 401 || errData.message === 'NOT_FOUND' || errData.message === 'PRIVATE_TWEET') {
        return { ok: false, permanent: true, message: '该 X 推文不存在或仅限登录可见，已保留原始链接' };
      }
    } catch {
      // non-JSON 403 (e.g. Cloudflare WAF) -> retry via fallback
    }
    return { ok: false, permanent: false, message: `VxTwitter 返回 ${res.status}` };
  }
  if (!res.ok) return { ok: false, permanent: false, message: `VxTwitter 返回 ${res.status}` };
  try {
    const data = (await res.json()) as VxResponse;
    if (!data.text && !data.article && !(data.mediaURLs?.length) && !(data.media_extended?.length)) {
      return { ok: false, permanent: false, message: 'VxTwitter 未返回有效推文正文' };
    }
    return { ok: true, tweet: vxToFxTweet(data) };
  } catch {
    return { ok: false, permanent: false, message: 'VxTwitter 返回数据格式异常' };
  }
}

function buildXTitle(firstTweet: FxTweet): string {
  if (firstTweet.article?.title?.trim()) return firstTweet.article.title.trim().slice(0, 300);
  const handle = firstTweet.author?.screen_name ? `@${firstTweet.author.screen_name}` : 'X 推文';
  const snippet = renderTweetBodyText(firstTweet)
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 48);
  return snippet ? `${handle}：${snippet}` : handle;
}

/** Fetches a public X post, Note Tweet, X Article, or self-reply thread via FxTwitter (primary) -> VxTwitter (fallback). */
export async function fetchXClip(rawUrl: string): Promise<ExtractedClip> {
  const parsed = parseXUrl(rawUrl);
  if (!parsed) throw new PermanentClipError('暂仅支持 X 单条推文或文章链接（/status/ 或 /article/）');

  let primary = await fetchFxTweet(parsed.screenName, parsed.statusId);
  let usedFx = primary.ok;
  if (!primary.ok) {
    if (primary.permanent) throw new PermanentClipError(primary.message);
    const fallback = await fetchVxTweet(parsed.screenName, parsed.statusId);
    if (!fallback.ok) {
      if (fallback.permanent) throw new PermanentClipError(fallback.message);
      throw new Error(`${primary.message}；备用接口也失败（${fallback.message}），已保留原始链接`);
    }
    primary = fallback;
    usedFx = false;
  }

  const chain: FxTweet[] = [primary.tweet];
  const warnings: string[] = [];
  const authorHandle = (primary.tweet.author?.screen_name ?? '').toLowerCase();
  const visitedIds = new Set<string>([primary.tweet.id ?? parsed.statusId]);

  // Walk upward through self-replies when FxTwitter reports the parent status of the same author.
  if (usedFx && authorHandle) {
    let cursor = primary.tweet;
    while (chain.length < MAX_THREAD_TWEETS) {
      const parentId = cursor.replying_to_status?.trim();
      const replyingTo = cursor.replying_to?.trim().toLowerCase();
      if (!parentId || replyingTo !== authorHandle || visitedIds.has(parentId)) break;
      visitedIds.add(parentId);
      const parent = await fetchFxTweet(authorHandle, parentId);
      if (!parent.ok) {
        warnings.push('串文向上回溯中途中断，已保存已获取部分');
        break;
      }
      if ((parent.tweet.author?.screen_name ?? '').toLowerCase() !== authorHandle) break;
      chain.push(parent.tweet);
      cursor = parent.tweet;
    }
    if (chain.length === MAX_THREAD_TWEETS && cursor.replying_to_status && cursor.replying_to?.toLowerCase() === authorHandle) {
      warnings.push(`自回复串文已达单次上限（${MAX_THREAD_TWEETS} 条），更早内容请查看原文`);
    }
  }

  chain.reverse(); // chronological order

  const first = chain[0]!;
  const authorName = first.author?.name?.trim() || first.author?.screen_name || 'X';
  const handle = first.author?.screen_name ? `@${first.author.screen_name}` : '';
  const dateStr = formatDate(first.created_timestamp, first.created_at);
  const metaLine = [authorName, handle ? `(${handle})` : '', dateStr ? `· ${dateStr}` : ''].filter(Boolean).join(' ');

  const sections: string[] = [`> ${metaLine}`, ''];
  if (chain.length === 1) {
    const rendered = renderSingleFxTweet(first);
    if (rendered.markdown) sections.push(rendered.markdown);
  } else {
    chain.forEach((tweet, idx) => {
      const rendered = renderSingleFxTweet(tweet, `${idx + 1}/${chain.length}`);
      if (rendered.markdown) sections.push(rendered.markdown, '');
    });
  }

  const rawMarkdown = sections.join('\n').trim();
  if (!rawMarkdown) throw new PermanentClipError('未能提取 X 推文正文，已保留原始链接');

  const prepared = prepareImageRefs(rawMarkdown, 'https://x.com/', 'linked');
  return {
    title: buildXTitle(first),
    markdown: prepared.markdown,
    warnings,
    images: prepared.images,
  };
}
