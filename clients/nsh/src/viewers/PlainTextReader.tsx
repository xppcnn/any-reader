import { effect, Scroll, Text, View, type ScrollRef, type ViewRef } from "nsh";
import { Button, Separator } from "shadcn-nsh";
import { readingFontSize, readingMaxWidth } from "../stores/prefsStore";
import {
  currentDocPath,
  docJumpTarget,
  docRawText,
  docSavedProgress,
  nextSiblingPath,
  openDocument,
  prevSiblingPath,
  reportReadingProgress,
} from "../stores/readerStore";
import { IconArrowLeft, IconArrowRight } from "../ui/icons";
import type { SelectionTrigger } from "./MdReader";

export interface PlainTextReaderProps {
  onTextSelected?: (payload: SelectionTrigger | null) => void;
  onSelectionCleared?: () => void;
}

export function PlainTextReader(props: PlainTextReaderProps) {
  let scrollRef: ScrollRef | null = null;
  let selectableRef: ViewRef | null = null;
  let contentHeight = 1;
  let viewportHeight = 600;
  let restoredDocPath: string | null = null;
  let lastHandledJumpSeq = 0;

  const maybeApplyJump = (): boolean => {
    const jump = docJumpTarget();
    const raw = docRawText();
    if (!jump || jump.seq === lastHandledJumpSeq || !scrollRef || !raw) {
      return false;
    }
    const maxScroll = Math.max(0, contentHeight - viewportHeight);
    if (maxScroll <= 0) return false;

    let offset = -1;
    if (jump.quote) {
      offset = raw.indexOf(jump.quote);
    }
    if (offset < 0 && typeof jump.startOffset === "number" && jump.startOffset >= 0) {
      offset = Math.min(raw.length, jump.startOffset);
    }
    if (offset < 0) return false;

    lastHandledJumpSeq = jump.seq;
    restoredDocPath = currentDocPath();
    const ratio = Math.min(1, Math.max(0, offset / Math.max(1, raw.length)));
    scrollRef.scrollTo({ y: Math.max(0, ratio * maxScroll - 24), animated: false });
    return true;
  };

  const maybeRestore = () => {
    if (maybeApplyJump()) return;
    const path = currentDocPath();
    if (!path || restoredDocPath === path || !scrollRef) return;
    const saved = docSavedProgress();
    const maxScroll = Math.max(0, contentHeight - viewportHeight);
    if (
      saved &&
      saved.path === path &&
      saved.kind === "text" &&
      saved.fraction > 0 &&
      maxScroll > 0
    ) {
      restoredDocPath = path;
      scrollRef.scrollTo({ y: saved.fraction * maxScroll, animated: false });
    }
  };

  effect(() => {
    void currentDocPath();
    void docRawText();
    void docJumpTarget();
    void docSavedProgress();
    maybeRestore();
  });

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
        <View
          ref={(node) => {
            selectableRef = node;
          }}
          selectable={true}
          contextMenu={[]}
          onSelectionChange={(e) => {
            if (e.dragging) {
              props.onTextSelected?.(null);
              return;
            }
            if (!e.text.trim()) {
              props.onSelectionCleared?.();
              return;
            }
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
                pageBounds: e.pageBounds,
                clearSelection: () => selectableRef?.clearSelection(),
              });
            }
          }}
        >
          <Text
            testID="plaintext-body"
            class="text-foreground"
            style={{
              fontSize: Math.max(13, readingFontSize() - 1),
              lineHeight: Math.round(readingFontSize() * 1.72),
              fontFamily: "monospace",
            }}
          >
            {docRawText()}
          </Text>
        </View>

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
