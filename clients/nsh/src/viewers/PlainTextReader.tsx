import { Scroll, Text, View, type ScrollRef } from "nsh";
import { Button } from "nsh/base";
import {
  docRawText,
  docSavedProgress,
  nextSiblingPath,
  openDocument,
  prevSiblingPath,
  reportReadingProgress,
} from "../stores/readerStore";
import { readingFontSize, readingMaxWidth } from "../stores/prefsStore";

export interface PlainTextReaderProps {
  onTextSelected?: (payload: {
    blockAnchor: string;
    text: string;
    startOffset: number;
    endOffset: number;
    fullText: string;
  }) => void;
}

export function PlainTextReader(props: PlainTextReaderProps) {
  let scrollRef: ScrollRef | null = null;
  let contentHeight = 1;
  let viewportHeight = 600;
  let restored = false;

  const maybeRestore = () => {
    if (restored || !scrollRef) return;
    const saved = docSavedProgress();
    const maxScroll = Math.max(0, contentHeight - viewportHeight);
    if (saved && saved.kind === "text" && saved.fraction > 0 && maxScroll > 0) {
      restored = true;
      scrollRef.scrollTo({ y: saved.fraction * maxScroll, animated: false });
    }
  };

  return (
    <Scroll
      ref={(node) => {
        scrollRef = node;
        maybeRestore();
      }}
      class="flex-1 bg-background"
      scrollEventThrottle={120}
      onLayout={(e) => {
        viewportHeight = Math.max(1, e.bounds.size.height);
        maybeRestore();
      }}
      onScroll={(e) => {
        const maxScroll = Math.max(1, contentHeight - viewportHeight);
        const fraction = Math.min(
          1,
          Math.max(0, Math.round((e.offset.y / maxScroll) * 100) / 100),
        );
        reportReadingProgress({
          kind: "text",
          anchor: "text",
          index: 0,
          fraction,
          total: 1,
        });
      }}
      contentStyle={{
        paddingVertical: 24,
        paddingHorizontal: 20,
        alignItems: "center",
      }}
    >
      <View
        class="w-full"
        style={{ maxWidth: readingMaxWidth(), gap: 20 }}
        onLayout={(e) => {
          contentHeight = Math.max(1, e.bounds.size.height);
          maybeRestore();
        }}
      >
        <View
          selectable={true}
          onSelectionChange={(e) => {
            if (e.dragging || !e.text.trim()) return;
            const full = docRawText();
            const start =
              typeof e.start === "number" ? e.start : full.indexOf(e.text);
            if (start >= 0) {
              props.onTextSelected?.({
                blockAnchor: "text",
                text: e.text,
                startOffset: start,
                endOffset: start + e.text.length,
                fullText: full,
              });
            }
          }}
          class="bg-card border border-border rounded-xl p-5"
        >
          <Text
            testID="plaintext-body"
            class="text-foreground"
            style={{
              fontSize: Math.max(13, readingFontSize() - 1),
              lineHeight: Math.round(readingFontSize() * 1.65),
              fontFamily: "monospace",
            }}
          >
            {docRawText()}
          </Text>
        </View>

        <View
          class="flex-row items-center justify-between pt-2"
          style={{ gap: 12 }}
        >
          {prevSiblingPath() ? (
            <Button
              testID="btn-prev-chapter"
              onPress={() => void openDocument(prevSiblingPath()!)}
              class="px-3.5 py-2 rounded-lg bg-card border border-border"
            >
              <Text class="text-foreground" style={{ fontSize: 13 }}>
                ← 上一篇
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
                下一篇 →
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
