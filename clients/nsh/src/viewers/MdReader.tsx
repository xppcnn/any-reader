import {
  openUrl,
  Scroll,
  signal,
  Text,
  View,
  type Bounds,
  type ScrollRef,
} from "nsh";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  CodeBlock,
  CodeBlockActions,
  CodeBlockContent,
  CodeBlockCopyButton,
  CodeBlockHeader,
  CodeBlockTitle,
  Separator,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "shadcn-nsh";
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
  IconArrowLeft,
  IconArrowRight,
  IconSparkles,
} from "../ui/icons";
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
  renderTranslation?: (segment: AstTranslatableSegment) => unknown;
  shouldHideOriginal?: (segment: AstTranslatableSegment) => boolean;
  annotationsByAnchor?: () => Record<string, Annotation[]>;
  onSelection?: (sel: SelectionTrigger) => void;
  onAskImage?: (assetKey: string, dataUri: string | null) => void;
  onAskMermaid?: (source: string, hash: string) => void;
}

const HIGHLIGHT_BG: Record<AnnotationColor, string> = {
  yellow: "rgba(230, 184, 76, 0.34)",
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
          <Text style={p.bg ? { backgroundColor: p.bg } : undefined}>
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
                class="bg-muted text-foreground"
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
  return (
    <CodeBlock size="md">
      <CodeBlockHeader>
        <CodeBlockTitle>{props.language}</CodeBlockTitle>
        <CodeBlockActions>
          <CodeBlockCopyButton value={props.code} />
        </CodeBlockActions>
      </CodeBlockHeader>
      <CodeBlockContent language={props.language}>{props.code}</CodeBlockContent>
    </CodeBlock>
  );
}

function MermaidBlockView(props: {
  source: string;
  hash: string;
  onAskMermaid?: (source: string, hash: string) => void;
}) {
  const showSource = signal(false);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Mermaid 图表</CardTitle>
        <CardDescription>
          {`${props.source.split("\n")[0]?.trim() || "diagram"} · 共 ${props.source.split("\n").length} 行`}
        </CardDescription>
      </CardHeader>
      <CardContent style={{ gap: 10 }}>
        <View class="flex-row items-center" style={{ gap: 8 }}>
          <Button
            variant="outline"
            size="sm"
            onPress={() => showSource.update((v) => !v)}
          >
            {showSource() ? "收起源码" : "查看源码"}
          </Button>
          {props.onAskMermaid ? (
            <Button
              variant="secondary"
              size="sm"
              icon={IconSparkles}
              onPress={() => props.onAskMermaid?.(props.source, props.hash)}
            >
              问这张图
            </Button>
          ) : null}
        </View>
        {showSource() ? (
          <CodeBlock size="sm">
            <CodeBlockContent>{props.source}</CodeBlockContent>
          </CodeBlock>
        ) : null}
      </CardContent>
    </Card>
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
    const baseLine = Math.round(baseSize * 1.74);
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
          Boolean(block.segment && props.shouldHideOriginal?.(block.segment));
        return (
          <View
            testID={`md-block-${block.anchor}`}
            onLayout={recordLayout}
            style={{ marginTop: block.level <= 2 ? 16 : 10, gap: 6 }}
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
          Boolean(block.segment && props.shouldHideOriginal?.(block.segment));
        const inlineImages = block.inlines.filter(
          (n): n is Extract<InlineNode, { type: "image" }> =>
            n.type === "image",
        );
        const textInlines =
          inlineImages.length > 0
            ? block.inlines.filter((n) => n.type !== "image")
            : block.inlines;
        const hasVisibleText = textInlines.some(
          (n) => n.type !== "text" || n.text.trim().length > 0,
        );
        return (
          <View
            testID={`md-block-${block.anchor}`}
            onLayout={recordLayout}
            style={{ gap: 8 }}
          >
            {!hideOrig() && hasVisibleText ? (
              <View
                selectable={true}
                onSelectionChange={(e) =>
                  handleBlockSelection(block.anchor, block.plainText, e)
                }
              >
                <RenderInlineRun
                  inlines={textInlines}
                  fontSize={baseSize}
                  lineHeight={baseLine}
                  plainText={block.plainText}
                  annotations={anns()}
                />
              </View>
            ) : null}
            {inlineImages.map((img) => (
              <AuthImage
                src={img.src}
                alt={img.alt}
                href={img.href}
                docPath={currentDocPath() ?? undefined}
                onAskImage={props.onAskImage}
              />
            ))}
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
              href={block.href}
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
            class="flex-row rounded-lg bg-muted overflow-hidden"
          >
            <View class="bg-primary" style={{ width: 3 }} />
            <View class="flex-1 px-4 py-3" style={{ gap: 8 }}>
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

      case "table": {
        const colCount = Math.max(
          block.headers.length,
          ...block.rows.map((r) => r.length),
        );
        if (colCount === 0) return null;

        // Compute consistent per-column proportional weights from header + cell lengths
        const colWeights: number[] = [];
        for (let c = 0; c < colCount; c += 1) {
          const headerLen = block.headers[c]?.plainText.length ?? 4;
          let maxBodyLen = headerLen;
          for (const row of block.rows) {
            const len = row[c]?.plainText.length ?? 0;
            if (len > maxBodyLen) maxBodyLen = len;
          }
          // Dampen extreme ratios so narrow columns stay readable while wide columns get room
          const weight = Math.max(10, Math.min(48, Math.round(Math.sqrt(Math.max(1, maxBodyLen)) * 5)));
          colWeights.push(weight);
        }

        const wideTable = colCount >= 5;
        const colPx = colWeights.map((w) => Math.max(120, Math.min(280, w * 6)));
        const cellSizeStyle = (colIndex: number) =>
          wideTable
            ? { width: colPx[colIndex]!, flexShrink: 0, alignItems: "flex-start" as const }
            : { flex: colWeights[colIndex]!, flexBasis: 0, minWidth: 0, alignItems: "flex-start" as const };

        const tableEl = (
          <Table class="w-full">
            <TableHeader>
              <TableRow>
                {Array.from({ length: colCount }, (_, c) => {
                  const cell = block.headers[c];
                  return (
                    <TableHead
                      class={c < colCount - 1 ? "border-r border-border" : undefined}
                      style={{ ...cellSizeStyle(c), paddingVertical: 10, paddingHorizontal: 12 }}
                    >
                      {cell ? (
                        <View class="w-full" style={{ gap: 4 }}>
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
                      ) : null}
                    </TableHead>
                  );
                })}
              </TableRow>
            </TableHeader>
            <TableBody>
              {block.rows.map((row) => (
                <TableRow>
                  {Array.from({ length: colCount }, (_, c) => {
                    const cell = row[c];
                    return (
                      <TableCell
                        class={c < colCount - 1 ? "border-r border-border" : undefined}
                        style={{ ...cellSizeStyle(c), paddingVertical: 10, paddingHorizontal: 12 }}
                      >
                        {cell ? (
                          <View class="w-full" style={{ gap: 4 }}>
                            <RenderInlineRun
                              inlines={cell.inlines}
                              fontSize={Math.max(13, baseSize - 2)}
                              lineHeight={21}
                              plainText={cell.plainText}
                            />
                            {cell.segment && props.renderTranslation
                              ? (props.renderTranslation(cell.segment) as any)
                              : null}
                          </View>
                        ) : null}
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        );

        return (
          <View
            testID={`md-block-${block.anchor}`}
            onLayout={recordLayout}
            class="w-full"
          >
            {wideTable ? (
              <Scroll horizontal={true}>{tableEl}</Scroll>
            ) : (
              tableEl
            )}
          </View>
        );
      }

      case "hr":
        return (
          <View
            testID={`md-block-${block.anchor}`}
            onLayout={recordLayout}
            style={{ paddingVertical: 8 }}
          >
            <Separator />
          </View>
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
        paddingVertical: 28,
        paddingHorizontal: 24,
        alignItems: "center",
      }}
    >
      <View class="w-full" style={{ maxWidth: readingMaxWidth(), gap: 14 }}>
        {docParsedMd()?.frontmatter ? (
          <Card testID="md-frontmatter">
            <CardHeader>
              {docParsedMd()!.frontmatter!.title ? (
                <CardTitle style={{ fontSize: 22 }}>
                  {docParsedMd()!.frontmatter!.title}
                </CardTitle>
              ) : null}
              {docParsedMd()!.frontmatter!.description ? (
                <CardDescription>
                  {docParsedMd()!.frontmatter!.description}
                </CardDescription>
              ) : null}
            </CardHeader>
            {docParsedMd()!.frontmatter!.date ||
            docParsedMd()!.frontmatter!.tags.length > 0 ? (
              <CardContent>
                <View
                  class="flex-row items-center"
                  style={{ gap: 6, flexWrap: "wrap" }}
                >
                  {docParsedMd()!.frontmatter!.date ? (
                    <Badge size="sm" tone="neutral" variant="outline">
                      {docParsedMd()!.frontmatter!.date!}
                    </Badge>
                  ) : null}
                  {docParsedMd()!.frontmatter!.tags.map((tag) => (
                    <Badge size="sm" tone="info">
                      {`#${tag}`}
                    </Badge>
                  ))}
                </View>
              </CardContent>
            ) : null}
          </Card>
        ) : null}

        {docParsedMd()?.blocks.map((block) => renderBlock(block))}

        <View style={{ paddingTop: 20, gap: 14 }}>
          <Separator />
          <View
            class="flex-row items-center justify-between"
            style={{ gap: 12 }}
          >
            {prevSiblingPath() ? (
              <Button
                testID="btn-prev-chapter"
                variant="outline"
                size="sm"
                icon={IconArrowLeft}
                onPress={() => void openDocument(prevSiblingPath()!)}
              >
                上一章
              </Button>
            ) : (
              <View />
            )}
            {nextSiblingPath() ? (
              <Button
                testID="btn-next-chapter"
                variant="outline"
                size="sm"
                icon={IconArrowRight}
                onPress={() => void openDocument(nextSiblingPath()!)}
              >
                下一章
              </Button>
            ) : (
              <View />
            )}
          </View>
        </View>
      </View>
    </Scroll>
  );
}
