export type ClipStatus = 'queued' | 'processing' | 'ready' | 'partial' | 'failed';

export interface ClipImage {
  source: string;
  ref: string;
  status: 'pending' | 'saved' | 'failed';
  key: string;
  error: string;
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
}

export interface ClipsResponse {
  clips: ClipRecord[];
}

const TRACKING = /^(utm_[a-z]+|fbclid|gclid|mc_cid|mc_eid|ref)$/i;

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
  const kept: Array<[string, string]> = [];
  for (const [key, value] of url.searchParams) if (!TRACKING.test(key)) kept.push([key, value]);
  kept.sort(([a, av], [b, bv]) => a.localeCompare(b) || av.localeCompare(bv));
  url.search = '';
  for (const [key, value] of kept) url.searchParams.append(key, value);
  if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, '');
  return url.href;
}

/** Android often shares links in text/title rather than url. */
export function extractSharedUrls(params: URLSearchParams): string[] {
  const found = new Set<string>();
  for (const key of ['url', 'clip', 'text', 'title']) {
    const value = params.get(key) ?? '';
    if (!value) continue;
    for (const candidate of value.match(/https?:\/\/[^\s<>"']+/gi) ?? []) {
      const clean = candidate.replace(/[),.;!?，。；！？）]+$/, '');
      const url = normalizeClipUrl(clean);
      if (url) found.add(url);
      if (found.size >= 5) return [...found];
    }
  }
  return [...found];
}

export function prepareImageRefs(markdown: string, baseUrl: string): { markdown: string; images: ClipImage[] } {
  const bySource = new Map<string, ClipImage>();
  const body = markdown.replace(/!\[([^\]]*)\]\((https?:\/\/[^\s)]+)(?:\s+"[^"]*")?\)/gi, (whole, alt: string, src: string) => {
    let source: string;
    try {
      const url = new URL(src, baseUrl);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') return whole;
      url.hash = '';
      source = url.href;
    } catch { return whole; }
    let image = bySource.get(source);
    if (!image) {
      const ref = `clip-img-${bySource.size + 1}`;
      image = { source, ref, status: 'pending', key: '', error: '' };
      bySource.set(source, image);
    }
    return `![${alt.replace(/[\[\]]/g, ' ')}][${image.ref}]`;
  });
  const images = [...bySource.values()];
  return { markdown: body + applyImageDefinitions(body, images), images };
}

// A valid inline image that makes no network request while a picture is missing.
const UNSAVED_IMAGE = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
const FOOTER_RE = /\n*<!-- clip-unsaved-images:start -->[\s\S]*?<!-- clip-unsaved-images:end -->/g;

/** Reference definitions live at the tail, so retries never move body anchors. */
export function applyImageDefinitions(markdown: string, images: ClipImage[]): string {
  const body = markdown.replace(FOOTER_RE, '').replace(/\n*^\[clip-img-\d+\]: .*$/gm, '').trimEnd();
  if (images.length === 0) return body;
  const lines = images.map((image) => {
    const local = image.status === 'saved' && image.key ? image.key.replace(/^剪藏\//, '') : '';
    return `[${image.ref}]: <${local || UNSAVED_IMAGE}>`;
  });
  const unsaved = images.filter((image) => image.status !== 'saved');
  if (unsaved.length === 0) return `${body}\n\n${lines.join('\n')}`;
  // Keep original links clickable, but never as img src: viewing must not ping external hosts.
  const links = unsaved.map((image) => {
    const number = image.ref.replace('clip-img-', '');
    return `- 配图 ${number}：[查看原图](<${image.source}>)`;
  });
  return `${body}\n\n${lines.join('\n')}\n\n<!-- clip-unsaved-images:start -->\n**${unsaved.length} 张配图尚未保存到 R2，未自动加载外链，可稍后补齐：**\n\n${links.join('\n')}\n<!-- clip-unsaved-images:end -->`;
}

export function imageWarning(images: ClipImage[]): string {
  const unsaved = images.filter((image) => image.status !== 'saved').length;
  return unsaved ? `${unsaved} 张配图尚未保存到 R2，未自动加载外链；可稍后重试补图` : '';
}

export function safeClipTitle(title: string): string {
  return title
    .normalize('NFKC')
    .replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 64) || '未命名剪藏';
}
