import { Scroll, Text, View, type ScrollRef } from "nsh";
import { Button, Card, CardContent, Separator } from "shadcn-nsh";
import { readingFontSize, readingMaxWidth } from "../stores/prefsStore";
import {
  docRawText,
  docSavedProgress,
  nextSiblingPath,
  openDocument,
  prevSiblingPath,
  reportReadingProgress,
} from "../stores/readerStore";
import { IconArrowLeft, IconArrowRight } from "../ui/icons";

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
        paddingVertical: 28,
        paddingHorizontal: 24,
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
        <Card>
          <CardContent style={{ paddingVertical: 18 }}>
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
            >
              <Text
                testID="plaintext-body"
                class="text-foreground"
                style={{
                  fontSize: Math.max(13, readingFontSize() - 1),
                  lineHeight: Math.round(readingFontSize() * 1.68),
                  fontFamily: "monospace",
                }}
              >
                {docRawText()}
              </Text>
            </View>
          </CardContent>
        </Card>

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
              上一篇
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
              下一篇
            </Button>
          ) : (
            <View />
          )}
        </View>
      </View>
    </Scroll>
  );
}
