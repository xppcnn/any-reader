import type { ProgressEntry, ProgressKind } from "../../../../src/shared/types";

export const START_FRACTION = 0.05;

export function baseIndexFor(kind: ProgressKind): number {
  return kind === "pdf" ? 1 : 0;
}

export function isProgressStarted(
  entry: Pick<ProgressEntry, "kind" | "index" | "fraction">,
): boolean {
  return (
    entry.index > baseIndexFor(entry.kind) || entry.fraction >= START_FRACTION
  );
}

export interface BlockMetric {
  anchor: string;
  top: number;
  height: number;
}

export interface AnchorMeasurement {
  index: number;
  anchor: string;
  fraction: number;
}

export function computeAnchorFromMetrics(
  blocks: BlockMetric[],
  lineY: number,
): AnchorMeasurement {
  if (blocks.length === 0) return { index: 0, anchor: "block-0", fraction: 0 };
  const first = blocks[0]!;
  if (lineY < first.top) return { index: 0, anchor: first.anchor, fraction: 0 };

  let candidateIndex = 0;
  for (let i = 0; i < blocks.length; i += 1) {
    if (blocks[i]!.top <= lineY) candidateIndex = i;
    else break;
  }
  const block = blocks[candidateIndex]!;
  const height = Math.max(1, block.height);
  const fraction = Math.min(1, Math.max(0, (lineY - block.top) / height));
  const rounded = Math.round(fraction * 100) / 100;
  return { index: candidateIndex, anchor: block.anchor, fraction: rounded };
}

export function resolveAnchorIndex(
  blocks: Array<{ anchor: string }>,
  entry: Pick<ProgressEntry, "anchor" | "index">,
): number {
  if (blocks.length === 0) return -1;
  const exact = blocks.findIndex((block) => block.anchor === entry.anchor);
  if (exact >= 0) return exact;
  return Math.min(blocks.length - 1, Math.max(0, entry.index));
}

export interface BlockJumpTarget {
  anchor?: string;
  quote?: string;
  assetKey?: string;
  startOffset?: number;
}

export interface SearchableBlock {
  anchor: string;
  plainText: string;
  kind?: string;
  src?: string;
  hash?: string;
}

function normalizeMatchText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export function parseNumericBlockIndex(anchor?: string): number | null {
  if (!anchor) return null;
  const m = /^block-(\d+)$/.exec(anchor.trim());
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function parsePdfPageAnchor(anchor?: string, assetKey?: string): number | null {
  for (const raw of [anchor, assetKey]) {
    if (!raw) continue;
    const m = /^page-(\d+)$/.exec(raw.trim());
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n >= 1) return n;
    }
  }
  return null;
}

function blockMatchesQuote(
  plainText: string,
  rawQuote: string,
): "exact" | "normalized" | "prefix" | null {
  if (!plainText || !rawQuote) return null;
  if (plainText.includes(rawQuote)) return "exact";
  const normBlock = normalizeMatchText(plainText);
  const normQuote = normalizeMatchText(rawQuote);
  if (!normQuote) return null;
  if (normBlock.includes(normQuote)) return "normalized";
  if (normQuote.length >= 16) {
    const prefix = normQuote.slice(0, 24);
    if (normBlock.includes(prefix)) return "prefix";
  }
  return null;
}

/**
 * Resolves an annotation or TOC jump target to the exact block index.
 *
 * When jumping from an annotation (especially one created on Web where `block-N`
 * numbering can differ slightly from NSH's parser), verifies that the block at
 * `anchor` actually contains `quote`; if not, searches all blocks for the quote
 * and picks the match closest to the numeric block index.
 */
export function resolveTargetBlockIndex(
  blocks: SearchableBlock[],
  target: BlockJumpTarget,
): number {
  if (blocks.length === 0) return -1;

  const anchor = target.anchor?.trim() ?? "";
  const quote = target.quote?.trim() ?? "";
  const assetKey = target.assetKey?.trim() ?? "";

  const exactIdx = anchor
    ? blocks.findIndex((block) => block.anchor === anchor)
    : -1;

  // 1. Exact anchor match: accept immediately only if there is no quote/assetKey
  //    to cross-check, or if the anchored block actually matches them.
  if (exactIdx >= 0) {
    const candidate = blocks[exactIdx]!;
    const assetMatches =
      !assetKey ||
      (candidate.kind === "image" && candidate.src === assetKey) ||
      (candidate.kind === "mermaid" && candidate.hash === assetKey);
    const quoteMatches = !quote || Boolean(blockMatchesQuote(candidate.plainText, quote));
    if (quoteMatches && assetMatches) {
      return exactIdx;
    }
  }

  // 2. Quote-based calibration across all blocks (handles Web <-> NSH block-index drift).
  if (quote) {
    const referenceIdx =
      exactIdx >= 0 ? exactIdx : (parseNumericBlockIndex(anchor) ?? 0);
    const tierOrder = { exact: 0, normalized: 1, prefix: 2 } as const;
    let bestIdx = -1;
    let bestTier = 99;
    let bestDist = Infinity;

    for (let i = 0; i < blocks.length; i += 1) {
      const match = blockMatchesQuote(blocks[i]!.plainText, quote);
      if (!match) continue;
      const tier = tierOrder[match];
      const dist = Math.abs(i - referenceIdx);
      if (tier < bestTier || (tier === bestTier && dist < bestDist)) {
        bestTier = tier;
        bestDist = dist;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0) return bestIdx;
  }

  // 3. Asset match for image / mermaid annotations.
  if (assetKey) {
    const assetIdx = blocks.findIndex(
      (b) =>
        (b.kind === "image" && b.src === assetKey) ||
        (b.kind === "mermaid" && b.hash === assetKey),
    );
    if (assetIdx >= 0) return assetIdx;
  }

  // 4. Fallback to exact anchor or clamped numeric index.
  if (exactIdx >= 0) return exactIdx;
  const fallbackIdx = parseNumericBlockIndex(anchor) ?? 0;
  return Math.min(blocks.length - 1, Math.max(0, fallbackIdx));
}

export function progressPercent(
  entry: Pick<ProgressEntry, "kind" | "index" | "fraction" | "total">,
): number {
  const total = Math.max(1, entry.total || 1);
  const position =
    entry.kind === "pdf"
      ? Math.max(0, entry.index - 1) + entry.fraction
      : entry.index + entry.fraction;
  return Math.min(100, Math.max(0, Math.round((position / total) * 100)));
}

export function progressText(
  entry: Pick<ProgressEntry, "kind" | "index" | "fraction" | "total">,
): string {
  if (entry.kind === "pdf") {
    const total = entry.total > 0 ? ` / ${entry.total}` : "";
    return `第 ${entry.index}${total} 页`;
  }
  const percent = progressPercent(entry);
  if (percent >= 100) return "已读完";
  return `已读 ${percent}%`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function singleMetaLabel(
  entry: Pick<ProgressEntry, "kind" | "index" | "fraction" | "total"> | null | undefined,
  sizeLabel: string,
): string {
  if (!entry || !isProgressStarted(entry)) return `单篇文档 · ${sizeLabel}`;
  return `单篇文档 · ${progressText(entry)}`;
}

export function formatRelativeTime(timestamp: number, now = Date.now()): string {
  const diff = Math.max(0, now - timestamp);
  const minute = 60_000;
  const hour = 3_600_000;
  const day = 86_400_000;
  if (diff < minute) return "刚刚";
  if (diff < hour) return `${Math.floor(diff / minute)} 分钟前`;
  if (diff < day) return `${Math.floor(diff / hour)} 小时前`;
  if (diff < 30 * day) return `${Math.floor(diff / day)} 天前`;
  const date = new Date(timestamp);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function isBookDescendantDoc(
  path: string,
  folderPrefix: string,
): boolean {
  if (!folderPrefix.endsWith("/")) return false;
  if (!path.startsWith(folderPrefix)) return false;
  const rest = path.slice(folderPrefix.length);
  if (!rest) return false;
  return rest
    .split("/")
    .every((segment) => segment.length > 0 && !segment.startsWith("."));
}

export interface FolderProgress {
  started: number;
  last: ProgressEntry;
}

export function folderProgress(
  entries: ProgressEntry[],
  folderPrefix: string,
): FolderProgress | null {
  let started = 0;
  let last: ProgressEntry | null = null;
  for (const entry of entries) {
    if (!isBookDescendantDoc(entry.path, folderPrefix)) continue;
    if (!isProgressStarted(entry)) continue;
    started += 1;
    if (!last || entry.updatedAt > last.updatedAt) last = entry;
  }
  return last ? { started, last } : null;
}

export function folderMetaLabel(
  progress: FolderProgress | null,
  totalDocs: number,
  now = Date.now(),
  hasSubfolders = false,
): string | null {
  if (!progress) return null;
  const relative = formatRelativeTime(progress.last.updatedAt, now);
  const timeText = relative === "刚刚" ? "刚刚" : `上次 ${relative}`;
  if (hasSubfolders) {
    return `已读 ${progress.started} 篇 · ${timeText}`;
  }
  const total = Math.max(totalDocs, progress.started);
  return `已读 ${progress.started} / ${total} 篇 · ${timeText}`;
}

export function selectResumeDoc(
  entries: ProgressEntry[],
  folderPrefix: string,
): string | null {
  const progress = folderProgress(entries, folderPrefix);
  return progress ? progress.last.path : null;
}
