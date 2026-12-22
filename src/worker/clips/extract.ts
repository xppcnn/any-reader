import { DOMParser } from 'linkedom';
import { prepareImageRefs, type ClipImage } from '../../shared/clips';
import { allowedHosts, checkedTarget } from './policy';

// Defuddle's bundled Turndown resolves this at conversion time. Set once per isolate,
// before any parsing; never store a request's Document here.
const domGlobal = globalThis as unknown as { window?: { DOMParser?: typeof DOMParser } };
domGlobal.window ??= {};
domGlobal.window.DOMParser ??= DOMParser;

function decodeHtml(buffer: ArrayBuffer, contentType: string): string {
  const bytes = new Uint8Array(buffer);
  let charset = /charset=["']?([\w-]+)/i.exec(contentType)?.[1] ?? '';
  if (!charset) {
    const head = new TextDecoder('ascii').decode(bytes.slice(0, 4096));
    charset = /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1] ?? 'utf-8';
  }
  try { return new TextDecoder(charset).decode(bytes); } catch { return new TextDecoder().decode(bytes); }
}

function normalizeDom(document: Document, url: string): void {
  document.querySelectorAll('script,style,noscript,template').forEach((node) => node.remove());
  document.querySelectorAll('img').forEach((img) => {
    const lazy = img.getAttribute('data-src') || img.getAttribute('data-original') || img.getAttribute('data-lazy-src');
    if (lazy && (!img.getAttribute('src') || img.getAttribute('src')?.startsWith('data:'))) img.setAttribute('src', lazy);
    const srcset = img.getAttribute('data-srcset');
    if (srcset) img.setAttribute('srcset', srcset);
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
  const title = document.title?.trim() ?? '';
  if (!title || /just a moment|attention required|verify you are human|安全验证|环境异常/i.test(title)) {
    throw new Error('页面需要验证或不允许自动抓取，已保留原始链接');
  }
  normalizeDom(document, url);
  const { default: Defuddle } = await import('defuddle/full');
  const result = new Defuddle(document, { url, markdown: true }).parse();
  const markdown = (result.contentMarkdown ?? (result as { content?: string }).content ?? '').trim();
  if (!markdown || markdown.startsWith('Partial conversion completed with errors')) {
    throw new Error('未能提取正文，已保留原始链接');
  }
  if (markdown.length < 80) throw new Error('提取的正文过短，请打开原文确认');
  if (/<\/?script\b|\]\(\s*javascript:|\]\(\s*data:(?!image\/)/i.test(markdown)) {
    throw new Error('正文包含不安全内容，未自动保存');
  }
  const warnings: string[] = [];
  if (/<math\b|class="katex[\s"]/i.test(html) && !/\$|\\\(|\\\[/.test(markdown)) warnings.push('原页面含数学公式，自动转换可能遗漏，请对照原文');
  const prepared = prepareImageRefs(markdown, url);
  return { title: (result.title || title).trim().slice(0, 300), markdown: prepared.markdown, warnings, images: prepared.images };
}

const MAX_HTML_BYTES = 3 * 1024 * 1024;
const MAX_REDIRECTS = 3;

async function readLimited(res: Response, limit: number): Promise<ArrayBuffer> {
  const declared = Number(res.headers.get('content-length') ?? 0);
  if (declared > limit) throw new Error('页面超过大小限制');
  if (!res.body) return new ArrayBuffer(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) { await reader.cancel(); throw new Error('页面超过大小限制'); }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) { out.set(chunk, at); at += chunk.byteLength; }
  return out.buffer;
}

export async function fetchArticle(url: string, allowlist: string, clipId = 'clip'): Promise<ExtractedClip> {
  const hosts = allowedHosts(allowlist);
  let current = checkedTarget(url, undefined, hosts);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    current = checkedTarget(current, undefined, hosts);
    const res = await fetch(current, {
      redirect: 'manual', headers: { 'User-Agent': 'AnyReaderClip/0.1' }, signal: AbortSignal.timeout(15000),
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) throw new Error('网站返回了无效的跳转');
      current = checkedTarget(location, current, hosts);
      continue;
    }
    if (!res.ok) throw new Error(`网站返回 ${res.status}，已保留原始链接`);
    if (!(res.headers.get('content-type') ?? '').toLowerCase().includes('text/html')) throw new Error('目标不是 HTML 文章，已保留原始链接');
    return extractArticle(decodeHtml(await readLimited(res, MAX_HTML_BYTES), res.headers.get('content-type') ?? ''), current.href, clipId);
  }
  throw new Error('网站跳转次数过多，已保留原始链接');
}
