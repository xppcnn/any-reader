import katex from 'katex';
import type MarkdownIt from 'markdown-it';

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

export function applyCjkEmphasisPlugin(md: MarkdownIt): void {
  const scanCjkDelims = (
    state: Parameters<Parameters<typeof md.inline.ruler.at>[1]>[0],
    canSplitWord: boolean,
  ): { canOpen: boolean; canClose: boolean; length: number } => {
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
  };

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
}

export function applyMathPlugin(md: MarkdownIt, options: { allowLatexDelims?: boolean } = {}): void {
  const allowLatexDelims = Boolean(options.allowLatexDelims);

  // Block math: $$ ... $$ (and optionally \[ ... \]) on one line or spanning lines.
  md.block.ruler.before('fence', 'math_block', (state, startLine, endLine, silent) => {
    const start = state.bMarks[startLine]! + state.tShift[startLine]!;
    const openMarker = state.src.slice(start, start + 2);
    const closeMarker = openMarker === '$$' ? '$$' : allowLatexDelims && openMarker === '\\[' ? '\\]' : null;
    if (!closeMarker) return false;
    if (state.sCount[startLine]! - state.blkIndent >= 4) return false;
    if (silent) return true;

    const firstLine = state.src.slice(start, state.eMarks[startLine]!);
    let content: string;
    let lastLine = startLine;
    let closed = false;
    const firstAfterMarker = firstLine.slice(2).trim();

    if (firstAfterMarker.length > 2 && firstAfterMarker.endsWith(closeMarker)) {
      content = firstAfterMarker.slice(0, -2).trim();
      closed = true;
    } else {
      const lines: string[] = [];
      if (firstAfterMarker) lines.push(firstLine.slice(2).trimEnd());
      for (let line = startLine + 1; line < endLine; line += 1) {
        const lineStart = state.bMarks[line]! + state.tShift[line]!;
        const lineText = state.src.slice(lineStart, state.eMarks[line]!);
        const trimmed = lineText.trim();
        if (trimmed.endsWith(closeMarker)) {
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

  // Inline math: $...$ with guards against currency amounts; optionally \(...\) as well.
  md.inline.ruler.before('escape', 'math_inline', (state, silent) => {
    const start = state.pos;
    const max = state.posMax;

    if (allowLatexDelims && state.src.slice(start, start + 2) === '\\(') {
      let cursor = start + 2;
      while (cursor + 1 < max) {
        if (state.src.slice(cursor, cursor + 2) === '\\)') {
          const content = state.src.slice(start + 2, cursor).trim();
          if (!content) return false;
          if (!silent) {
            const token = state.push('math_inline', 'math', 0);
            token.content = content;
            token.markup = '\\(';
          }
          state.pos = cursor + 2;
          return true;
        }
        cursor += 1;
      }
      return false;
    }

    if (state.src[start] !== '$' || state.src[start + 1] === '$') return false;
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
}
