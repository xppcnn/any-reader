import { Clipboard, Scroll, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import {
  globalAnnotations,
  globalAnnotationsError,
  globalAnnotationsLoading,
  globalAnnotationsQuery,
  loadGlobalAnnotations,
  removeAnnotationItem,
} from "../stores/annotationsStore";
import { authSession } from "../stores/authStore";
import { openDocument } from "../stores/readerStore";
import { buildAnnotationsMarkdown } from "../utils/annotations";
import { formatRelativeTime } from "../utils/progress";

const COLOR_DOT: Record<string, string> = {
  yellow: "#e6b84c",
  green: "#5ba373",
  blue: "#5c88d6",
};

export function AnnotationsScreen() {
  const exported = signal(false);
  void loadGlobalAnnotations();

  return (
    <Scroll
      testID="annotations-screen"
      class="flex-1 bg-background"
      contentStyle={{ padding: 20, alignItems: "center" }}
    >
      <View class="w-full" style={{ maxWidth: 900, gap: 16 }}>
        <View
          class="flex-row items-center justify-between"
          style={{ gap: 10, flexWrap: "wrap" }}
        >
          <View style={{ gap: 2 }}>
            <Text
              class="text-foreground"
              style={{ fontSize: 22, fontWeight: 700 }}
            >
              全部摘录
            </Text>
            <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
              {`共 ${globalAnnotations().length} 条高亮与笔记`}
            </Text>
          </View>
          <View class="flex-row items-center" style={{ gap: 8 }}>
            {globalAnnotations().length > 0 ? (
              <Button
                testID="btn-export-all-anns"
                onPress={() => {
                  const md = buildAnnotationsMarkdown(globalAnnotations());
                  void Clipboard.writeText(md).then(() => {
                    exported.set(true);
                    setTimeout(() => exported.set(false), 1800);
                  });
                }}
                class="px-3 py-1.5 rounded-lg bg-card border border-border"
              >
                <Text class="text-foreground" style={{ fontSize: 12 }}>
                  {exported() ? "已复制 Markdown" : "导出全部 Markdown"}
                </Text>
              </Button>
            ) : null}
            <Button
              onPress={() => void loadGlobalAnnotations()}
              class="px-3 py-1.5 rounded-lg bg-card border border-border"
            >
              <Text class="text-foreground" style={{ fontSize: 12 }}>
                刷新
              </Text>
            </Button>
          </View>
        </View>

        <View class="flex-row" style={{ gap: 8 }}>
          <Input
            testID="annotations-search"
            value={globalAnnotationsQuery()}
            placeholder="搜索原文摘录或笔记关键词…"
            autoCapitalize="none"
            onChange={(e) => globalAnnotationsQuery.set(e.value)}
            onSubmit={() => void loadGlobalAnnotations()}
            class="flex-1 px-3.5 py-2 rounded-xl bg-card border border-border text-foreground"
            style={{ fontSize: 14 }}
          />
          <Button
            testID="btn-annotations-search"
            onPress={() => void loadGlobalAnnotations()}
            class="px-4 py-2 rounded-xl bg-primary"
          >
            <Text
              class="text-primary-foreground"
              style={{ fontSize: 13, fontWeight: 600 }}
            >
              搜索
            </Text>
          </Button>
        </View>

        {globalAnnotationsError() ? (
          <View class="rounded-xl bg-danger-soft border border-danger-border px-4 py-3">
            <Text class="text-destructive" style={{ fontSize: 13 }}>
              {globalAnnotationsError()}
            </Text>
          </View>
        ) : null}

        {globalAnnotationsLoading() && globalAnnotations().length === 0 ? (
          <View class="py-10 items-center">
            <Text class="text-muted-foreground" style={{ fontSize: 13 }}>
              正在加载摘录…
            </Text>
          </View>
        ) : globalAnnotations().length === 0 ? (
          <View class="rounded-2xl bg-card border border-border p-8 items-center">
            <Text class="text-muted-foreground" style={{ fontSize: 13 }}>
              还没有任何摘录，阅读时划选文字即可保存。
            </Text>
          </View>
        ) : (
          <View style={{ gap: 10 }}>
            {globalAnnotations().map((ann) => (
              <View
                testID={`global-ann-${ann.id}`}
                class="rounded-2xl bg-card border border-border p-4"
                style={{ gap: 8 }}
              >
                <View
                  class="flex-row items-center justify-between"
                  style={{ gap: 8 }}
                >
                  <View class="flex-row items-center flex-1" style={{ gap: 6 }}>
                    <View
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: 4,
                        backgroundColor: COLOR_DOT[ann.color] ?? "#e6b84c",
                      }}
                    />
                    <Text
                      class="text-muted-foreground flex-1"
                      style={{ fontSize: 12 }}
                    >
                      {`${ann.docPath} · ${formatRelativeTime(ann.updatedAt)}`}
                    </Text>
                  </View>
                  <View class="flex-row items-center" style={{ gap: 6 }}>
                    <Button
                      testID={`btn-open-ann-${ann.id}`}
                      onPress={() =>
                        void openDocument(ann.docPath, {
                          targetAnchor: ann.blockAnchor || undefined,
                        })
                      }
                      class="px-2.5 py-1 rounded-md bg-accent"
                    >
                      <Text
                        class="text-accent-foreground"
                        style={{ fontSize: 11, fontWeight: 600 }}
                      >
                        打开原文
                      </Text>
                    </Button>
                    {!authSession()?.readOnly ? (
                      <Button
                        onPress={() => void removeAnnotationItem(ann.id)}
                        class="px-2.5 py-1 rounded-md bg-danger-soft"
                      >
                        <Text class="text-destructive" style={{ fontSize: 11 }}>
                          删除
                        </Text>
                      </Button>
                    ) : null}
                  </View>
                </View>

                <Text
                  class="text-foreground border-l-2 border-primary pl-3"
                  style={{ fontSize: 14, lineHeight: 22 }}
                >
                  {ann.quote || ann.assetKey}
                </Text>

                {ann.note ? (
                  <Text class="text-muted-foreground" style={{ fontSize: 13 }}>
                    {`笔记：${ann.note}`}
                  </Text>
                ) : null}
              </View>
            ))}
          </View>
        )}
      </View>
    </Scroll>
  );
}
