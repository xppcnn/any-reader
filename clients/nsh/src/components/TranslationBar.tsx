import { Text, View } from "nsh";
import {
  Badge,
  Button,
  Icon,
  IconButton,
  SegmentedControl,
  SegmentedControlItem,
  Spinner,
} from "shadcn-nsh";
import { colors } from "shadcn-nsh/theme";
import {
  isActiveTranslationJobStatus,
  type TranslationMode,
} from "../../../../src/shared/translation";
import type { AstTranslatableSegment } from "../markdown/parser";
import { authSession } from "../stores/authStore";
import { translationBarOpen } from "../stores/navStore";
import { readingFontSize } from "../stores/prefsStore";
import { currentDocPath, docParsedMd } from "../stores/readerStore";
import {
  activeTranslationJob,
  cancelActiveJob,
  restoreTranslationPlaceholders,
  retranslateDoc,
  segmentStatusByHash,
  setTranslationMode,
  startBackgroundTranslation,
  translationBusy,
  translationError,
  translationMode,
  translationsByHash,
} from "../stores/translationStore";
import { IconLanguages, IconRefreshCw, IconX } from "../ui/icons";

export function TranslationBar() {
  const segments = () => docParsedMd()?.segments ?? [];
  const translatedCount = () => {
    const map = translationsByHash();
    const seen = new Set<string>();
    let count = 0;
    for (const seg of segments()) {
      if (seen.has(seg.hash)) continue;
      seen.add(seg.hash);
      if (map[seg.hash]) count += 1;
    }
    return count;
  };
  const uniqueTotal = () => {
    const seen = new Set<string>();
    for (const seg of segments()) seen.add(seg.hash);
    return seen.size;
  };
  const canWriteAi = () =>
    Boolean(authSession()?.features.ai && !authSession()?.readOnly);

  return (
    <View>
      {uniqueTotal() > 0 ? (
        <View
          testID="translation-bar"
          class="flex-row items-center justify-between bg-muted border-b border-border px-3 py-2"
          style={{ gap: 8, flexWrap: "wrap" }}
        >
          <View class="flex-row items-center" style={{ gap: 8, flexWrap: "wrap" }}>
            <Icon icon={IconLanguages} size={15} tint={colors.primary} />
            <SegmentedControl
              size="sm"
              value={translationMode()}
              onValueChange={(next) => {
                if (
                  next === "original" ||
                  next === "bilingual" ||
                  next === "translated"
                ) {
                  setTranslationMode(
                    next as TranslationMode,
                    currentDocPath(),
                    segments(),
                  );
                }
              }}
            >
              <SegmentedControlItem testID="tr-mode-original" value="original">
                原文
              </SegmentedControlItem>
              <SegmentedControlItem
                testID="tr-mode-bilingual"
                value="bilingual"
              >
                双语
              </SegmentedControlItem>
              <SegmentedControlItem
                testID="tr-mode-translated"
                value="translated"
              >
                仅译文
              </SegmentedControlItem>
            </SegmentedControl>

            <Badge
              size="sm"
              tone={
                activeTranslationJob() &&
                isActiveTranslationJobStatus(activeTranslationJob()!.status)
                  ? "info"
                  : "neutral"
              }
            >
              {activeTranslationJob() &&
              isActiveTranslationJobStatus(activeTranslationJob()!.status)
                ? `后台翻译 ${activeTranslationJob()!.doneCount}/${activeTranslationJob()!.totalCount}`
                : `已译 ${translatedCount()} / ${uniqueTotal()} 段`}
            </Badge>
          </View>

          {canWriteAi() ? (
            <View class="flex-row items-center" style={{ gap: 6 }}>
              {activeTranslationJob() &&
              isActiveTranslationJobStatus(activeTranslationJob()!.status) ? (
                <Button
                  testID="btn-tr-cancel-job"
                  variant="destructive"
                  size="sm"
                  icon={IconX}
                  onPress={() => void cancelActiveJob()}
                >
                  取消任务
                </Button>
              ) : translatedCount() < uniqueTotal() ? (
                <Button
                  testID="btn-tr-bg-job"
                  variant="outline"
                  size="sm"
                  pending={translationBusy()}
                  onPress={() => {
                    const p = currentDocPath();
                    if (p) void startBackgroundTranslation(p, segments());
                  }}
                >
                  后台全篇翻译
                </Button>
              ) : null}

              {translatedCount() > 0 ? (
                <Button
                  testID="btn-tr-reset"
                  variant="ghost"
                  size="sm"
                  icon={IconRefreshCw}
                  onPress={() => {
                    const p = currentDocPath();
                    if (p) void retranslateDoc(p, segments());
                  }}
                >
                  重译
                </Button>
              ) : null}

              <IconButton
                testID="btn-close-tr-bar"
                accessibilityLabel="收起翻译条"
                variant="ghost"
                size="sm"
                icon={IconX}
                onPress={() => translationBarOpen.set(false)}
              />
            </View>
          ) : (
            <IconButton
              testID="btn-close-tr-bar"
              accessibilityLabel="收起翻译条"
              variant="ghost"
              size="sm"
              icon={IconX}
              onPress={() => translationBarOpen.set(false)}
            />
          )}

          {translationError() ? (
            <Text class="text-destructive" style={{ fontSize: 11 }}>
              {translationError()}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

export function TranslationSegmentView(props: {
  segment: AstTranslatableSegment;
}) {
  const mode = () => translationMode();
  const translated = () => translationsByHash()[props.segment.hash];
  const status = () => segmentStatusByHash()[props.segment.hash] ?? "idle";

  const isTranslatedOnly = () => mode() === "translated";
  const showSideRule = () =>
    mode() === "bilingual" &&
    !props.segment.isHeading &&
    props.segment.kind !== "table";

  return (
    <View>
      {mode() === "original" ? null : translated() ? (
        <View
          testID={`tr-seg-${props.segment.hash}`}
          class="flex-row items-stretch"
          style={{ gap: showSideRule() ? 10 : 0 }}
        >
          {showSideRule() ? (
            <View
              class="bg-border"
              style={{ width: 2, borderRadius: 1, marginVertical: 3 }}
            />
          ) : null}
          <Text
            class={
              isTranslatedOnly()
                ? "text-foreground flex-1"
                : "text-muted-foreground flex-1"
            }
            style={{
              fontSize: isTranslatedOnly()
                ? readingFontSize()
                : Math.max(14, Math.round(readingFontSize() * 0.94)),
              lineHeight: Math.round(readingFontSize() * 1.76),
              fontWeight: props.segment.isHeading ? 600 : 400,
            }}
          >
            {restoreTranslationPlaceholders(
              translated()!,
              props.segment.codeTexts,
              props.segment.mathTexts,
            ).map((piece) => {
              if (piece.kind === "code") {
                return (
                  <Text
                    class="bg-muted text-foreground"
                    style={{ fontFamily: "monospace", fontSize: 13 }}
                  >
                    {` ${piece.text} `}
                  </Text>
                );
              }
              if (piece.kind === "math") {
                return (
                  <Text
                    class="text-primary"
                    style={{ fontFamily: "monospace", fontSize: 13 }}
                  >
                    {`$${piece.text}$`}
                  </Text>
                );
              }
              return <Text>{piece.text}</Text>;
            })}
          </Text>
        </View>
      ) : status() === "loading" ? (
        <View class="flex-row items-center" style={{ gap: 6 }}>
          <Spinner diameter={12} tint={colors.primary} />
          <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
            正在翻译该段…
          </Text>
        </View>
      ) : status() === "error" ? (
        <Text class="text-destructive" style={{ fontSize: 12 }}>
          该段翻译失败
        </Text>
      ) : null}
    </View>
  );
}
