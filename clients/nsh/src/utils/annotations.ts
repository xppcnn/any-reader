import type { Annotation } from "../../../../src/shared/types";

export const ANNOTATION_CONTEXT = 32;

export interface TextAnchorFields {
  startOffset: number;
  endOffset: number;
  quote: string;
  prefix: string;
  suffix: string;
}

export function buildTextAnchor(
  fullText: string,
  start: number,
  end: number,
): TextAnchorFields | null {
  if (!Number.isInteger(start) || !Number.isInteger(end)) return null;
  if (start < 0 || end > fullText.length || end <= start) return null;
  const quote = fullText.slice(start, end);
  if (!quote.trim()) return null;
  return {
    startOffset: start,
    endOffset: end,
    quote,
    prefix: fullText.slice(Math.max(0, start - ANNOTATION_CONTEXT), start),
    suffix: fullText.slice(end, Math.min(fullText.length, end + ANNOTATION_CONTEXT)),
  };
}

function nearestOccurrence(
  haystack: string,
  needle: string,
  expectedStart: number,
): number {
  let best = -1;
  let bestDistance = Number.POSITIVE_INFINITY;
  let from = 0;
  while (from <= haystack.length - needle.length) {
    const found = haystack.indexOf(needle, from);
    if (found === -1) break;
    const distance = Math.abs(found - expectedStart);
    if (distance < bestDistance) {
      best = found;
      bestDistance = distance;
    }
    from = found + Math.max(1, needle.length);
  }
  return best;
}

export function resolveTextAnchor(
  fullText: string,
  stored: Pick<
    TextAnchorFields,
    "startOffset" | "endOffset" | "quote" | "prefix" | "suffix"
  >,
): { start: number; end: number } | null {
  const { quote } = stored;
  if (!quote) return null;
  const { startOffset: start, endOffset: end } = stored;
  if (
    Number.isInteger(start) &&
    Number.isInteger(end) &&
    start >= 0 &&
    end <= fullText.length &&
    end > start &&
    fullText.slice(start, end) === quote
  ) {
    return { start, end };
  }
  if (stored.prefix || stored.suffix) {
    const context = `${stored.prefix}${quote}${stored.suffix}`;
    const found = fullText.indexOf(context);
    if (found >= 0) {
      const contextStart = found + stored.prefix.length;
      return { start: contextStart, end: contextStart + quote.length };
    }
  }
  const found = nearestOccurrence(fullText, quote, start);
  if (found >= 0) return { start: found, end: found + quote.length };
  return null;
}

function kindLabel(annotation: Annotation): string {
  if (annotation.targetType === "image") return "图片摘录";
  if (annotation.targetType === "mermaid") return "图表摘录";
  if (annotation.targetType === "pdf_page") return "PDF 页面";
  return annotation.docKind === "pdf" ? "PDF 摘录" : "文字摘录";
}

function quoteLines(text: string): string {
  return text
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
}

export function buildAnnotationsMarkdown(annotations: Annotation[]): string {
  const groups = new Map<string, Annotation[]>();
  for (const annotation of annotations) {
    const list = groups.get(annotation.docPath);
    if (list) list.push(annotation);
    else groups.set(annotation.docPath, [annotation]);
  }
  const lines: string[] = ["# Any Reader 摘录", ""];
  for (const [docPath, items] of groups) {
    lines.push(`## ${docPath}`, "");
    for (const annotation of items) {
      lines.push(`### ${kindLabel(annotation)}`);
      if (annotation.targetType === "text") {
        lines.push("", quoteLines(annotation.quote));
      } else {
        lines.push(
          "",
          annotation.quote ? `> ${annotation.quote}` : `> ${annotation.assetKey}`,
        );
      }
      if (annotation.note) lines.push("", `笔记：${annotation.note}`);
      if (annotation.qa.length > 0) {
        lines.push("", "**问答**");
        for (const turn of annotation.qa) {
          lines.push(
            "",
            `- 问：${turn.question}`,
            `  答：${turn.answer.replace(/\n/g, "\n     ")}`,
          );
        }
      }
      lines.push("");
    }
  }
  return lines.join("\n").trimEnd() + "\n";
}
