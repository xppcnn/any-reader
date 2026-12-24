import DOMPurify from 'dompurify';
import MarkdownIt from 'markdown-it';
import anchor from 'markdown-it-anchor';
import taskLists from 'markdown-it-task-lists';
import { extensionOf } from '../../shared/mime';
import { fileApiUrl, isExternalUrl, resolveRelativeKey } from '../../shared/path';
import { parseFrontmatter, type Frontmatter } from './frontmatter';
import { escapeHtmlText as escapeHtml, hasLanguage, highlightCode } from './highlight';
import { applyCjkEmphasisPlugin, applyMathPlugin } from './md-plugins';

export interface TocItem {
  id: string;
  text: string;
  level: number;
}

export interface RenderedMarkdown {
  html: string;
  toc: TocItem[];
  frontmatter: Frontmatter | null;
  hasMermaid: boolean;
}

export interface RenderMarkdownOptions {
  docPath: string;
}

function slugifyHeading(text: string): string {
  const slug = text
    .trim()
    .toLowerCase()
    .replace(/[\s\u3000]+/g, '-')
    .replace(/[^\p{L}\p{N}\-_]/gu, '')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'section';
}

const md = new MarkdownIt({
  html: true,
  linkify: true,
  breaks: false,
  typographer: false,
});

md.use(anchor, {
  level: [1, 2, 3],
  slugify: slugifyHeading,
  tabIndex: false,
});

md.use(taskLists, { enabled: true, label: true, labelAfter: true });
applyCjkEmphasisPlugin(md);
applyMathPlugin(md);

// Fence rendering: mermaid placeholders and highlight.js blocks.
md.renderer.rules.fence = (tokens, idx, _options, env) => {
  const token = tokens[idx];
  if (!token) return '';
  const info = token.info ? token.info.trim() : '';
  const language = (info.split(/\s+/)[0] ?? '').toLowerCase();

  if (language === 'mermaid') {
    (env as { hasMermaid?: boolean }).hasMermaid = true;
    return `<div class="mermaid-block" data-mermaid-source="${encodeURIComponent(token.content)}"></div>\n`;
  }

  const label = escapeHtml(language || 'text');
  let body: string;
  let className = '';
  const highlighted = hasLanguage(language) ? highlightCode(token.content, language) : null;
  if (highlighted !== null) {
    body = highlighted;
    className = ` class="hljs language-${label}"`;
  } else {
    body = escapeHtml(token.content);
  }
  return (
    `<div class="codeblock"><div class="code-head"><span>${label}</span>` +
    `<button class="code-copy" type="button" data-copy-code>复制</button></div>` +
    `<pre><code${className}>${body}</code></pre></div>\n`
  );
};

/** Stable 16-hex FNV-1a style hash used to identify a Mermaid diagram across renders. */
export function hashText(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ code, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

function rewriteAndCollect(rawHtml: string, docPath: string): { html: string; toc: TocItem[] } {
  const doc = new DOMParser().parseFromString(`<!doctype html><html><body>${rawHtml}</body></html>`, 'text/html');
  const body = doc.body;

  // Strip any untrusted author-supplied referrerpolicy before applying no-referrer only to external <img>.
  for (const el of Array.from(body.querySelectorAll('[referrerpolicy]'))) {
    el.removeAttribute('referrerpolicy');
  }

  for (const img of Array.from(body.querySelectorAll('img'))) {
    img.setAttribute('loading', 'lazy');
    img.setAttribute('decoding', 'async');
    const rawSrc = img.getAttribute('src');
    const src = rawSrc?.trim() ?? '';
    if (!src) continue;
    if (src !== rawSrc) img.setAttribute('src', src);
    if (src.startsWith('#') || isExternalUrl(src)) {
      const isData = /^data:/i.test(src);
      if (isExternalUrl(src) && !isData) {
        img.setAttribute('referrerpolicy', 'no-referrer');
      }
      if (!isData && src.length <= 1024) img.setAttribute('data-r2-key', src);
      continue;
    }
    const resolved = resolveRelativeKey(docPath, src);
    if (resolved) {
      img.setAttribute('src', fileApiUrl(resolved.key));
      img.setAttribute('data-r2-key', resolved.key);
    } else {
      img.setAttribute('data-r2-key', src);
    }
  }

  for (const block of Array.from(body.querySelectorAll<HTMLElement>('.mermaid-block'))) {
    const raw = block.getAttribute('data-mermaid-source') ?? '';
    let source = raw;
    try {
      source = decodeURIComponent(raw);
    } catch {
      // keep raw source when decoding fails
    }
    block.setAttribute('data-mermaid-hash', hashText(source));
  }

  for (const link of Array.from(body.querySelectorAll('a'))) {
    const href = link.getAttribute('href');
    if (!href) continue;
    const trimmed = href.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('#') || trimmed.startsWith('/api/') || trimmed.startsWith('/?')) continue;
    if (isExternalUrl(trimmed)) {
      link.setAttribute('target', '_blank');
      link.setAttribute('rel', 'noopener noreferrer');
      continue;
    }
    const resolved = resolveRelativeKey(docPath, trimmed, { allowHash: true });
    if (!resolved) continue;
    const ext = extensionOf(resolved.key);
    if (ext === 'md' || ext === 'markdown' || ext === 'mdx') {
      link.setAttribute('data-internal-md', resolved.key);
      if (resolved.hash !== undefined) link.setAttribute('data-internal-hash', resolved.hash);
      const hashPart = resolved.hash !== undefined ? `#${resolved.hash}` : '';
      link.setAttribute('href', `/?file=${encodeURIComponent(resolved.key)}${hashPart}`);
    } else {
      link.setAttribute('href', fileApiUrl(resolved.key));
    }
  }

  const toc: TocItem[] = [];
  for (const heading of Array.from(body.querySelectorAll('h1, h2, h3'))) {
    const id = heading.getAttribute('id');
    if (!id) continue;
    toc.push({
      id,
      text: (heading.textContent ?? '').trim(),
      level: Number(heading.tagName.slice(1)),
    });
  }

  return { html: body.innerHTML, toc };
}

const SANITIZE_OPTIONS = {
  USE_PROFILES: { html: true, mathMl: true },
  ADD_ATTR: ['target', 'loading', 'decoding', 'referrerpolicy'],
  ALLOW_DATA_ATTR: true,
};

function wrapBareDestination(inner: string): string {
  const trimmed = inner.trim();
  if (!trimmed || trimmed.startsWith('<') || trimmed.includes('>')) return inner;
  let dest = trimmed;
  let title = '';
  const titleMatch = /^([\s\S]*?)\s+("[^"]*"|'[^']*')$/.exec(trimmed);
  if (titleMatch) {
    dest = titleMatch[1] ?? '';
    title = ` ${titleMatch[2] ?? ''}`;
  }
  if (!/\s/.test(dest)) return inner;
  return `<${dest}>${title}`;
}

function fixBareLinksOnLine(line: string): string {
  let result = '';
  let i = 0;
  while (i < line.length) {
    const char = line[i] ?? '';
    if (char === '`') {
      let tickLength = 1;
      while (line[i + tickLength] === '`') tickLength += 1;
      const closing = line.indexOf('`'.repeat(tickLength), i + tickLength);
      if (closing >= 0) {
        result += line.slice(i, closing + tickLength);
        i = closing + tickLength;
        continue;
      }
    }
    if (char === ']' && line[i + 1] === '(') {
      const destStart = i + 2;
      const angleWrapped = line[destStart] === '<';
      let depth = 1;
      let j = destStart;
      let closed = false;
      while (j < line.length) {
        const current = line[j];
        if (angleWrapped) {
          if (current === '>' && line[j + 1] === ')') {
            j += 2;
            closed = true;
            break;
          }
          j += 1;
          continue;
        }
        if (current === '(') depth += 1;
        else if (current === ')') {
          depth -= 1;
          if (depth === 0) {
            j += 1;
            closed = true;
            break;
          }
        }
        j += 1;
      }
      if (closed) {
        if (angleWrapped) {
          result += line.slice(i, j);
        } else {
          const inner = line.slice(destStart, j - 1);
          result += `](${wrapBareDestination(inner)})`;
        }
        i = j;
        continue;
      }
    }
    result += char;
    i += 1;
  }
  return result;
}

/** Wraps Typora-style bare-space link destinations in <...> outside code fences and code spans. */
export function preprocessBareLinks(source: string): string {
  const lines = source.split('\n');
  const output: string[] = [];
  let fenceChar: string | null = null;
  let fenceLength = 0;
  for (const line of lines) {
    const fenceMatch = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1] ?? '';
      const char = marker[0] ?? null;
      if (fenceChar === null) {
        fenceChar = char;
        fenceLength = marker.length;
      } else if (char === fenceChar && marker.length >= fenceLength && line.trim().slice(marker.length).trim() === '') {
        fenceChar = null;
        fenceLength = 0;
      }
      output.push(line);
      continue;
    }
    output.push(fenceChar === null ? fixBareLinksOnLine(line) : line);
  }
  return output.join('\n');
}

export function renderMarkdown(source: string, options: RenderMarkdownOptions): RenderedMarkdown {
  const { frontmatter, body } = parseFrontmatter(source);
  const env = { hasMermaid: false };
  const rawHtml = md.render(preprocessBareLinks(body), env);
  const { html: rewrittenHtml, toc } = rewriteAndCollect(rawHtml, options.docPath);
  const html = DOMPurify.sanitize(rewrittenHtml, SANITIZE_OPTIONS) as string;
  return { html, toc, frontmatter, hasMermaid: env.hasMermaid };
}
