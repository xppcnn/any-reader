import { DOMParser } from 'linkedom';
import { isXHost, prepareImageRefs, upgradeKnownHttpsImage, type ClipImage } from '../../shared/clips';
import { assertPublicHostname, checkedTarget, parseClipPolicy, PermanentClipError } from './policy';
import { isWechatArticleHost, preprocessWechatDocument, stripWechatScriptMarkup } from './wechat';
import { fetchXClip } from './x';

// Defuddle's bundled Turndown resolves this at conversion time. Set once per isolate,
// before any parsing; never store a request's Document here.
const domGlobal = globalThis as unknown as { window?: { DOMParser?: typeof DOMParser } };
domGlobal.window ??= {};
domGlobal.window.DOMParser ??= DOMParser;

const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function decodeHtml(buffer: ArrayBuffer, contentType: string): string {
  const bytes = new Uint8Array(buffer);
  let charset = /charset=["']?([\w-]+)/i.exec(contentType)?.[1] ?? '';
  if (!charset) {
    const head = new TextDecoder('ascii').decode(bytes.slice(0, 4096));
    charset = /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1] ?? 'utf-8';
  }
  try { return new TextDecoder(charset).decode(bytes); } catch { return new TextDecoder().decode(bytes); }
}

function firstSrcFromSrcset(srcset: string): string {
  const first = srcset.split(',')[0]?.trim() ?? '';
  return first.split(/\s+/)[0]?.trim() ?? '';
}

function absolutizeImageUrl(raw: string, baseUrl: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('#')) return trimmed;
  try {
    const resolved = new URL(trimmed.startsWith('//') ? `https:${trimmed}` : trimmed, baseUrl);
    if (resolved.protocol === 'https:' || resolved.protocol === 'http:') {
      return upgradeKnownHttpsImage(resolved.href);
    }
  } catch {
    // keep raw if unparseable
  }
  return trimmed;
}

function normalizeDom(document: Document, url: string): void {
  document.querySelectorAll('script,style,noscript,template').forEach((node) => node.remove());

  document.querySelectorAll('picture').forEach((picture) => {
    const img = picture.querySelector('img');
    if (!img) return;
    const currentSrc = img.getAttribute('src') ?? '';
    if (!currentSrc || currentSrc.startsWith('data:')) {
      const source = picture.querySelector('source[srcset], source[data-srcset]');
      const srcset = source?.getAttribute('srcset') || source?.getAttribute('data-srcset') || '';
      const best = firstSrcFromSrcset(srcset);
      if (best) img.setAttribute('src', best);
    }
  });

  document.querySelectorAll('img').forEach((img) => {
    const lazy = img.getAttribute('data-src') || img.getAttribute('data-original') || img.getAttribute('data-lazy-src');
    if (lazy && (!img.getAttribute('src') || img.getAttribute('src')?.startsWith('data:'))) img.setAttribute('src', lazy);
    const srcset = img.getAttribute('data-srcset');
    if (srcset) img.setAttribute('srcset', srcset);
    const src = img.getAttribute('src');
    if (src) img.setAttribute('src', absolutizeImageUrl(src, url));
  });

  const host = new URL(url).hostname;
  if (host === 'www.liaoxuefeng.com' || host === 'liaoxuefeng.com') {
    const chapter = document.querySelector('.gsi-chapter');
    if (chapter && document.body) document.body.replaceChildren(chapter);
  }
}

export interface ExtractedClip { title: string; markdown: string; warnings: string[]; images: ClipImage[]; }

export async function extractArticle(html: string, url: string, clipId = 'clip'): Promise<ExtractedClip> {
  void clipId;
  const document = new DOMParser().parseFromString(html, 'text/html') as unknown as Document;
  const host = new URL(url).hostname;

  let overrideTitle = '';
  let prefixMarkdown = '';
  let verifiedArticleBody = false;
  if (isWechatArticleHost(host)) {
    const wx = preprocessWechatDocument(document, html);
    overrideTitle = wx.title;
    prefixMarkdown = wx.prefixMarkdown;
    verifiedArticleBody = Boolean(document.querySelector('#js_content'));
  }

  const title = (overrideTitle || document.title?.trim() || '').trim();
  if (!title || (!verifiedArticleBody && /just a moment|attention required|verify you are human|安全验证|环境异常/i.test(title))) {
    throw new PermanentClipError('页面需要验证或不允许自动抓取，已保留原始链接');
  }
  normalizeDom(document, url);
  const { default: Defuddle } = await import('defuddle/full');
  const result = new Defuddle(document, { url, markdown: true }).parse();
  const rawMarkdown = (result.contentMarkdown ?? (result as { content?: string }).content ?? '').trim();
  if (!rawMarkdown || rawMarkdown.startsWith('Partial conversion completed with errors')) {
    throw new Error('未能提取正文，已保留原始链接');
  }
  const markdown = prefixMarkdown ? `${prefixMarkdown}${rawMarkdown}` : rawMarkdown;
  if (rawMarkdown.length < 80) throw new Error('提取的正文过短，请打开原文确认');
  if (/<\/?script\b|\]\(\s*javascript:|\]\(\s*data:(?!image\/)/i.test(markdown)) {
    throw new PermanentClipError('正文包含不安全内容，未自动保存');
  }
  const warnings: string[] = [];
  if (/<math\b|class="katex[\s"]/i.test(html) && !/\$|\\\(|\\\[/.test(markdown)) {
    warnings.push('原页面含数学公式，自动转换可能遗漏，请对照原文');
  }
  const prepared = prepareImageRefs(markdown, url, 'linked');
  return {
    title: (overrideTitle || result.title || title).trim().slice(0, 300),
    markdown: prepared.markdown,
    warnings,
    images: prepared.images,
  };
}

const MAX_HTML_BYTES = 3 * 1024 * 1024;
// WeChat ships several MB of inline scripts even for short posts; allow more raw HTML
// here and strip those scripts before parsing.
const MAX_WECHAT_HTML_BYTES = 10 * 1024 * 1024;
const MAX_REDIRECTS = 3;

async function readLimited(res: Response, limit: number): Promise<ArrayBuffer> {
  const declared = Number(res.headers.get('content-length') ?? 0);
  if (declared > limit) throw new PermanentClipError('页面超过大小限制');
  if (!res.body) return new ArrayBuffer(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) { await reader.cancel(); throw new PermanentClipError('页面超过大小限制'); }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) { out.set(chunk, at); at += chunk.byteLength; }
  return out.buffer;
}

export async function fetchArticle(url: string, allowlist: string, clipId = 'clip'): Promise<ExtractedClip> {
  const policy = parseClipPolicy(allowlist);
  let current = checkedTarget(url, undefined, policy);

  // Route X / Twitter URLs through the dedicated FxTwitter -> VxTwitter extractor.
  if (isXHost(current.hostname)) {
    return fetchXClip(current.href);
  }

  const dnsCache = new Map<string, boolean>();
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    current = checkedTarget(current, undefined, policy);
    if (policy.mode === 'public') {
      await assertPublicHostname(current.hostname, dnsCache);
    }
    const res = await fetch(current, {
      redirect: 'manual',
      headers: {
        'User-Agent': BROWSER_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      },
      signal: AbortSignal.timeout(15000),
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) throw new Error('网站返回了无效的跳转');
      current = checkedTarget(location, current, policy);
      continue;
    }
    if (res.status === 404 || res.status === 410) {
      throw new PermanentClipError(`页面不存在（${res.status}），已保留原始链接`);
    }
    if (res.status === 401 || res.status === 403) {
      throw new PermanentClipError(`网站拒绝自动访问（${res.status}），已保留原始链接，可手动补录正文`);
    }
    if (!res.ok) throw new Error(`网站返回 ${res.status}，已保留原始链接`);
    const ct = (res.headers.get('content-type') ?? '').toLowerCase();
    if (!ct.includes('text/html') && !ct.includes('application/xhtml+xml')) {
      throw new PermanentClipError('目标不是 HTML 文章，已保留原始链接');
    }
    const wechat = isWechatArticleHost(current.hostname);
    const html = decodeHtml(
      await readLimited(res, wechat ? MAX_WECHAT_HTML_BYTES : MAX_HTML_BYTES),
      res.headers.get('content-type') ?? '',
    );
    return extractArticle(wechat ? stripWechatScriptMarkup(html) : html, current.href, clipId);
  }
  throw new Error('网站跳转次数过多，已保留原始链接');
}
