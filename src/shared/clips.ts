import type { TranslationJobStatus } from './translation';

export type ClipStatus = 'queued' | 'processing' | 'ready' | 'partial' | 'failed';
export type ClipSourceKind = 'x' | 'wechat' | 'web';
export type ClipTagSource = 'user' | 'ai';
export type ClipReadFilter = 'unread' | 'reading' | 'done';

export const MAX_CLIP_TAGS = 5;
export const MAX_CLIP_TAG_LENGTH = 24;

export interface ClipTagSummary {
  name: string;
  count: number;
}

export interface ClipImage {
  source: string;
  ref: string;
  status: 'linked' | 'pending' | 'saved' | 'failed';
  key: string;
  error: string;
}

export interface ClipTranslationState {
  cachedCount: number;
  jobId: string | null;
  jobStatus: TranslationJobStatus | null;
  doneCount: number;
  totalCount: number;
  failedCount: number;
  error: string;
}

export interface ClipProgressState {
  fraction: number;
  updatedAt: number;
}

export interface ClipRecord {
  id: string;
  sourceUrl: string;
  title: string;
  status: ClipStatus;
  filePath: string;
  createdAt: number;
  updatedAt: number;
  error: string;
  warnings: string[];
  images: ClipImage[];
  archivedAt: number | null;
  translation?: ClipTranslationState | null;
  progress?: ClipProgressState | null;
  tags?: string[];
}

export interface ClipsResponse {
  clips: ClipRecord[];
  counts?: { active: number; archived: number; untagged?: number; untaggedReady?: number };
  tags?: ClipTagSummary[];
  hasMore?: boolean;
}

const TRACKING = /^(utm_[a-z]+|fbclid|gclid|mc_cid|mc_eid|ref)$/i;
const WECHAT_TRACKING = /^(chksm|mpshare|scene|srcid|sharer_shareinfo|sharer_shareinfo_first|poc_token|exportkey|pass_ticket|wx_header|from|isappinstalled)$/i;
const X_HOSTS = new Set(['x.com', 'www.x.com', 'mobile.x.com', 'twitter.com', 'www.twitter.com', 'mobile.twitter.com']);
const X_TRACKING = /^(s|t|ref_src|ref_url|mx)$/i;
const MMBIZ_HTTP_RE = /^http:\/\/(mmbiz\.qpic\.cn|mmbiz\.qlogo\.cn)\//i;

export function upgradeKnownHttpsImage(url: string): string {
  return url.replace(MMBIZ_HTTP_RE, 'https://$1/');
}

export function isXHost(hostname: string): boolean {
  return X_HOSTS.has(hostname.toLowerCase());
}

export function detectClipSourceKind(rawUrl: string): ClipSourceKind {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    if (isXHost(host)) return 'x';
    if (host === 'mp.weixin.qq.com') return 'wechat';
  } catch {
    // ignore malformed URL
  }
  return 'web';
}

/** Accepts only public HTTP(S) article URLs, without credentials. */
export function normalizeClipUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 4096) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password) return null;
  url.hash = '';
  url.hostname = url.hostname.toLowerCase();
  url.port = url.port === '443' && url.protocol === 'https:' ? '' : url.port;

  const isX = isXHost(url.hostname);
  const isWechat = url.hostname === 'mp.weixin.qq.com';

  if (isX) {
    url.protocol = 'https:';
    url.hostname = 'x.com';
    url.port = '';
  }

  const kept: Array<[string, string]> = [];
  for (const [key, value] of url.searchParams) {
    if (TRACKING.test(key)) continue;
    if (isWechat && WECHAT_TRACKING.test(key)) continue;
    if (isX && X_TRACKING.test(key)) continue;
    kept.push([key, value]);
  }
  kept.sort(([a, av], [b, bv]) => a.localeCompare(b) || av.localeCompare(bv));
  url.search = '';
  for (const [key, value] of kept) url.searchParams.append(key, value);
  if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, '');
  return url.href;
}

function trimTrailingUrlPunctuation(candidate: string): string {
  let clean = candidate;
  for (;;) {
    const withoutPunct = clean.replace(/[,.;!?，。；！？）]+$/, '');
    if (withoutPunct !== clean) {
      clean = withoutPunct;
      continue;
    }
    if (clean.endsWith(')')) {
      const opens = (clean.match(/\(/g) ?? []).length;
      const closes = (clean.match(/\)/g) ?? []).length;
      if (closes > opens) {
        clean = clean.slice(0, -1);
        continue;
      }
    }
    break;
  }
  return clean;
}

/** Android often shares links in text/title rather than url. */
export function extractSharedUrls(params: URLSearchParams): string[] {
  const found = new Set<string>();
  for (const key of ['url', 'clip', 'text', 'title']) {
    const value = params.get(key) ?? '';
    if (!value) continue;
    for (const candidate of value.match(/https?:\/\/[^\s<>"']+/gi) ?? []) {
      const clean = trimTrailingUrlPunctuation(candidate);
      const url = normalizeClipUrl(clean);
      if (url) found.add(url);
      if (found.size >= 5) return [...found];
    }
  }
  return [...found];
}

/** Extracts the first normalized HTTP(S) URL from arbitrary clipboard text (e.g. WeChat / X share copy). */
export function extractFirstUrlFromText(text: string): string | null {
  for (const candidate of text.match(/https?:\/\/[^\s<>"']+/gi) ?? []) {
    const clean = trimTrailingUrlPunctuation(candidate);
    const url = normalizeClipUrl(clean);
    if (url) return url;
  }
  return null;
}

export function prepareImageRefs(
  markdown: string,
  baseUrl: string,
  initialStatus: 'linked' | 'pending' = 'linked',
): { markdown: string; images: ClipImage[] } {
  const bySource = new Map<string, ClipImage>();
  const body = markdown.replace(/!\[([^\]]*)\]\((<?)([^\s>)]+)(?:>?)(?:\s+"[^"]*")?\)/gi, (whole, alt: string, _lt: string, rawSrc: string) => {
    const src = rawSrc.replace(/^<|>$/g, '');
    if (!src || src.startsWith('data:') || src.startsWith('#')) return whole;
    let source: string;
    try {
      const url = new URL(src, baseUrl);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') return whole;
      url.hash = '';
      source = upgradeKnownHttpsImage(url.href);
    } catch { return whole; }
    let image = bySource.get(source);
    if (!image) {
      const ref = `clip-img-${bySource.size + 1}`;
      image = { source, ref, status: initialStatus, key: '', error: '' };
      bySource.set(source, image);
    }
    return `![${alt.replace(/[\[\]]/g, ' ')}][${image.ref}]`;
  });
  const images = [...bySource.values()];
  return { markdown: applyImageDefinitions(body, images), images };
}

// A valid inline image that makes no network request while a picture is missing during explicit R2 archiving.
const UNSAVED_IMAGE = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
const FOOTER_RE = /\n*<!-- clip-unsaved-images:start -->[\s\S]*?<!-- clip-unsaved-images:end -->/g;

/** Reference definitions live at the tail, so archiving/retries never move body anchors. */
export function applyImageDefinitions(markdown: string, images: ClipImage[]): string {
  const body = markdown.replace(FOOTER_RE, '').replace(/\n*^\[clip-img-\d+\]: .*$/gm, '').trimEnd();
  if (images.length === 0) return body;
  const lines = images.map((image) => {
    if (image.status === 'saved' && image.key) {
      return `[${image.ref}]: <${image.key.replace(/^剪藏\//, '')}>`;
    }
    if (image.status === 'linked') {
      return `[${image.ref}]: <${image.source}>`;
    }
    return `[${image.ref}]: <${UNSAVED_IMAGE}>`;
  });
  const unsaved = images.filter((image) => image.status === 'pending' || image.status === 'failed');
  if (unsaved.length === 0) return `${body}\n\n${lines.join('\n')}`;
  // Keep original links clickable, but never as img src while archiving failed/pending: viewing must not ping external hosts.
  const links = unsaved.map((image) => {
    const number = image.ref.replace('clip-img-', '');
    return `- 配图 ${number}：[查看原图](<${image.source}>)`;
  });
  return `${body}\n\n${lines.join('\n')}\n\n<!-- clip-unsaved-images:start -->\n**${unsaved.length} 张配图尚未保存到 R2，未自动加载外链，可稍后补齐：**\n\n${links.join('\n')}\n<!-- clip-unsaved-images:end -->`;
}

export function imageWarning(images: ClipImage[]): string {
  const unsaved = images.filter((image) => image.status === 'pending' || image.status === 'failed');
  return unsaved.length ? `${unsaved.length} 张配图尚未保存到 R2，未自动加载外链；可稍后重试补图` : '';
}

export function safeClipTitle(title: string): string {
  return title
    .normalize('NFKC')
    .replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 64) || '未命名剪藏';
}

const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;

/** Normalizes a single clip tag: strips leading #, collapses spaces, rejects control chars or >24 chars. */
export function normalizeClipTag(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  if (CONTROL_CHARS_RE.test(raw)) return null;
  const cleaned = raw
    .trim()
    .replace(/^#+/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || cleaned.length > MAX_CLIP_TAG_LENGTH) return null;
  return cleaned;
}

/** Normalizes a list of clip tags with case-insensitive dedup, preferring existing tag casing, capped at MAX_CLIP_TAGS. */
export function normalizeClipTagList(raw: unknown, existingTags: string[] = [], limit = MAX_CLIP_TAGS): string[] {
  if (!Array.isArray(raw)) return [];
  const canonicalByLower = new Map<string, string>();
  for (const tag of existingTags) {
    const clean = normalizeClipTag(tag);
    if (clean && !canonicalByLower.has(clean.toLowerCase())) {
      canonicalByLower.set(clean.toLowerCase(), clean);
    }
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const clean = normalizeClipTag(item);
    if (!clean) continue;
    const lower = clean.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    out.push(canonicalByLower.get(lower) ?? clean);
    if (out.length >= limit) break;
  }
  return out;
}
