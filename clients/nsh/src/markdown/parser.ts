import {
  hashTranslationSource,
  normalizeTranslationSource,
  shouldTranslateEnToZh,
  type TranslationSegmentKind,
} from "../../../../src/shared/translation";
import { parseFrontmatter, type Frontmatter } from "./frontmatter";

export interface TocItem {
  id: string;
  anchor: string;
  text: string;
  level: number;
}

export type InlineNode =
  | { type: "text"; text: string }
  | { type: "bold"; text: string }
  | { type: "italic"; text: string }
  | { type: "strike"; text: string }
  | { type: "code"; text: string }
  | { type: "math"; text: string }
  | { type: "link"; text: string; href: string }
  | { type: "image"; alt: string; src: string; href?: string };

export interface AstTranslatableSegment {
  id: string;
  hash: string;
  kind: TranslationSegmentKind;
  blockAnchor: string;
  sourceText: string;
  codeTexts: string[];
  mathTexts: string[];
  isHeading: boolean;
}

export interface MdListItem {
  checked?: boolean;
  inlines: InlineNode[];
  plainText: string;
  segment: AstTranslatableSegment | null;
}

export interface MdTableCell {
  inlines: InlineNode[];
  plainText: string;
  segment: AstTranslatableSegment | null;
}

export type MdBlock =
  | {
      kind: "heading";
      anchor: string;
      index: number;
      level: number;
      headingId: string | null;
      inlines: InlineNode[];
      plainText: string;
      segment: AstTranslatableSegment | null;
    }
  | {
      kind: "paragraph";
      anchor: string;
      index: number;
      inlines: InlineNode[];
      plainText: string;
      segment: AstTranslatableSegment | null;
    }
  | {
      kind: "image";
      anchor: string;
      index: number;
      alt: string;
      src: string;
      href?: string;
      plainText: string;
    }
  | {
      kind: "code";
      anchor: string;
      index: number;
      language: string;
      code: string;
      plainText: string;
    }
  | {
      kind: "mermaid";
      anchor: string;
      index: number;
      source: string;
      hash: string;
      plainText: string;
    }
  | {
      kind: "math_block";
      anchor: string;
      index: number;
      tex: string;
      plainText: string;
    }
  | {
      kind: "blockquote";
      anchor: string;
      index: number;
      paragraphs: Array<{
        inlines: InlineNode[];
        plainText: string;
        segment: AstTranslatableSegment | null;
      }>;
      plainText: string;
    }
  | {
      kind: "list";
      anchor: string;
      index: number;
      ordered: boolean;
      items: MdListItem[];
      plainText: string;
    }
  | {
      kind: "table";
      anchor: string;
      index: number;
      headers: MdTableCell[];
      rows: MdTableCell[][];
      plainText: string;
    }
  | {
      kind: "hr";
      anchor: string;
      index: number;
      plainText: string;
    };

export interface ParsedMarkdown {
  frontmatter: Frontmatter | null;
  blocks: MdBlock[];
  toc: TocItem[];
  segments: AstTranslatableSegment[];
  hasMermaid: boolean;
}

/** Exact Unicode slugify matching `src/client/viewers/md-renderer.ts`. */
export function slugifyHeading(text: string): string {
  const slug = text
    .trim()
    .toLowerCase()
    .replace(/[\s\u3000]+/g, "-")
    .replace(/[^\p{L}\p{N}\-_]/gu, "")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "section";
}

/** Exact 16-hex FNV-1a hash matching `src/client/viewers/md-renderer.ts:hashText`. */
export function hashMermaid(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ code, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}`;
}

function unwrapAngle(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith("<") && trimmed.endsWith(">")) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function decodeHtmlAttr(raw: string): string {
  return raw
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

/**
 * Parses a Markdown inline link/image destination starting right after `(`:
 * supports balanced parentheses (e.g. `assets/图 1 (100%).svg`), `<...>` destinations,
 * and optional `"title"` / `'title'` suffixes.
 */
function parseParenDestination(
  raw: string,
  openParenIndex: number,
): { target: string; title: string; closeParenIndex: number } | null {
  const len = raw.length;
  let j = openParenIndex + 1;
  while (j < len && (raw[j] === " " || raw[j] === "\t")) j += 1;
  if (j >= len) return null;

  let target = "";
  if (raw[j] === "<") {
    const closeAngle = raw.indexOf(">", j + 1);
    if (closeAngle < 0) return null;
    target = raw.slice(j + 1, closeAngle).trim();
    j = closeAngle + 1;
  } else {
    let depth = 0;
    let inQuote: string | null = null;
    let closeParen = -1;
    for (let k = j; k < len; k += 1) {
      const c = raw[k]!;
      if (c === "\\" && k + 1 < len) {
        k += 1;
        continue;
      }
      if (inQuote) {
        if (c === inQuote) inQuote = null;
        continue;
      }
      if (c === '"' || c === "'") {
        inQuote = c;
        continue;
      }
      if (c === "(") {
        depth += 1;
        continue;
      }
      if (c === ")") {
        if (depth === 0) {
          closeParen = k;
          break;
        }
        depth -= 1;
      }
    }
    if (closeParen < 0) return null;
    const rawInside = raw.slice(j, closeParen).trim();
    const titleMatch = /^(.*?)\s+(?:"([^"]*)"|'([^']*)')\s*$/.exec(rawInside);
    if (titleMatch && titleMatch[1]!.trim()) {
      return {
        target: unwrapAngle(titleMatch[1]!.trim()),
        title: (titleMatch[2] ?? titleMatch[3] ?? "").trim(),
        closeParenIndex: closeParen,
      };
    }
    return {
      target: unwrapAngle(rawInside),
      title: "",
      closeParenIndex: closeParen,
    };
  }

  // After `<...>`, parse optional title before `)`
  let restStart = j;
  while (restStart < len && (raw[restStart] === " " || raw[restStart] === "\t")) {
    restStart += 1;
  }
  const closeParen = raw.indexOf(")", restStart);
  if (closeParen < 0) return null;
  const tail = raw.slice(restStart, closeParen).trim();
  const titleMatch = /^(?:"([^"]*)"|'([^']*)')$/.exec(tail);
  return {
    target,
    title: (titleMatch?.[1] ?? titleMatch?.[2] ?? "").trim(),
    closeParenIndex: closeParen,
  };
}

/** Parses an HTML `<img ...>` tag starting at `startIndex`. */
function parseHtmlImgTag(
  raw: string,
  startIndex: number,
): { src: string; alt: string; endIndex: number } | null {
  if (raw[startIndex] !== "<") return null;
  const slice = raw.slice(startIndex);
  const tagMatch = /^<img\b([^>]*?)\/?\s*>/i.exec(slice);
  if (!tagMatch) return null;
  const attrs = tagMatch[1] ?? "";
  const srcMatch =
    /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i.exec(attrs);
  if (!srcMatch) return null;
  const src = decodeHtmlAttr(
    (srcMatch[1] ?? srcMatch[2] ?? srcMatch[3] ?? "").trim(),
  );
  if (!src) return null;
  const altMatch =
    /\balt\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i.exec(attrs);
  const alt = decodeHtmlAttr(
    (altMatch?.[1] ?? altMatch?.[2] ?? altMatch?.[3] ?? "").trim(),
  );
  return {
    src,
    alt,
    endIndex: startIndex + tagMatch[0].length,
  };
}

/** Collects `[ref]: <url>` link/image reference definitions (including Clip image refs). */
function extractReferenceDefs(lines: string[]): {
  bodyLines: string[];
  refs: Map<string, string>;
} {
  const refs = new Map<string, string>();
  const bodyLines: string[] = [];
  let inFence = false;
  let fenceChar = "";

  for (const line of lines) {
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1]![0]!;
      if (!inFence) {
        inFence = true;
        fenceChar = marker;
      } else if (marker === fenceChar) {
        inFence = false;
      }
      bodyLines.push(line);
      continue;
    }
    if (!inFence) {
      const refMatch = /^\s*\[([^\]]+)\]:\s*(\S+)(?:\s+["'(].*["')])?\s*$/.exec(
        line,
      );
      if (refMatch) {
        const key = refMatch[1]!.trim().toLowerCase();
        refs.set(key, unwrapAngle(refMatch[2]!));
        continue;
      }
      // Strip HTML comment markers left by clip unsaved-images footer
      if (/^\s*<!--[\s\S]*?-->\s*$/.test(line)) {
        continue;
      }
    }
    bodyLines.push(line);
  }
  return { bodyLines, refs };
}

export function parseInlines(
  raw: string,
  refs: Map<string, string>,
): InlineNode[] {
  const nodes: InlineNode[] = [];
  let i = 0;
  let buf = "";

  const flushText = () => {
    if (buf) {
      nodes.push({ type: "text", text: buf });
      buf = "";
    }
  };

  const len = raw.length;
  while (i < len) {
    const ch = raw[i]!;

    // Escaped character
    if (ch === "\\" && i + 1 < len) {
      buf += raw[i + 1]!;
      i += 2;
      continue;
    }

    // Inline code: `...`
    if (ch === "`") {
      let tickCount = 1;
      while (i + tickCount < len && raw[i + tickCount] === "`") tickCount += 1;
      const delim = "`".repeat(tickCount);
      const end = raw.indexOf(delim, i + tickCount);
      if (end > i + tickCount) {
        flushText();
        nodes.push({
          type: "code",
          text: raw.slice(i + tickCount, end).trim(),
        });
        i = end + tickCount;
        continue;
      }
    }

    // Inline math: $...$ (not $$)
    if (ch === "$" && raw[i + 1] !== "$") {
      const end = raw.indexOf("$", i + 1);
      if (end > i + 1 && raw[i + 1] !== " " && raw[end - 1] !== " ") {
        const inner = raw.slice(i + 1, end);
        if (!inner.includes("\n")) {
          flushText();
          nodes.push({ type: "math", text: inner });
          i = end + 1;
          continue;
        }
      }
    }

    // Image: ![alt](src "title") or ![alt][ref]
    if (ch === "!" && raw[i + 1] === "[") {
      const closeBracket = raw.indexOf("]", i + 2);
      if (closeBracket > i + 1) {
        const alt = raw.slice(i + 2, closeBracket);
        const after = raw[closeBracket + 1];
        if (after === "(") {
          const parsedDest = parseParenDestination(raw, closeBracket + 1);
          if (parsedDest && parsedDest.target) {
            flushText();
            nodes.push({
              type: "image",
              alt: alt || parsedDest.title,
              src: parsedDest.target,
            });
            i = parsedDest.closeParenIndex + 1;
            continue;
          }
        } else if (after === "[") {
          const closeRef = raw.indexOf("]", closeBracket + 2);
          if (closeRef > closeBracket + 1) {
            const refKey = (
              raw.slice(closeBracket + 2, closeRef) || alt
            )
              .trim()
              .toLowerCase();
            const resolved = refs.get(refKey);
            if (resolved) {
              flushText();
              nodes.push({ type: "image", alt, src: resolved });
              i = closeRef + 1;
              continue;
            }
          }
        }
      }
    }

    // Linked image: [![alt](src)](href)
    if (ch === "[" && raw[i + 1] === "!" && raw[i + 2] === "[") {
      const imgCloseBracket = raw.indexOf("]", i + 3);
      if (imgCloseBracket > i + 2 && raw[imgCloseBracket + 1] === "(") {
        const imgDest = parseParenDestination(raw, imgCloseBracket + 1);
        if (
          imgDest &&
          imgDest.target &&
          raw[imgDest.closeParenIndex + 1] === "]" &&
          raw[imgDest.closeParenIndex + 2] === "("
        ) {
          const linkDest = parseParenDestination(
            raw,
            imgDest.closeParenIndex + 2,
          );
          if (linkDest && linkDest.target) {
            const alt = raw.slice(i + 3, imgCloseBracket);
            flushText();
            nodes.push({
              type: "image",
              alt: alt || imgDest.title,
              src: imgDest.target,
              href: linkDest.target,
            });
            i = linkDest.closeParenIndex + 1;
            continue;
          }
        }
      }
    }

    // Link: [label](href) or [label][ref]
    if (ch === "[") {
      const closeBracket = raw.indexOf("]", i + 1);
      if (closeBracket > i) {
        const label = raw.slice(i + 1, closeBracket);
        const after = raw[closeBracket + 1];
        if (after === "(") {
          const parsedDest = parseParenDestination(raw, closeBracket + 1);
          if (parsedDest && parsedDest.target) {
            flushText();
            nodes.push({
              type: "link",
              text: label,
              href: parsedDest.target,
            });
            i = parsedDest.closeParenIndex + 1;
            continue;
          }
        } else if (after === "[") {
          const closeRef = raw.indexOf("]", closeBracket + 2);
          if (closeRef > closeBracket + 1) {
            const refKey = (
              raw.slice(closeBracket + 2, closeRef) || label
            )
              .trim()
              .toLowerCase();
            const resolved = refs.get(refKey);
            if (resolved) {
              flushText();
              nodes.push({ type: "link", text: label, href: resolved });
              i = closeRef + 1;
              continue;
            }
          }
        }
      }
    }

    // Bold: **text** or __text__
    if ((ch === "*" && raw[i + 1] === "*") || (ch === "_" && raw[i + 1] === "_")) {
      const delim = ch + ch;
      const end = raw.indexOf(delim, i + 2);
      if (end > i + 2) {
        flushText();
        nodes.push({ type: "bold", text: raw.slice(i + 2, end) });
        i = end + 2;
        continue;
      }
    }

    // Strikethrough: ~~text~~
    if (ch === "~" && raw[i + 1] === "~") {
      const end = raw.indexOf("~~", i + 2);
      if (end > i + 2) {
        flushText();
        nodes.push({ type: "strike", text: raw.slice(i + 2, end) });
        i = end + 2;
        continue;
      }
    }

    // Italic: *text* (CJK-friendly)
    if (ch === "*" && raw[i + 1] !== "*" && raw[i + 1] !== " ") {
      const end = raw.indexOf("*", i + 1);
      if (end > i + 1 && raw[end - 1] !== " ") {
        flushText();
        nodes.push({ type: "italic", text: raw.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }

    // Inline HTML <img ...> or Autolink: <https://...>
    if (ch === "<") {
      const htmlImg = parseHtmlImgTag(raw, i);
      if (htmlImg) {
        flushText();
        nodes.push({
          type: "image",
          alt: htmlImg.alt,
          src: htmlImg.src,
        });
        i = htmlImg.endIndex;
        continue;
      }
      const end = raw.indexOf(">", i + 1);
      if (end > i + 1) {
        const inner = raw.slice(i + 1, end);
        if (/^https?:\/\/\S+$/i.test(inner)) {
          flushText();
          nodes.push({ type: "link", text: inner, href: inner });
          i = end + 1;
          continue;
        }
      }
    }

    buf += ch;
    i += 1;
  }

  flushText();
  return nodes;
}

export function inlinesToPlainText(inlines: InlineNode[]): string {
  const parts: string[] = [];
  for (const node of inlines) {
    switch (node.type) {
      case "text":
      case "bold":
      case "italic":
      case "strike":
      case "code":
      case "math":
      case "link":
        parts.push(node.text);
        break;
      case "image":
        break;
    }
  }
  return parts.join("");
}

function buildTranslatableSegment(
  inlines: InlineNode[],
  kind: TranslationSegmentKind,
  blockAnchor: string,
  seqRef: { value: number },
  isHeading = false,
): AstTranslatableSegment | null {
  const codeTexts: string[] = [];
  const mathTexts: string[] = [];
  const parts: string[] = [];

  for (const node of inlines) {
    if (node.type === "image") continue;
    if (node.type === "code") {
      const idx = codeTexts.length;
      codeTexts.push(node.text);
      parts.push(`{{C${idx}}}`);
      continue;
    }
    if (node.type === "math") {
      const idx = mathTexts.length;
      mathTexts.push(node.text);
      parts.push(`{{M${idx}}}`);
      continue;
    }
    parts.push(node.text);
  }

  const sourceText = normalizeTranslationSource(parts.join(""));
  if (!shouldTranslateEnToZh(sourceText)) return null;

  const id = `seg-${seqRef.value}`;
  seqRef.value += 1;
  return {
    id,
    hash: hashTranslationSource(sourceText),
    kind,
    blockAnchor,
    sourceText,
    codeTexts,
    mathTexts,
    isHeading,
  };
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  if (!trimmed) return false;
  const cells = trimmed.split("|");
  return (
    cells.length >= 1 &&
    cells.every((c) => /^\s*:?-{3,}:?\s*$/.test(c))
  );
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((c) => c.trim());
}

function isBlockStart(line: string, nextLine: string | undefined): boolean {
  if (!line.trim()) return true;
  if (/^\s*(`{3,}|~{3,})/.test(line)) return true;
  if (/^\s*\$\$\s*$/.test(line)) return true;
  if (/^\s*#{1,6}\s+/.test(line)) return true;
  if (/^\s*(?:[-*_]\s*){3,}$/.test(line)) return true;
  if (/^\s*>\s?/.test(line)) return true;
  if (/^\s*(?:[-*+]|\d+\.)\s+/.test(line)) return true;
  if (line.includes("|") && nextLine !== undefined && isTableSeparator(nextLine)) {
    return true;
  }
  return false;
}

/**
 * Parses a Markdown document into our two-level AST:
 * - Level 1 (`blocks`): exact baseline `h:<slug>` (H1-H3) and `block-<index>` anchors
 *   for cross-device progress & annotation interop.
 * - Level 2 (`segments`): translatable segments with `{{C0}}`/`{{M0}}` placeholders
 *   and exact `hashTranslationSource` hashes matching D1 `translations`.
 */
export function parseMarkdown(markdown: string): ParsedMarkdown {
  const { frontmatter, body } = parseFrontmatter(markdown);
  const rawLines = body.replace(/\r\n?/g, "\n").split("\n");
  const { bodyLines: lines, refs } = extractReferenceDefs(rawLines);

  const blocks: MdBlock[] = [];
  const toc: TocItem[] = [];
  const segments: AstTranslatableSegment[] = [];
  const seenAnchors = new Set<string>();
  const slugCounts = new Map<string, number>();
  const segSeq = { value: 0 };
  let hasMermaid = false;

  const allocAnchor = (headingId: string | null): { anchor: string; index: number } => {
    const index = blocks.length;
    let anchor = headingId ? `h:${headingId}` : `block-${index}`;
    if (anchor.length > 120) anchor = anchor.slice(0, 120);
    while (seenAnchors.has(anchor)) {
      anchor = `${anchor.slice(0, 110)}~${index}`;
    }
    seenAnchors.add(anchor);
    return { anchor, index };
  };

  const allocHeadingId = (text: string, level: number): string | null => {
    if (level > 3) return null;
    const base = slugifyHeading(text);
    const count = (slugCounts.get(base) ?? 0) + 1;
    slugCounts.set(base, count);
    return count === 1 ? base : `${base}-${count}`;
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? "";
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // 1. Fenced code block (``` or ~~~)
    const fenceMatch = /^\s*(`{3,}|~{3,})\s*(.*)$/.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1]!;
      const fenceChar = marker[0]!;
      const minLen = marker.length;
      const info = (fenceMatch[2] ?? "").trim();
      const language = (info.split(/\s+/)[0] ?? "").toLowerCase();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length) {
        const cur = lines[i] ?? "";
        const closeMatch = new RegExp(`^\\s*${fenceChar}{${minLen},}\\s*$`).exec(
          cur,
        );
        if (closeMatch) {
          i += 1;
          break;
        }
        codeLines.push(cur);
        i += 1;
      }
      const code = codeLines.join("\n");
      const { anchor, index } = allocAnchor(null);
      if (language === "mermaid") {
        hasMermaid = true;
        blocks.push({
          kind: "mermaid",
          anchor,
          index,
          source: code,
          hash: hashMermaid(code),
          plainText: code,
        });
      } else {
        blocks.push({
          kind: "code",
          anchor,
          index,
          language: language || "text",
          code,
          plainText: code,
        });
      }
      continue;
    }

    // 2. Display math block: $$ ... $$
    if (/^\s*\$\$\s*$/.test(line)) {
      const mathLines: string[] = [];
      i += 1;
      while (i < lines.length && !/^\s*\$\$\s*$/.test(lines[i] ?? "")) {
        mathLines.push(lines[i] ?? "");
        i += 1;
      }
      if (i < lines.length) i += 1;
      const tex = mathLines.join("\n").trim();
      const { anchor, index } = allocAnchor(null);
      blocks.push({
        kind: "math_block",
        anchor,
        index,
        tex,
        plainText: tex,
      });
      continue;
    }

    // 3. Heading (#..######)
    const headingMatch = /^\s*(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (headingMatch) {
      const level = headingMatch[1]!.length;
      const rawText = headingMatch[2]!;
      const inlines = parseInlines(rawText, refs);
      const plainText = inlinesToPlainText(inlines).trim();
      const headingId = allocHeadingId(plainText, level);
      const { anchor, index } = allocAnchor(headingId);
      const seg = buildTranslatableSegment(
        inlines,
        "heading",
        anchor,
        segSeq,
        true,
      );
      if (seg) segments.push(seg);
      if (headingId) {
        toc.push({ id: headingId, anchor, text: plainText, level });
      }
      blocks.push({
        kind: "heading",
        anchor,
        index,
        level,
        headingId,
        inlines,
        plainText,
        segment: seg,
      });
      i += 1;
      continue;
    }

    // 4. Thematic break (--- / *** / ___)
    if (/^\s*(?:[-*_]\s*){3,}$/.test(line)) {
      const { anchor, index } = allocAnchor(null);
      blocks.push({ kind: "hr", anchor, index, plainText: "" });
      i += 1;
      continue;
    }

    // 5. Blockquote (> ...)
    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i] ?? "")) {
        quoteLines.push((lines[i] ?? "").replace(/^\s*>\s?/, ""));
        i += 1;
      }
      const { anchor, index } = allocAnchor(null);
      const rawParas = quoteLines.join("\n").split(/\n\s*\n/);
      const paragraphs: Array<{
        inlines: InlineNode[];
        plainText: string;
        segment: AstTranslatableSegment | null;
      }> = [];
      for (const rawPara of rawParas) {
        const cleaned = rawPara.trim().replace(/\n+/g, " ");
        if (!cleaned) continue;
        const inlines = parseInlines(cleaned, refs);
        const plainText = inlinesToPlainText(inlines);
        const seg = buildTranslatableSegment(inlines, "quote", anchor, segSeq);
        if (seg) segments.push(seg);
        paragraphs.push({ inlines, plainText, segment: seg });
      }
      blocks.push({
        kind: "blockquote",
        anchor,
        index,
        paragraphs,
        plainText: paragraphs.map((p) => p.plainText).join("\n"),
      });
      continue;
    }

    // 6. GFM Table
    if (
      line.includes("|") &&
      i + 1 < lines.length &&
      isTableSeparator(lines[i + 1] ?? "")
    ) {
      const { anchor, index } = allocAnchor(null);
      const headerTexts = splitTableRow(line);
      i += 2; // skip header & separator
      const headers: MdTableCell[] = headerTexts.map((cellText) => {
        const inlines = parseInlines(cellText, refs);
        const plainText = inlinesToPlainText(inlines);
        const seg = buildTranslatableSegment(inlines, "table", anchor, segSeq);
        if (seg) segments.push(seg);
        return { inlines, plainText, segment: seg };
      });
      const rows: MdTableCell[][] = [];
      while (
        i < lines.length &&
        (lines[i] ?? "").trim() !== "" &&
        (lines[i] ?? "").includes("|")
      ) {
        const rowTexts = splitTableRow(lines[i] ?? "");
        const rowCells: MdTableCell[] = rowTexts.map((cellText) => {
          const inlines = parseInlines(cellText, refs);
          const plainText = inlinesToPlainText(inlines);
          const seg = buildTranslatableSegment(
            inlines,
            "table",
            anchor,
            segSeq,
          );
          if (seg) segments.push(seg);
          return { inlines, plainText, segment: seg };
        });
        rows.push(rowCells);
        i += 1;
      }
      const allRowStrings = [
        headers.map((h) => h.plainText).join(" | "),
        ...rows.map((r) => r.map((c) => c.plainText).join(" | ")),
      ];
      blocks.push({
        kind: "table",
        anchor,
        index,
        headers,
        rows,
        plainText: allRowStrings.join("\n"),
      });
      continue;
    }

    // 7. Unordered / Ordered List
    const listStart = /^\s*([-*+]|\d+\.)\s+(.*)$/.exec(line);
    if (listStart) {
      const ordered = /^\d+\./.test(listStart[1]!);
      const { anchor, index } = allocAnchor(null);
      const items: MdListItem[] = [];
      while (i < lines.length) {
        const cur = lines[i] ?? "";
        const m = ordered
          ? /^\s*\d+\.\s+(.*)$/.exec(cur)
          : /^\s*[-*+]\s+(.*)$/.exec(cur);
        if (!m) break;
        let itemRaw = m[1]!;
        let checked: boolean | undefined;
        const taskMatch = /^\[([ xX])\]\s+(.*)$/.exec(itemRaw);
        if (taskMatch) {
          checked = taskMatch[1]!.toLowerCase() === "x";
          itemRaw = taskMatch[2]!;
        }
        i += 1;
        // Continuation indented lines
        while (
          i < lines.length &&
          /^\s{2,}\S/.test(lines[i] ?? "") &&
          !/^\s*(?:[-*+]|\d+\.)\s+/.test(lines[i] ?? "")
        ) {
          itemRaw += " " + (lines[i] ?? "").trim();
          i += 1;
        }
        const inlines = parseInlines(itemRaw.trim(), refs);
        const plainText = inlinesToPlainText(inlines);
        const seg = buildTranslatableSegment(inlines, "list", anchor, segSeq);
        if (seg) segments.push(seg);
        items.push({ checked, inlines, plainText, segment: seg });
      }
      blocks.push({
        kind: "list",
        anchor,
        index,
        ordered,
        items,
        plainText: items.map((it) => it.plainText).join("\n"),
      });
      continue;
    }

    // 8. Paragraph (or standalone lifted image)
    const paraLines: string[] = [line.trim()];
    i += 1;
    while (
      i < lines.length &&
      !isBlockStart(lines[i] ?? "", lines[i + 1])
    ) {
      paraLines.push((lines[i] ?? "").trim());
      i += 1;
    }
    const paraRaw = paraLines.join(" ");
    const inlines = parseInlines(paraRaw, refs);
    const { anchor, index } = allocAnchor(null);

    // Lift image-only paragraph (1 or more consecutive/same-line images) to explicit `image` blocks
    const nonEmptyInlines = inlines.filter(
      (n) => !(n.type === "text" && !n.text.trim()),
    );
    if (
      nonEmptyInlines.length > 0 &&
      nonEmptyInlines.every((n) => n.type === "image")
    ) {
      for (let imgIdx = 0; imgIdx < nonEmptyInlines.length; imgIdx += 1) {
        const img = nonEmptyInlines[imgIdx]!;
        if (img.type !== "image") continue;
        const imgAnchor = imgIdx === 0 ? { anchor, index } : allocAnchor(null);
        blocks.push({
          kind: "image",
          anchor: imgAnchor.anchor,
          index: imgAnchor.index,
          alt: img.alt,
          src: img.src,
          href: img.href,
          plainText: img.alt,
        });
      }
      continue;
    }

    const plainText = inlinesToPlainText(inlines);
    const seg = buildTranslatableSegment(inlines, "paragraph", anchor, segSeq);
    if (seg) segments.push(seg);
    blocks.push({
      kind: "paragraph",
      anchor,
      index,
      inlines,
      plainText,
      segment: seg,
    });
  }

  return {
    frontmatter,
    blocks,
    toc,
    segments,
    hasMermaid,
  };
}
