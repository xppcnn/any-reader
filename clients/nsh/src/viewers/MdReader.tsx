import {
  Clipboard,
  openUrl,
  Scroll,
  signal,
  Text,
  View,
  type Bounds,
  type ScrollRef,
} from "nsh";
import { Button } from "nsh/base";
import { isExternalUrl, resolveRelativeKey } from "../../../../src/shared/path";
import type { Annotation, AnnotationColor } from "../../../../src/shared/types";
import { AuthImage } from "../components/AuthImage";
import type {
  AstTranslatableSegment,
  InlineNode,
  MdBlock,
} from "../markdown/parser";
import { readingFontSize, readingMaxWidth } from "../stores/prefsStore";
import {
  currentDocPath,
  docJumpTargetAnchor,
  docParsedMd,
  docSavedProgress,
  nextSiblingPath,
  openDocument,
  prevSiblingPath,
  reportReadingProgress,
} from "../stores/readerStore";
import {
  computeAnchorFromMetrics,
  resolveAnchorIndex,
  type BlockMetric,
} from "../utils/progress";
import { viewerKindFor } from "../utils/viewerKind";

export interface SelectionTrigger {
  blockAnchor: string;
  text: string;
  startOffset: number;
  endOffset: number;
  fullText: string;
  pageBounds?: Bounds;
}

export interface MdReaderProps {
  /** Optional M2 translation renderer placed directly beneath each translatable segment. */
  renderTranslation?: (segment: AstTranslatableSegment) => unknown;
  /** Optional M2 mode flag: when true, hides original prose if translation is available. */
  shouldHideOriginal?: (segment: AstTranslatableSegment) => boolean;
  /** Optional M2 annotations grouped by blockAnchor for persistent inline highlight backgrounds. */
  annotationsByAnchor?: () => Record<string, Annotation[]>;
  /** Optional M2 callback fired when the user finishes selecting text in a block. */
  onSelection?: (sel: SelectionTrigger) => void;
  /** Optional M2 callback for asking AI about an image. */
  onAskImage?: (assetKey: string, dataUri: string | null) => void;
  /** Optional M2 callback for asking AI about a Mermaid block. */
  onAskMermaid?: (source: string, hash: string) => void;
}

const HIGHLIGHT_BG: Record<AnnotationColor, string> = {
  yellow: "rgba(230, 184, 76, 0.32)",
  green: "rgba(91, 163, 115, 0.28)",
  blue: "rgba(92, 136, 214, 0.28)",
};

function handleLinkHref(href: string): void {
  const trimmed = href.trim();
  if (!trimmed) return;
  if (trimmed.startsWith("#")) {
    docJumpTargetAnchor.set(`h:${trimmed.slice(1)}`);
    return;
  }
  if (isExternalUrl(trimmed)) {
    void openUrl(trimmed).catch(() => {});
    return;
  }
  const docPath = currentDocPath();
  if (!docPath) return;
  const resolved = resolveRelativeKey(docPath, trimmed, { allowHash: true });
  if (!resolved) return;
  if (viewerKindFor(resolved.key) !== "unsupported") {
    void openDocument(resolved.key, {
      targetAnchor: resolved.hash ? `h:${resolved.hash}` : undefined,
    });
  }
}

interface HighlightSpan {
  start: number;
  end: number;
  color: AnnotationColor;
}

function buildHighlightSpans(
  plainText: string,
  anns: Annotation[] | undefined,
): HighlightSpan[] {
  if (!anns || anns.length === 0) return [];
  const spans: HighlightSpan[] = [];
  for (const ann of anns) {
    if (ann.targetType !== "text" || !ann.quote) continue;
    let start = ann.startOffset;
    let end = ann.endOffset;
    if (
      start < 0 ||
      end > plainText.length ||
      end <= start ||
      plainText.slice(start, end) !== ann.quote
    ) {
      const idx = plainText.indexOf(ann.quote);
      if (idx < 0) continue;
      start = idx;
      end = idx + ann.quote.length;
    }
    spans.push({ start, end, color: ann.color });
  }
  spans.sort((a, b) => a.start - b.start);
  return spans;
}

function RenderInlineRun(props: {
  inlines: InlineNode[];
  fontSize: number;
  lineHeight: number;
  fontWeight?: number;
  plainText: string;
  annotations?: Annotation[];
}) {
  const spans = buildHighlightSpans(props.plainText, props.annotations);

  // Fast path: when highlights exist on this block, split plainText cleanly so every highlight is visible
  if (spans.length > 0) {
    const pieces: Array<{ text: string; bg?: string }> = [];
    let cursor = 0;
    for (const sp of spans) {
      if (sp.start > cursor) {
        pieces.push({ text: props.plainText.slice(cursor, sp.start) });
      }
      const segStart = Math.max(cursor, sp.start);
      if (sp.end > segStart) {
        pieces.push({
          text: props.plainText.slice(segStart, sp.end),
          bg: HIGHLIGHT_BG[sp.color],
        });
        cursor = sp.end;
      }
    }
    if (cursor < props.plainText.length) {
      pieces.push({ text: props.plainText.slice(cursor) });
    }
    return (
      <Text
        class="text-foreground"
        style={{
          fontSize: props.fontSize,
          lineHeight: props.lineHeight,
          fontWeight: props.fontWeight ?? 400,
        }}
      >
        {pieces.map((p) => (
          <Text
            style={p.bg ? { backgroundColor: p.bg } : undefined}
          >
            {p.text}
          </Text>
        ))}
      </Text>
    );
  }

  return (
    <Text
      class="text-foreground"
      style={{
        fontSize: props.fontSize,
        lineHeight: props.lineHeight,
        fontWeight: props.fontWeight ?? 400,
      }}
    >
      {props.inlines.map((node) => {
        switch (node.type) {
          case "text":
            return <Text>{node.text}</Text>;
          case "bold":
            return <Text style={{ fontWeight: 700 }}>{node.text}</Text>;
          case "italic":
            return <Text style={{ fontStyle: "italic" }}>{node.text}</Text>;
          case "strike":
            return (
              <Text style={{ textDecorationLine: "line-through" }}>
                {node.text}
              </Text>
            );
          case "code":
            return (
              <Text
                class="bg-code-bg text-foreground"
                style={{
                  fontFamily: "monospace",
                  fontSize: Math.max(12, props.fontSize - 2),
                }}
              >
                {` ${node.text} `}
              </Text>
            );
          case "math":
            return (
              <Text
                class="bg-muted text-primary"
                style={{
                  fontFamily: "monospace",
                  fontSize: Math.max(12, props.fontSize - 1),
                }}
              >
                {`$${node.text}$`}
              </Text>
            );
          case "link":
            return (
              <Text
                class="text-primary"
                style={{ textDecorationLine: "underline" }}
                onPress={() => handleLinkHref(node.href)}
              >
                {node.text}
              </Text>
            );
          case "image":
            return (
              <Text class="text-muted-foreground">{`[图: ${node.alt || node.src}]`}</Text>
            );
        }
      })}
    </Text>
  );
}

function CodeBlockView(props: { language: string; code: string }) {
  const copied = signal(false);
  return (
    <View class="w-full rounded-xl bg-code-bg border border-border overflow-hidden">
      <View class="flex-row items-center justify-between px-3.5 py-2 border-b border-border bg-muted">
        <Text
          class="text-muted-foreground"
          style={{ fontSize: 11, fontFamily: "monospace" }}
        >
          {props.language}
        </Text>
        <Button
          onPress={() => {
            void Clipboard.writeText(props.code).then(() => {
              copied.set(true);
              setTimeout(() => copied.set(false), 1500);
            });
          }}
          class="px-2 py-0.5 rounded bg-card border border-border"
        >
          <Text class="text-foreground" style={{ fontSize: 11 }}>
            {copied() ? "已复制" : "复制"}
          </Text>
        </Button>
      </View>
      <Scroll horizontal={true} contentStyle={{ padding: 14 }}>
        <View selectable={true}>
          <Text
            class="text-foreground"
            style={{
              fontFamily: "monospace",
              fontSize: 13,
              lineHeight: 20,
            }}
          >
            {props.code}
          </Text>
        </View>
      </Scroll>
    </View>
  );
}

function MermaidBlockView(props: {
  source: string;
  hash: string;
  onAskMermaid?: (source: string, hash: string) => void;
}) {
  const showSource = signal(false);
  return (
    <View class="w-full rounded-xl bg-card border border-border overflow-hidden">
      <View class="flex-row items-center justify-between px-3.5 py-2 border-b border-border bg-muted">
        <Text
          class="text-foreground"
          style={{ fontSize: 12, fontWeight: 600 }}
        >
          Mermaid 图表
        </Text>
        <View class="flex-row items-center" style={{ gap: 6 }}>
          <Button
            onPress={() => showSource.update((v) => !v)}
            class="px-2 py-0.5 rounded bg-card border border-border"
          >
            <Text class="text-foreground" style={{ fontSize: 11 }}>
              {showSource() ? "收起源码" : "查看源码"}
            </Text>
          </Button>
          {props.onAskMermaid ? (
            <Button
              onPress={() => props.onAskMermaid?.(props.source, props.hash)}
              class="px-2 py-0.5 rounded bg-accent border border-border"
            >
              <Text
                class="text-accent-foreground"
                style={{ fontSize: 11, fontWeight: 600 }}
              >
                问这张图
              </Text>
            </Button>
          ) : null}
        </View>
      </View>
      <View class="p-3.5">
        <Text
          class="text-muted-foreground"
          style={{ fontSize: 12, marginBottom: showSource() ? 8 : 0 }}
        >
          {`${props.source.split("\n")[0]?.trim() || "diagram"}（共 ${props.source.split("\n").length} 行）`}
        </Text>
        {showSource() ? (
          <View class="rounded-lg bg-code-bg p-3 border border-border">
            <Text
              class="text-foreground"
              style={{ fontFamily: "monospace", fontSize: 12, lineHeight: 18 }}
            >
              {props.source}
            </Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}

export function MdReader(props: MdReaderProps) {
  let scrollRef: ScrollRef | null = null;
  let viewportHeight = 680;
  let restoredDocPath: string | null = null;
  const blockLayouts = new Map<string, { top: number; height: number }>();

  const estimateYForIndex = (blocks: MdBlock[], targetIndex: number): number => {
    let y = 0;
    for (let i = 0; i < targetIndex && i < blocks.length; i += 1) {
      const b = blocks[i]!;
      const measured = blockLayouts.get(b.anchor);
      y += measured ? measured.height + 14 : 56;
    }
    return y;
  };

  const scrollToAnchor = (anchor: string, fallbackIndex = 0) => {
    const parsed = docParsedMd();
    if (!parsed || !scrollRef) return;
    const idx = resolveAnchorIndex(parsed.blocks, {
      anchor,
      index: fallbackIndex,
    });
    if (idx < 0) return;
    const block = parsed.blocks[idx]!;
    const measured = blockLayouts.get(block.anchor);
    const y = measured ? measured.top : estimateYForIndex(parsed.blocks, idx);
    scrollRef.scrollTo({ y: Math.max(0, y - 16), animated: false });
  };

  const maybeRestoreProgress = () => {
    const docPath = currentDocPath();
    const parsed = docParsedMd();
    const saved = docSavedProgress();
    if (!docPath || !parsed || !scrollRef) return;

    const jumpAnchor = docJumpTargetAnchor();
    if (jumpAnchor) {
      docJumpTargetAnchor.set(null);
      scrollToAnchor(jumpAnchor, 0);
      restoredDocPath = docPath;
      return;
    }

    if (restoredDocPath === docPath) return;
    if (saved && saved.path === docPath && saved.kind === "markdown") {
      restoredDocPath = docPath;
      scrollToAnchor(saved.anchor, saved.index);
    }
  };

  const handleScroll = (offsetY: number) => {
    const parsed = docParsedMd();
    if (!parsed || parsed.blocks.length === 0) return;
    const metrics: BlockMetric[] = [];
    let cursorY = 0;
    for (const block of parsed.blocks) {
      const m = blockLayouts.get(block.anchor);
      const top = m ? m.top : cursorY;
      const height = m ? Math.max(1, m.height) : 48;
      metrics.push({ anchor: block.anchor, top, height });
      cursorY = top + height + 14;
    }
    const lineY = offsetY + Math.min(80, viewportHeight * 0.1);
    const found = computeAnchorFromMetrics(metrics, lineY);
    reportReadingProgress({
      kind: "markdown",
      anchor: found.anchor,
      index: found.index,
      fraction: found.fraction,
      total: parsed.blocks.length,
    });
  };

  const handleBlockSelection = (
    blockAnchor: string,
    fullText: string,
    e: {
      text: string;
      start?: number;
      pageBounds?: Bounds;
      dragging: boolean;
    },
  ) => {
    if (e.dragging || !e.text.trim()) return;
    const start =
      typeof e.start === "number" ? e.start : fullText.indexOf(e.text);
    if (start < 0) return;
    props.onSelection?.({
      blockAnchor,
      text: e.text,
      startOffset: start,
      endOffset: start + e.text.length,
      fullText,
      pageBounds: e.pageBounds,
    });
  };

  const renderBlock = (block: MdBlock) => {
    const baseSize = readingFontSize();
    const baseLine = Math.round(baseSize * 1.72);
    const anns = () => props.annotationsByAnchor?.()[block.anchor];

    const recordLayout = (e: { bounds: Bounds }) => {
      blockLayouts.set(block.anchor, {
        top: e.bounds.origin.y,
        height: Math.max(1, e.bounds.size.height),
      });
      maybeRestoreProgress();
    };

    switch (block.kind) {
      case "heading": {
        const sizes = [28, 23, 19, 17, 15, 14];
        const hSize = sizes[Math.min(5, Math.max(0, block.level - 1))] ?? 18;
        const hideOrig = () =>
          Boolean(
            block.segment && props.shouldHideOriginal?.(block.segment),
          );
        return (
          <View
            testID={`md-block-${block.anchor}`}
            onLayout={recordLayout}
            style={{ marginTop: block.level <= 2 ? 14 : 8, gap: 6 }}
          >
            {!hideOrig() ? (
              <View
                selectable={true}
                onSelectionChange={(e) =>
                  handleBlockSelection(block.anchor, block.plainText, e)
                }
              >
                <RenderInlineRun
                  inlines={block.inlines}
                  fontSize={hSize}
                  lineHeight={Math.round(hSize * 1.38)}
                  fontWeight={700}
                  plainText={block.plainText}
                  annotations={anns()}
                />
              </View>
            ) : null}
            {block.segment && props.renderTranslation
              ? (props.renderTranslation(block.segment) as any)
              : null}
          </View>
        );
      }

      case "paragraph": {
        const hideOrig = () =>
          Boolean(
            block.segment && props.shouldHideOriginal?.(block.segment),
          );
        return (
          <View
            testID={`md-block-${block.anchor}`}
            onLayout={recordLayout}
            style={{ gap: 6 }}
          >
            {!hideOrig() ? (
              <View
                selectable={true}
                onSelectionChange={(e) =>
                  handleBlockSelection(block.anchor, block.plainText, e)
                }
              >
                <RenderInlineRun
                  inlines={block.inlines}
                  fontSize={baseSize}
                  lineHeight={baseLine}
                  plainText={block.plainText}
                  annotations={anns()}
                />
              </View>
            ) : null}
            {block.segment && props.renderTranslation
              ? (props.renderTranslation(block.segment) as any)
              : null}
          </View>
        );
      }

      case "image":
        return (
          <View testID={`md-block-${block.anchor}`} onLayout={recordLayout}>
            <AuthImage
              src={block.src}
              alt={block.alt}
              docPath={currentDocPath() ?? undefined}
              onAskImage={props.onAskImage}
            />
          </View>
        );

      case "code":
        return (
          <View testID={`md-block-${block.anchor}`} onLayout={recordLayout}>
            <CodeBlockView language={block.language} code={block.code} />
          </View>
        );

      case "mermaid":
        return (
          <View testID={`md-block-${block.anchor}`} onLayout={recordLayout}>
            <MermaidBlockView
              source={block.source}
              hash={block.hash}
              onAskMermaid={props.onAskMermaid}
            />
          </View>
        );

      case "math_block":
        return (
          <View
            testID={`md-block-${block.anchor}`}
            onLayout={recordLayout}
            class="rounded-xl bg-muted border border-border px-4 py-3"
          >
            <Text
              class="text-primary"
              style={{
                fontFamily: "monospace",
                fontSize: Math.max(13, baseSize - 1),
                lineHeight: 22,
              }}
            >
              {`$$ ${block.tex} $$`}
            </Text>
          </View>
        );

      case "blockquote":
        return (
          <View
            testID={`md-block-${block.anchor}`}
            onLayout={recordLayout}
            class="rounded-r-xl bg-quote-bg border-l-4 border-primary px-4 py-3"
            style={{ gap: 8 }}
          >
            {block.paragraphs.map((para) => {
              const hideOrig = () =>
                Boolean(
                  para.segment && props.shouldHideOriginal?.(para.segment),
                );
              return (
                <View style={{ gap: 5 }}>
                  {!hideOrig() ? (
                    <View
                      selectable={true}
                      onSelectionChange={(e) =>
                        handleBlockSelection(block.anchor, para.plainText, e)
                      }
                    >
                      <RenderInlineRun
                        inlines={para.inlines}
                        fontSize={baseSize}
                        lineHeight={baseLine}
                        plainText={para.plainText}
                        annotations={anns()}
                      />
                    </View>
                  ) : null}
                  {para.segment && props.renderTranslation
                    ? (props.renderTranslation(para.segment) as any)
                    : null}
                </View>
              );
            })}
          </View>
        );

      case "list":
        return (
          <View
            testID={`md-block-${block.anchor}`}
            onLayout={recordLayout}
            style={{ gap: 6, paddingLeft: 6 }}
          >
            {block.items.map((item, idx) => {
              const bullet =
                item.checked !== undefined
                  ? item.checked
                    ? "☑"
                    : "☐"
                  : block.ordered
                    ? `${idx + 1}.`
                    : "•";
              const hideOrig = () =>
                Boolean(
                  item.segment && props.shouldHideOriginal?.(item.segment),
                );
              return (
                <View class="flex-row items-start" style={{ gap: 8 }}>
                  <Text
                    class="text-muted-foreground"
                    style={{
                      fontSize: baseSize,
                      lineHeight: baseLine,
                      width: 22,
                    }}
                  >
                    {bullet}
                  </Text>
                  <View class="flex-1" style={{ gap: 4 }}>
                    {!hideOrig() ? (
                      <View
                        selectable={true}
                        onSelectionChange={(e) =>
                          handleBlockSelection(block.anchor, item.plainText, e)
                        }
                      >
                        <RenderInlineRun
                          inlines={item.inlines}
                          fontSize={baseSize}
                          lineHeight={baseLine}
                          plainText={item.plainText}
                          annotations={anns()}
                        />
                      </View>
                    ) : null}
                    {item.segment && props.renderTranslation
                      ? (props.renderTranslation(item.segment) as any)
                      : null}
                  </View>
                </View>
              );
            })}
          </View>
        );

      case "table":
        return (
          <View
            testID={`md-block-${block.anchor}`}
            onLayout={recordLayout}
            class="w-full rounded-xl border border-border overflow-hidden bg-card"
          >
            <Scroll horizontal={true}>
              <View>
                <View class="flex-row bg-muted border-b border-border">
                  {block.headers.map((cell) => (
                    <View
                      class="px-3 py-2 border-r border-border"
                      style={{ minWidth: 120 }}
                    >
                      <RenderInlineRun
                        inlines={cell.inlines}
                        fontSize={Math.max(13, baseSize - 2)}
                        lineHeight={20}
                        fontWeight={600}
                        plainText={cell.plainText}
                      />
                      {cell.segment && props.renderTranslation
                        ? (props.renderTranslation(cell.segment) as any)
                        : null}
                    </View>
                  ))}
                </View>
                {block.rows.map((row) => (
                  <View class="flex-row border-b border-border">
                    {row.map((cell) => (
                      <View
                        class="px-3 py-2 border-r border-border"
                        style={{ minWidth: 120 }}
                      >
                        <RenderInlineRun
                          inlines={cell.inlines}
                          fontSize={Math.max(13, baseSize - 2)}
                          lineHeight={20}
                          plainText={cell.plainText}
                        />
                        {cell.segment && props.renderTranslation
                          ? (props.renderTranslation(cell.segment) as any)
                          : null}
                      </View>
                    ))}
                  </View>
                ))}
              </View>
            </Scroll>
          </View>
        );

      case "hr":
        return (
          <View
            testID={`md-block-${block.anchor}`}
            onLayout={recordLayout}
            class="w-full border-b border-border my-2"
          />
        );
    }
  };

  return (
    <Scroll
      ref={(node) => {
        scrollRef = node;
        maybeRestoreProgress();
      }}
      testID="md-reader-scroll"
      class="flex-1 bg-background"
      scrollEventThrottle={120}
      onLayout={(e) => {
        viewportHeight = Math.max(1, e.bounds.size.height);
        maybeRestoreProgress();
      }}
      onScroll={(e) => handleScroll(e.offset.y)}
      contentStyle={{
        paddingVertical: 24,
        paddingHorizontal: 20,
        alignItems: "center",
      }}
    >
      <View class="w-full" style={{ maxWidth: readingMaxWidth(), gap: 14 }}>
        {docParsedMd()?.frontmatter ? (
          <View
            testID="md-frontmatter"
            class="rounded-xl bg-card border border-border p-4"
            style={{ gap: 6 }}
          >
            {docParsedMd()!.frontmatter!.title ? (
              <Text
                class="text-foreground"
                style={{ fontSize: 22, fontWeight: 700 }}
              >
                {docParsedMd()!.frontmatter!.title}
              </Text>
            ) : null}
            {docParsedMd()!.frontmatter!.description ? (
              <Text class="text-muted-foreground" style={{ fontSize: 13 }}>
                {docParsedMd()!.frontmatter!.description}
              </Text>
            ) : null}
            <View class="flex-row items-center" style={{ gap: 8, flexWrap: "wrap" }}>
              {docParsedMd()!.frontmatter!.date ? (
                <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
                  {docParsedMd()!.frontmatter!.date}
                </Text>
              ) : null}
              {docParsedMd()!.frontmatter!.tags.map((tag) => (
                <View class="px-2 py-0.5 rounded-full bg-accent">
                  <Text
                    class="text-accent-foreground"
                    style={{ fontSize: 11 }}
                  >
                    {`#${tag}`}
                  </Text>
                </View>
              ))}
            </View>
          </View>
        ) : null}

        {docParsedMd()?.blocks.map((block) => renderBlock(block))}

        <View
          class="flex-row items-center justify-between pt-6 mt-4 border-t border-border"
          style={{ gap: 12 }}
        >
          {prevSiblingPath() ? (
            <Button
              testID="btn-prev-chapter"
              onPress={() => void openDocument(prevSiblingPath()!)}
              class="px-3.5 py-2 rounded-lg bg-card border border-border"
            >
              <Text class="text-foreground" style={{ fontSize: 13 }}>
                ← 上一章
              </Text>
            </Button>
          ) : (
            <View />
          )}
          {nextSiblingPath() ? (
            <Button
              testID="btn-next-chapter"
              onPress={() => void openDocument(nextSiblingPath()!)}
              class="px-3.5 py-2 rounded-lg bg-card border border-border"
            >
              <Text class="text-foreground" style={{ fontSize: 13 }}>
                下一章 →
              </Text>
            </Button>
          ) : (
            <View />
          )}
        </View>
      </View>
    </Scroll>
  );
}
