import DOMPurify from 'dompurify';
import MarkdownIt from 'markdown-it';
import { escapeHtmlText as escapeHtml, hasLanguage, highlightCode } from '../viewers/highlight';
import { applyCjkEmphasisPlugin, applyMathPlugin } from '../viewers/md-plugins';

const SAFE_LINK_RE = /^(https?:|mailto:)/i;

const answerMd = new MarkdownIt({
  html: false,
  linkify: true,
  breaks: true,
  typographer: false,
});

answerMd.validateLink = (url: string) => SAFE_LINK_RE.test(url.trim());
applyCjkEmphasisPlugin(answerMd);
applyMathPlugin(answerMd, { allowLatexDelims: true });

answerMd.renderer.rules.fence = (tokens, idx) => {
  const token = tokens[idx];
  if (!token) return '';
  const info = token.info ? token.info.trim() : '';
  const language = (info.split(/\s+/)[0] ?? '').toLowerCase();
  const label = escapeHtml(language || 'code');
  const content = token.content.replace(/\n$/, '');
  const highlighted = hasLanguage(language) ? highlightCode(content, language) : null;
  const codeHtml =
    highlighted !== null
      ? `<code class="hljs language-${escapeHtml(language)}">${highlighted}</code>`
      : `<code>${escapeHtml(content)}</code>`;
  return (
    `<div class="ask-codeblock"><div class="ask-code-head"><span>${label}</span>` +
    `<button type="button" class="code-copy" data-copy-ai-code>复制</button></div>` +
    `<pre>${codeHtml}</pre></div>\n`
  );
};

const defaultLinkOpen =
  answerMd.renderer.rules.link_open ??
  ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

answerMd.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  const token = tokens[idx];
  if (token) {
    token.attrSet('target', '_blank');
    token.attrSet('rel', 'noopener noreferrer');
  }
  return defaultLinkOpen(tokens, idx, options, env, self);
};

answerMd.renderer.rules.table_open = () => '<div class="ask-table-wrap"><table>\n';
answerMd.renderer.rules.table_close = () => '</table></div>\n';

const SANITIZE_OPTIONS = {
  USE_PROFILES: { html: true, mathMl: true },
  ADD_ATTR: ['target', 'rel', 'data-copy-ai-code', 'type'],
};

/** Full safe GFM + KaTeX + highlight.js Markdown renderer for streamed AI answers. */
export function renderAnswerHtml(markdown: string): string {
  if (!markdown) return '';
  const rawHtml = answerMd.render(markdown);
  return DOMPurify.sanitize(rawHtml, SANITIZE_OPTIONS) as string;
}
