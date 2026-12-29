import { Scroll, signal, Text, View } from "nsh";
import { Button, Input, Sheet, TextView } from "nsh/base";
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

const QUICK_PROMPTS = [
  "总结这部分的核心要点",
  "用通俗的例子解释这个概念",
  "有哪些容易忽略的前提或边界条件？",
];

function contextSummary(): string {
  const ctx = askContext();
  if (ctx.targetType === "text" && ctx.quote) {
    const trimmed = ctx.quote.slice(0, 90);
    return `引用原文：「${trimmed}${ctx.quote.length > 90 ? "…" : ""}」`;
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
    <Sheet
      open={askOpen()}
      side={isDesktop() ? "right" : "bottom"}
      accessibilityLabel="AI 伴读助手"
      onOpenChange={(e) => askOpen.set(e.open)}
      backdropStyle={{ backgroundColor: "rgba(0,0,0,0.36)" }}
      popupClass="bg-card border-l border-border"
      popupStyle={
        isDesktop()
          ? { width: 420, maxWidth: "92%", height: "100%" }
          : { maxHeight: "82%", borderTopLeftRadius: 16, borderTopRightRadius: 16 }
      }
    >
      <View testID="ask-sheet" class="flex-1">
        <View class="flex-row items-center justify-between px-4 py-3 border-b border-border">
          <View style={{ gap: 2 }}>
            <Text
              class="text-foreground"
              style={{ fontSize: 15, fontWeight: 700 }}
            >
              AI 伴读
            </Text>
            <Text class="text-muted-foreground" style={{ fontSize: 11 }}>
              {contextSummary()}
            </Text>
          </View>
          <View class="flex-row items-center" style={{ gap: 6 }}>
            <Button
              onPress={() => {
                askContext.set({ targetType: "document" });
                askTurns.set([]);
              }}
              class="px-2.5 py-1 rounded-md bg-secondary border border-border"
            >
              <Text class="text-foreground" style={{ fontSize: 11 }}>
                新对话
              </Text>
            </Button>
            <Button
              testID="btn-close-ask"
              onPress={() => askOpen.set(false)}
              class="px-2.5 py-1 rounded-md bg-secondary border border-border"
            >
              <Text class="text-foreground" style={{ fontSize: 11 }}>
                关闭
              </Text>
            </Button>
          </View>
        </View>

        <Scroll class="flex-1" contentStyle={{ padding: 14, gap: 12 }}>
          {askTurns().length === 0 && !askStreaming() ? (
            <View style={{ gap: 8 }}>
              <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
                快捷提问：
              </Text>
              {QUICK_PROMPTS.map((prompt) => (
                <Button
                  onPress={() => void sendAskQuestion(prompt)}
                  class="w-full px-3 py-2 rounded-xl bg-muted border border-border"
                  style={{ alignItems: "flex-start" }}
                >
                  <Text class="text-foreground" style={{ fontSize: 13 }}>
                    {prompt}
                  </Text>
                </Button>
              ))}
            </View>
          ) : null}

          {askTurns().map((turn, idx) => (
            <View style={{ gap: 8 }}>
              <View class="rounded-xl bg-accent px-3.5 py-2.5">
                <Text
                  class="text-accent-foreground"
                  style={{ fontSize: 13, fontWeight: 600 }}
                >
                  {turn.question}
                </Text>
              </View>
              <View
                testID={`ask-answer-${idx}`}
                class="rounded-xl bg-muted border border-border p-3"
                style={{ gap: 8 }}
              >
                <TextView markdown={turn.answer} selectable={true} />
                {!authSession()?.readOnly ? (
                  <View class="flex-row justify-end">
                    <Button
                      testID={`btn-save-qa-${idx}`}
                      onPress={() => {
                        void saveTurnToQaHistory(turn).then(() => {
                          savedIdx.set(idx);
                          setTimeout(() => savedIdx.set(null), 1500);
                        });
                      }}
                      class="px-2.5 py-1 rounded-md bg-card border border-border"
                    >
                      <Text class="text-foreground" style={{ fontSize: 11 }}>
                        {savedIdx() === idx ? "已存入问答历史" : "保存到问答历史"}
                      </Text>
                    </Button>
                  </View>
                ) : null}
              </View>
            </View>
          ))}

          {askStreaming() ? (
            <View style={{ gap: 8 }}>
              <View class="rounded-xl bg-accent px-3.5 py-2.5">
                <Text
                  class="text-accent-foreground"
                  style={{ fontSize: 13, fontWeight: 600 }}
                >
                  {askStreamingQuestion()}
                </Text>
              </View>
              <View
                testID="ask-streaming-box"
                class="rounded-xl bg-muted border border-border p-3"
              >
                {askStreamingAnswer() ? (
                  <TextView
                    markdown={askStreamingAnswer()}
                    options={{ streaming: true }}
                  />
                ) : (
                  <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
                    正在思考…
                  </Text>
                )}
              </View>
            </View>
          ) : null}

          {askError() ? (
            <View
              testID="ask-error"
              class="rounded-xl bg-danger-soft border border-danger-border px-3 py-2"
            >
              <Text class="text-destructive" style={{ fontSize: 12 }}>
                {askError()}
              </Text>
            </View>
          ) : null}

          {qaHistory().length > 0 ? (
            <View class="pt-3 border-t border-border" style={{ gap: 8 }}>
              <Text
                class="text-muted-foreground"
                style={{ fontSize: 11, fontWeight: 600 }}
              >
                {`已保存的本文问答（${qaHistory().length}）`}
              </Text>
              {qaHistory().map((entry) => (
                <View class="rounded-xl bg-card border border-border p-3" style={{ gap: 6 }}>
                  <View class="flex-row items-center justify-between" style={{ gap: 6 }}>
                    <Text
                      class="text-foreground flex-1"
                      style={{ fontSize: 12, fontWeight: 600 }}
                    >
                      {`问：${entry.question}`}
                    </Text>
                    {!authSession()?.readOnly ? (
                      <Button
                        onPress={() => void removeQaHistoryItem(entry.id)}
                        class="px-2 py-0.5 rounded bg-danger-soft"
                      >
                        <Text class="text-destructive" style={{ fontSize: 10 }}>
                          删除
                        </Text>
                      </Button>
                    ) : null}
                  </View>
                  <Text class="text-muted-foreground" style={{ fontSize: 12, lineHeight: 18 }}>
                    {entry.answer}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}
        </Scroll>

        <View
          class="flex-row items-center p-3 border-t border-border bg-card"
          style={{ gap: 8 }}
        >
          <Input
            testID="ask-input"
            value={draft()}
            placeholder="输入你的问题…"
            onChange={(e) => draft.set(e.value)}
            onSubmit={handleSend}
            class="flex-1 px-3 py-2 rounded-xl bg-muted border border-border text-foreground"
            style={{ fontSize: 13 }}
          />
          {askStreaming() ? (
            <Button
              testID="btn-ask-stop"
              onPress={() => stopAskStream()}
              class="px-3.5 py-2 rounded-xl bg-danger-soft border border-danger-border"
            >
              <Text class="text-destructive" style={{ fontSize: 12, fontWeight: 600 }}>
                停止
              </Text>
            </Button>
          ) : (
            <Button
              testID="btn-ask-send"
              onPress={handleSend}
              class="px-3.5 py-2 rounded-xl bg-primary"
            >
              <Text
                class="text-primary-foreground"
                style={{ fontSize: 12, fontWeight: 600 }}
              >
                发送
              </Text>
            </Button>
          )}
        </View>
      </View>
    </Sheet>
  );
}
