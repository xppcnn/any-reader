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
  const content = token.content.replace(/\n$/, '');
  const highlighted = hasLanguage(language) ? highlightCode(content, language) : null;
  if (highlighted !== null) {
    const safeLang = escapeHtml(language);
    return `<pre><code class="hljs language-${safeLang}">${highlighted}</code></pre>\n`;
  }
  return `<pre><code>${escapeHtml(content)}</code></pre>\n`;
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
  ADD_ATTR: ['target', 'rel'],
};

/** Full safe GFM + KaTeX + highlight.js Markdown renderer for streamed AI answers. */
export function renderAnswerHtml(markdown: string): string {
  if (!markdown) return '';
  const rawHtml = answerMd.render(markdown);
  return DOMPurify.sanitize(rawHtml, SANITIZE_OPTIONS) as string;
}
