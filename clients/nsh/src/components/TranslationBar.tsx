import { Text, View } from "nsh";
import { Button } from "nsh/base";
import {
  isActiveTranslationJobStatus,
  type TranslationMode,
} from "../../../../src/shared/translation";
import type { AstTranslatableSegment } from "../markdown/parser";
import { authSession } from "../stores/authStore";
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

const MODES: readonly { value: TranslationMode; label: string; testID: string }[] = [
  { value: "original", label: "原文", testID: "tr-mode-original" },
  { value: "bilingual", label: "双语", testID: "tr-mode-bilingual" },
  { value: "translated", label: "译文", testID: "tr-mode-translated" },
];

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
          <View class="flex-row items-center" style={{ gap: 6 }}>
            <View
              class="flex-row rounded-lg bg-secondary border border-border p-0.5"
              style={{ gap: 2 }}
            >
              {MODES.map((m) => (
                <Button
                  testID={m.testID}
                  selected={translationMode() === m.value}
                  onPress={() =>
                    setTranslationMode(m.value, currentDocPath(), segments())
                  }
                  class={
                    translationMode() === m.value
                      ? "px-2.5 py-1 rounded-md bg-card border border-border"
                      : "px-2.5 py-1 rounded-md"
                  }
                >
                  <Text
                    class={
                      translationMode() === m.value
                        ? "text-foreground"
                        : "text-muted-foreground"
                    }
                    style={{
                      fontSize: 12,
                      fontWeight: translationMode() === m.value ? 600 : 400,
                    }}
                  >
                    {m.label}
                  </Text>
                </Button>
              ))}
            </View>

            <Text class="text-muted-foreground" style={{ fontSize: 11 }}>
              {activeTranslationJob() &&
              isActiveTranslationJobStatus(activeTranslationJob()!.status)
                ? `后台翻译中 ${activeTranslationJob()!.doneCount}/${activeTranslationJob()!.totalCount}`
                : `已译 ${translatedCount()} / ${uniqueTotal()} 段`}
            </Text>
          </View>

          {canWriteAi() ? (
            <View class="flex-row items-center" style={{ gap: 6 }}>
              {activeTranslationJob() &&
              isActiveTranslationJobStatus(activeTranslationJob()!.status) ? (
                <Button
                  testID="btn-tr-cancel-job"
                  onPress={() => void cancelActiveJob()}
                  class="px-2.5 py-1 rounded-md bg-danger-soft border border-danger-border"
                >
                  <Text class="text-destructive" style={{ fontSize: 11 }}>
                    取消任务
                  </Text>
                </Button>
              ) : translatedCount() < uniqueTotal() ? (
                <Button
                  testID="btn-tr-bg-job"
                  disabled={translationBusy()}
                  onPress={() => {
                    const p = currentDocPath();
                    if (p) void startBackgroundTranslation(p, segments());
                  }}
                  class="px-2.5 py-1 rounded-md bg-card border border-border"
                >
                  <Text class="text-foreground" style={{ fontSize: 11 }}>
                    {translationBusy() ? "翻译中…" : "后台全篇翻译"}
                  </Text>
                </Button>
              ) : null}

              {translatedCount() > 0 ? (
                <Button
                  testID="btn-tr-reset"
                  onPress={() => {
                    const p = currentDocPath();
                    if (p) void retranslateDoc(p, segments());
                  }}
                  class="px-2.5 py-1 rounded-md bg-card border border-border"
                >
                  <Text class="text-muted-foreground" style={{ fontSize: 11 }}>
                    重译
                  </Text>
                </Button>
              ) : null}
            </View>
          ) : null}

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

  return (
    <View>
      {mode() === "original" ? null : translated() ? (
        <View
          testID={`tr-seg-${props.segment.hash}`}
          class="rounded-lg bg-accent px-3 py-2 border-l-2 border-primary"
        >
          <Text
            class="text-foreground"
            style={{
              fontSize: Math.max(14, readingFontSize() - 1),
              lineHeight: Math.round(readingFontSize() * 1.68),
              fontWeight: props.segment.isHeading ? 700 : 400,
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
                    class="bg-code-bg text-foreground"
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
        <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
          正在翻译该段…
        </Text>
      ) : status() === "error" ? (
        <Text class="text-destructive" style={{ fontSize: 12 }}>
          该段翻译失败
        </Text>
      ) : null}
    </View>
  );
}
