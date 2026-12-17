import DOMPurify from 'dompurify';
import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import css from 'highlight.js/lib/languages/css';
import diff from 'highlight.js/lib/languages/diff';
import go from 'highlight.js/lib/languages/go';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import markdownLanguage from 'highlight.js/lib/languages/markdown';
import python from 'highlight.js/lib/languages/python';
import rust from 'highlight.js/lib/languages/rust';
import sql from 'highlight.js/lib/languages/sql';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';
import katex from 'katex';
import MarkdownIt from 'markdown-it';
import anchor from 'markdown-it-anchor';
import taskLists from 'markdown-it-task-lists';
import { extensionOf } from '../../shared/mime';
import { fileApiUrl, isExternalUrl, resolveRelativeKey } from '../../shared/path';
import { parseFrontmatter, type Frontmatter } from './frontmatter';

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

function registerLanguages(): void {
  hljs.registerLanguage('bash', bash);
  hljs.registerLanguage('sh', bash);
  hljs.registerLanguage('shell', bash);
  hljs.registerLanguage('css', css);
  hljs.registerLanguage('diff', diff);
  hljs.registerLanguage('go', go);
  hljs.registerLanguage('javascript', javascript);
  hljs.registerLanguage('js', javascript);
  hljs.registerLanguage('jsx', javascript);
  hljs.registerLanguage('json', json);
  hljs.registerLanguage('markdown', markdownLanguage);
  hljs.registerLanguage('md', markdownLanguage);
  hljs.registerLanguage('python', python);
  hljs.registerLanguage('py', python);
  hljs.registerLanguage('rust', rust);
  hljs.registerLanguage('sql', sql);
  hljs.registerLanguage('typescript', typescript);
  hljs.registerLanguage('ts', typescript);
  hljs.registerLanguage('tsx', typescript);
  hljs.registerLanguage('xml', xml);
  hljs.registerLanguage('html', xml);
  hljs.registerLanguage('yaml', yaml);
  hljs.registerLanguage('yml', yaml);
}

registerLanguages();

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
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
  if (language && hljs.getLanguage(language)) {
    body = hljs.highlight(token.content, { language, ignoreIllegals: true }).value;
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

function rewriteAndCollect(rawHtml: string, docPath: string): { html: string; toc: TocItem[] } {
  const doc = new DOMParser().parseFromString(`<!doctype html><html><body>${rawHtml}</body></html>`, 'text/html');
  const body = doc.body;

  for (const img of Array.from(body.querySelectorAll('img'))) {
    img.setAttribute('loading', 'lazy');
    img.setAttribute('decoding', 'async');
    const src = img.getAttribute('src');
    if (!src) continue;
    if (src.startsWith('#') || isExternalUrl(src)) continue;
    const resolved = resolveRelativeKey(docPath, src);
    if (resolved) img.setAttribute('src', fileApiUrl(resolved.key));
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
  ADD_ATTR: ['target', 'loading', 'decoding'],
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
