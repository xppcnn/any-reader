import { signal, Text, View } from "nsh";
import {
  Alert,
  AlertDescription,
  Button,
  Card,
  CardContent,
  Input,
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
  IconBookmark,
  IconSend,
  IconSparkles,
  IconTrash,
  IconX,
} from "../ui/icons";

const QUICK_PROMPTS = [
  "总结这部分的核心要点",
  "用通俗的例子解释这个概念",
  "有哪些容易忽略的前提或边界条件？",
];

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

  const handleSend = () => {
    const q = draft().trim();
    if (!q || askStreaming()) return;
    draft.set("");
    void sendAskQuestion(q);
  };

  return (
    <Sheet open={askOpen()} onOpenChange={(open) => askOpen.set(open)}>
      <SheetContent
        side={isDesktop() ? "right" : "bottom"}
        accessibilityLabel="AI 伴读助手"
        style={isDesktop() ? { width: 440, maxWidth: "94%" } : { maxHeight: "84%" }}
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
          {askTurns().length === 0 && !askStreaming() ? (
            <View style={{ gap: 8 }}>
              <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
                快捷提问：
              </Text>
              {QUICK_PROMPTS.map((prompt) => (
                <Button
                  variant="outline"
                  icon={IconSparkles}
                  onPress={() => void sendAskQuestion(prompt)}
                  style={{ width: "100%", justifyContent: "flex-start" }}
                >
                  {prompt}
                </Button>
              ))}
            </View>
          ) : null}

          {askTurns().map((turn, idx) => (
            <View style={{ gap: 8 }}>
              <View class="rounded-xl bg-accent px-3.5 py-2.5">
                <Text
                  class="text-primary"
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
                  class="text-primary"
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
          <View class="w-full flex-row items-center" style={{ gap: 8 }}>
            <Input
              testID="ask-input"
              value={draft()}
              placeholder="输入你的问题…"
              onValueChange={(v) => draft.set(v)}
              onSubmit={handleSend}
              style={{ flex: 1 }}
            />
            {askStreaming() ? (
              <Button
                testID="btn-ask-stop"
                variant="destructive"
                size="sm"
                icon={IconX}
                onPress={() => stopAskStream()}
              >
                停止
              </Button>
            ) : (
              <Button
                testID="btn-ask-send"
                size="sm"
                icon={IconSend}
                onPress={handleSend}
              >
                发送
              </Button>
            )}
          </View>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
