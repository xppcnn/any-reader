import { Scroll, signal, Text, View } from "nsh";
import {
  Alert,
  AlertDescription,
  Button,
  Card,
  CardContent,
  Icon,
  InputGroup,
  InputGroupAddon,
  InputGroupTextarea,
  Pressable,
  Separator,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  Spinner,
  TextView,
} from "shadcn-nsh";
import { colors } from "shadcn-nsh/theme";
import {
  askContext,
  askError,
  askStreaming,
  askStreamingAnswer,
  askStreamingQuestion,
  askTurns,
  qaHistory,
  removeQaHistoryItem,
  saveTurnToQaHistory,
  sendAskQuestion,
  stopAskStream,
} from "../stores/askStore";
import { authSession } from "../stores/authStore";
import { askOpen, isDesktop } from "../stores/navStore";
import {
  IconAlertCircle,
  IconArrowUp,
  IconBookmark,
  IconSparkles,
  IconSquare,
  IconTrash,
} from "../ui/icons";

const TEXT_PROMPTS = ["解释这段", "举个例子", "翻译", "提炼要点"];
const IMAGE_PROMPTS = ["讲讲这张图", "按步骤拆解", "结合上下文解释", "提取图中文字"];
const FULL_SUMMARY_LABEL = "总结全文";
const FULL_SUMMARY_QUESTION = "请总结这篇文档的核心内容、关键观点与实用要点。";

function contextSummary(): string {
  const ctx = askContext();
  if (ctx.targetType === "text" && ctx.quote) {
    const trimmed = ctx.quote.slice(0, 80);
    return `引用原文：「${trimmed}${ctx.quote.length > 80 ? "…" : ""}」`;
  }
  if (ctx.targetType === "image") return `针对图片：${ctx.assetKey || "当前图片"}`;
  if (ctx.targetType === "mermaid") return "针对 Mermaid 图表";
  if (ctx.targetType === "pdf_page") return `针对 PDF 页面：${ctx.blockAnchor || ""}`;
  return "针对当前文档全文提问";
}

export function AskSheet() {
  const draft = signal("");
  const savedIdx = signal<number | null>(null);
  const composerHeight = signal<number>(36);

  const isDocOrFree = () => {
    const t = askContext().targetType;
    return t === "document" || t === "free";
  };

  const quickPrompts = () => {
    const t = askContext().targetType;
    if (t === "document" || t === "free") return [];
    return t === "text" ? TEXT_PROMPTS : IMAGE_PROMPTS;
  };

  const handleSend = () => {
    const q = draft().trim();
    if (!q || askStreaming()) return;
    draft.set("");
    composerHeight.set(36);
    void sendAskQuestion(q);
  };

  return (
    <Sheet open={askOpen()} onOpenChange={(open) => askOpen.set(open)}>
      <SheetContent
        side={isDesktop() ? "right" : "bottom"}
        accessibilityLabel="AI 伴读助手"
        style={isDesktop() ? { width: 420, maxWidth: "94%" } : { maxHeight: "86%" }}
      >
        <SheetHeader
          action={
            <Button
              variant="outline"
              size="sm"
              onPress={() => {
                askContext.set({ targetType: "document" });
                askTurns.set([]);
              }}
            >
              新对话
            </Button>
          }
        >
          <SheetTitle>AI 伴读</SheetTitle>
          <SheetDescription>{contextSummary()}</SheetDescription>
        </SheetHeader>

        <View testID="ask-sheet" style={{ gap: 12 }}>
          {askTurns().map((turn, idx) => (
            <View style={{ gap: 8 }}>
              <View class="rounded-xl bg-accent px-3.5 py-2.5">
                <Text
                  class="text-foreground"
                  style={{ fontSize: 13, fontWeight: 600 }}
                >
                  {turn.question}
                </Text>
              </View>
              <Card testID={`ask-answer-${idx}`}>
                <CardContent style={{ gap: 10, paddingVertical: 12 }}>
                  <TextView markdown={turn.answer} selectable={true} />
                  {!authSession()?.readOnly ? (
                    <View class="flex-row justify-end">
                      <Button
                        testID={`btn-save-qa-${idx}`}
                        variant="outline"
                        size="sm"
                        icon={IconBookmark}
                        onPress={() => {
                          void saveTurnToQaHistory(turn).then(() => {
                            savedIdx.set(idx);
                            setTimeout(() => savedIdx.set(null), 1500);
                          });
                        }}
                      >
                        {savedIdx() === idx ? "已存入问答历史" : "保存到问答历史"}
                      </Button>
                    </View>
                  ) : null}
                </CardContent>
              </Card>
            </View>
          ))}

          {askStreaming() ? (
            <View style={{ gap: 8 }}>
              <View class="rounded-xl bg-accent px-3.5 py-2.5">
                <Text
                  class="text-foreground"
                  style={{ fontSize: 13, fontWeight: 600 }}
                >
                  {askStreamingQuestion()}
                </Text>
              </View>
              <Card testID="ask-streaming-box">
                <CardContent style={{ paddingVertical: 12 }}>
                  {askStreamingAnswer() ? (
                    <TextView
                      markdown={askStreamingAnswer()}
                      options={{ streaming: true }}
                      streamingCaret={true}
                    />
                  ) : (
                    <View class="flex-row items-center" style={{ gap: 8 }}>
                      <Spinner diameter={14} tint={colors.primary} />
                      <Text
                        class="text-muted-foreground"
                        style={{ fontSize: 12 }}
                      >
                        正在思考…
                      </Text>
                    </View>
                  )}
                </CardContent>
              </Card>
            </View>
          ) : null}

          {askError() ? (
            <Alert
              testID="ask-error"
              variant="destructive"
              icon={IconAlertCircle}
            >
              <AlertDescription>{askError()}</AlertDescription>
            </Alert>
          ) : null}

          {qaHistory().length > 0 ? (
            <View style={{ gap: 10, paddingTop: 8 }}>
              <Separator />
              <Text
                class="text-muted-foreground"
                style={{ fontSize: 11, fontWeight: 600 }}
              >
                {`已保存的本文问答（${qaHistory().length}）`}
              </Text>
              {qaHistory().map((entry) => (
                <Card>
                  <CardContent style={{ gap: 6, paddingVertical: 12 }}>
                    <View
                      class="flex-row items-center justify-between"
                      style={{ gap: 6 }}
                    >
                      <Text
                        class="text-foreground flex-1"
                        style={{ fontSize: 12, fontWeight: 600 }}
                      >
                        {`问：${entry.question}`}
                      </Text>
                      {!authSession()?.readOnly ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          icon={IconTrash}
                          onPress={() => void removeQaHistoryItem(entry.id)}
                        >
                          删除
                        </Button>
                      ) : null}
                    </View>
                    <Text
                      class="text-muted-foreground"
                      style={{ fontSize: 12, lineHeight: 18 }}
                    >
                      {entry.answer}
                    </Text>
                  </CardContent>
                </Card>
              ))}
            </View>
          ) : null}
        </View>

        <SheetFooter>
          <InputGroup
            class="w-full bg-background"
            style={{
              borderRadius: 20,
              paddingTop: 8,
              paddingBottom: 6,
              paddingHorizontal: 10,
            }}
          >
            <InputGroupTextarea
              testID="ask-input"
              value={draft()}
              placeholder={isDocOrFree() ? "问点什么…" : "继续追问…"}
              submitBehavior={isDesktop() ? "submit" : "newline"}
              returnKeyType="send"
              onValueChange={(v) => draft.set(v)}
              onSubmit={handleSend}
              onContentSizeChange={(e) => {
                const next = Math.min(
                  120,
                  Math.max(36, Math.round(e.size.height) + 6),
                );
                composerHeight.set(next);
              }}
              style={{
                minHeight: 36,
                height: composerHeight(),
                maxHeight: 120,
                paddingHorizontal: 4,
                paddingVertical: 4,
                fontSize: 14,
              }}
            />

            <InputGroupAddon
              align="block-end"
              class="w-full flex-row items-center justify-between"
              style={{
                gap: 8,
                paddingTop: 6,
                paddingBottom: 2,
                paddingHorizontal: 2,
              }}
            >
              <Scroll
                horizontal={true}
                class="flex-1"
                contentStyle={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                }}
              >
                {isDocOrFree() ? (
                  <Pressable
                    disabled={askStreaming()}
                    onPress={() => void sendAskQuestion(FULL_SUMMARY_QUESTION)}
                    class="flex-row items-center bg-accent rounded-full px-3 hover:border-primary/40 border border-transparent"
                    style={{ height: 30, gap: 5 }}
                  >
                    <Icon icon={IconSparkles} size={13} tint={colors.primary} />
                    <Text
                      class="text-primary"
                      style={{ fontSize: 12, fontWeight: 500 }}
                    >
                      {FULL_SUMMARY_LABEL}
                    </Text>
                  </Pressable>
                ) : (
                  quickPrompts().map((prompt) => (
                    <Pressable
                      disabled={askStreaming()}
                      onPress={() => void sendAskQuestion(prompt)}
                      class="flex-row items-center bg-card border border-border rounded-full px-3 hover:bg-accent"
                      style={{ height: 30 }}
                    >
                      <Text
                        class="text-muted-foreground"
                        style={{ fontSize: 12, fontWeight: 500 }}
                      >
                        {prompt}
                      </Text>
                    </Pressable>
                  ))
                )}
              </Scroll>

              {askStreaming() ? (
                <Pressable
                  testID="btn-ask-stop"
                  accessibilityLabel="停止生成"
                  onPress={() => stopAskStream()}
                  class="items-center justify-center rounded-full bg-destructive"
                  style={{ width: 34, height: 34 }}
                >
                  <Icon icon={IconSquare} size={12} tint="#ffffff" fill={true} />
                </Pressable>
              ) : (
                <Pressable
                  testID="btn-ask-send"
                  accessibilityLabel="发送"
                  disabled={!draft().trim()}
                  onPress={handleSend}
                  class={
                    draft().trim()
                      ? "items-center justify-center rounded-full bg-primary"
                      : "items-center justify-center rounded-full bg-muted"
                  }
                  style={{ width: 34, height: 34 }}
                >
                  <Icon
                    icon={IconArrowUp}
                    size={17}
                    tint={
                      draft().trim()
                        ? colors.primaryForeground
                        : colors.mutedForeground
                    }
                  />
                </Pressable>
              )}
            </InputGroupAddon>
          </InputGroup>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
