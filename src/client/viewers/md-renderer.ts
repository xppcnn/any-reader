import DOMPurify from 'dompurify';
import katex from 'katex';
import MarkdownIt from 'markdown-it';
import anchor from 'markdown-it-anchor';
import taskLists from 'markdown-it-task-lists';
import { extensionOf } from '../../shared/mime';
import { fileApiUrl, isExternalUrl, resolveRelativeKey } from '../../shared/path';
import { parseFrontmatter, type Frontmatter } from './frontmatter';
import { escapeHtmlText as escapeHtml, hasLanguage, highlightCode } from './highlight';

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

// CommonMark treats fullwidth punctuation like ASCII punctuation when deciding
// whether an emphasis marker can open/close, so `图标*（重点）*通常` stays literal.
// Relax that rule when the opposite side is a CJK character, or when the
// adjacent punctuation itself is CJK/fullwidth punctuation.
const CJK_CHAR_RE =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}]/u;

function isCjkCodePoint(cp: number): boolean {
  return CJK_CHAR_RE.test(String.fromCodePoint(cp));
}

function isPunctCodePoint(cp: number): boolean {
  if (cp < 0x80) return /[!-/:-@[-`{-~]/.test(String.fromCharCode(cp));
  return /[\p{P}\p{S}]/u.test(String.fromCodePoint(cp));
}

function isCjkPunctuationCodePoint(cp: number): boolean {
  if (!isPunctCodePoint(cp)) return false;
  return (
    (cp >= 0x2010 && cp <= 0x2027) ||
    (cp >= 0x3001 && cp <= 0x303f) ||
    (cp >= 0xff01 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    cp === 0x00b7 ||
    cp === 0x30fb ||
    cp === 0x2030 ||
    cp === 0x203b
  );
}

function isWhitespaceCodePoint(cp: number): boolean {
  if (cp >= 0x2000 && cp <= 0x200a) return true;
  return (
    cp === 0x09 ||
    cp === 0x0a ||
    cp === 0x0b ||
    cp === 0x0c ||
    cp === 0x0d ||
    cp === 0x20 ||
    cp === 0xa0 ||
    cp === 0x1680 ||
    cp === 0x202f ||
    cp === 0x205f ||
    cp === 0x3000
  );
}

function codePointBefore(src: string, index: number): number {
  if (index <= 0) return 0x20;
  const low = src.charCodeAt(index - 1);
  if (low >= 0xdc00 && low <= 0xdfff && index >= 2) {
    const high = src.charCodeAt(index - 2);
    if (high >= 0xd800 && high <= 0xdbff) return 0x10000 + ((high - 0xd800) << 10) + (low - 0xdc00);
  }
  return low;
}

function codePointAt(src: string, index: number, max: number): number {
  if (index >= max) return 0x20;
  const first = src.charCodeAt(index);
  if (first >= 0xd800 && first <= 0xdbff && index + 1 < max) {
    const low = src.charCodeAt(index + 1);
    if (low >= 0xdc00 && low <= 0xdfff) return 0x10000 + ((first - 0xd800) << 10) + (low - 0xdc00);
  }
  return first;
}

function scanCjkDelims(
  state: Parameters<Parameters<typeof md.inline.ruler.at>[1]>[0],
  canSplitWord: boolean,
): { canOpen: boolean; canClose: boolean; length: number } {
  const scanned = state.scanDelims(state.pos, canSplitWord);
  let canOpen = scanned.can_open;
  let canClose = scanned.can_close;
  const runEnd = state.pos + scanned.length;
  const before = codePointBefore(state.src, state.pos);
  const after = codePointAt(state.src, runEnd, state.posMax);
  if (
    !canOpen &&
    !isWhitespaceCodePoint(after) &&
    ((isCjkCodePoint(before) && isPunctCodePoint(after)) || isCjkPunctuationCodePoint(after))
  ) {
    canOpen = true;
  }
  if (
    !canClose &&
    !isWhitespaceCodePoint(before) &&
    ((isCjkCodePoint(after) && isPunctCodePoint(before)) || isCjkPunctuationCodePoint(before))
  ) {
    canClose = true;
  }
  return { canOpen, canClose, length: scanned.length };
}

md.inline.ruler.at('emphasis', (state, silent) => {
  const start = state.pos;
  const marker = state.src.charCodeAt(start);
  if (silent) return false;
  if (marker !== 0x5f && marker !== 0x2a) return false;

  const scanned = scanCjkDelims(state, marker === 0x2a);
  for (let i = 0; i < scanned.length; i += 1) {
    const token = state.push('text', '', 0);
    token.content = String.fromCharCode(marker);
    state.delimiters.push({
      marker,
      length: scanned.length,
      token: state.tokens.length - 1,
      end: -1,
      open: scanned.canOpen,
      close: scanned.canClose,
    });
  }

  state.pos += scanned.length;
  return true;
});

// Strikethrough uses the same flanking rules as emphasis, so `图标~~（重点）~~`
// needs the same CJK relaxation.
md.inline.ruler.at('strikethrough', (state, silent) => {
  const marker = state.src.charCodeAt(state.pos);
  if (silent) return false;
  if (marker !== 0x7e) return false;

  const scanned = scanCjkDelims(state, true);
  let len = scanned.length;
  const ch = String.fromCharCode(marker);
  if (len < 2) return false;

  if (len % 2) {
    const lone = state.push('text', '', 0);
    lone.content = ch;
    len -= 1;
  }

  for (let i = 0; i < len; i += 2) {
    const token = state.push('text', '', 0);
    token.content = ch + ch;
    state.delimiters.push({
      marker,
      length: 0,
      token: state.tokens.length - 1,
      end: -1,
      open: scanned.canOpen,
      close: scanned.canClose,
    });
  }

  state.pos += scanned.length;
  return true;
});

// Block math: $$ ... $$ on one line or spanning lines.
md.block.ruler.before('fence', 'math_block', (state, startLine, endLine, silent) => {
  const start = state.bMarks[startLine]! + state.tShift[startLine]!;
  if (state.src.slice(start, start + 2) !== '$$') return false;
  if (state.sCount[startLine]! - state.blkIndent >= 4) return false;
  if (silent) return true;

  const firstLine = state.src.slice(start, state.eMarks[startLine]!);
  let content: string;
  let lastLine = startLine;
  let closed = false;
  const firstAfterMarker = firstLine.slice(2).trim();

  if (firstAfterMarker.length > 2 && firstAfterMarker.endsWith('$$')) {
    content = firstAfterMarker.slice(0, -2).trim();
    closed = true;
  } else {
    const lines: string[] = [];
    if (firstAfterMarker) lines.push(firstLine.slice(2).trimEnd());
    for (let line = startLine + 1; line < endLine; line += 1) {
      const lineStart = state.bMarks[line]! + state.tShift[line]!;
      const lineText = state.src.slice(lineStart, state.eMarks[line]!);
      const trimmed = lineText.trim();
      if (trimmed.endsWith('$$')) {
        const before = trimmed.slice(0, -2).trimEnd();
        if (before) lines.push(before);
        lastLine = line;
        closed = true;
        break;
      }
      lines.push(lineText);
    }
    if (!closed) return false;
    content = lines.join('\n').trim();
  }

  state.line = lastLine + 1;
  const token = state.push('math_block', 'math', 0);
  token.block = true;
  token.content = content;
  token.map = [startLine, state.line];
  return true;
});

md.renderer.rules.math_block = (tokens, idx) => {
  const content = tokens[idx]?.content ?? '';
  const rendered = katex.renderToString(content, {
    displayMode: true,
    throwOnError: false,
    strict: 'warn',
    output: 'htmlAndMathml',
  });
  return `<div class="math-block">${rendered}</div>\n`;
};

// Inline math: $...$ with guards against currency amounts.
md.inline.ruler.after('escape', 'math_inline', (state, silent) => {
  const start = state.pos;
  if (state.src[start] !== '$' || state.src[start + 1] === '$') return false;
  const max = state.posMax;
  let cursor = start + 1;
  let closing = -1;
  while (cursor < max) {
    const char = state.src[cursor];
    if (char === '\\') {
      cursor += 2;
      continue;
    }
    if (char === '$') {
      const content = state.src.slice(start + 1, cursor);
      const next = state.src[cursor + 1];
      const valid =
        content.length > 0 && !/^\s/.test(content) && !/\s$/.test(content) && !(next !== undefined && /\d/.test(next));
      if (valid) {
        closing = cursor;
        break;
      }
    }
    cursor += 1;
  }
  if (closing < 0) return false;
  if (!silent) {
    const token = state.push('math_inline', 'math', 0);
    token.content = state.src.slice(start + 1, closing);
    token.markup = '$';
  }
  state.pos = closing + 1;
  return true;
});

md.renderer.rules.math_inline = (tokens, idx) => {
  const content = tokens[idx]?.content ?? '';
  return katex.renderToString(content, {
    displayMode: false,
    throwOnError: false,
    strict: 'warn',
    output: 'htmlAndMathml',
  });
};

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
