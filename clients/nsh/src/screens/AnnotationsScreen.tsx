import { Clipboard, Scroll, signal, Text, View } from "nsh";
import {
  Alert,
  AlertDescription,
  Button,
  Card,
  CardContent,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Input,
  Spinner,
} from "shadcn-nsh";
import { colors } from "shadcn-nsh/theme";
import {
  globalAnnotations,
  globalAnnotationsError,
  globalAnnotationsLoading,
  globalAnnotationsQuery,
  loadGlobalAnnotations,
  removeAnnotationItem,
} from "../stores/annotationsStore";
import { authSession } from "../stores/authStore";
import { isDesktop } from "../stores/navStore";
import { openDocument } from "../stores/readerStore";
import {
  IconAlertCircle,
  IconBookOpen,
  IconCopy,
  IconHighlighter,
  IconRefreshCw,
  IconSearch,
  IconTrash,
} from "../ui/icons";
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
      contentStyle={{ padding: isDesktop() ? 24 : 16, alignItems: "center" }}
    >
      <View class="w-full" style={{ maxWidth: 920, gap: 16 }}>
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
                variant="outline"
                size="sm"
                icon={IconCopy}
                onPress={() => {
                  const md = buildAnnotationsMarkdown(globalAnnotations());
                  void Clipboard.writeText(md).then(() => {
                    exported.set(true);
                    setTimeout(() => exported.set(false), 1800);
                  });
                }}
              >
                {exported() ? "已复制 Markdown" : "导出全部 Markdown"}
              </Button>
            ) : null}
            <Button
              variant="outline"
              size="sm"
              icon={IconRefreshCw}
              pending={globalAnnotationsLoading()}
              onPress={() => void loadGlobalAnnotations()}
            >
              刷新
            </Button>
          </View>
        </View>

        <View class="flex-row" style={{ gap: 8 }}>
          <Input
            testID="annotations-search"
            value={globalAnnotationsQuery()}
            placeholder="搜索原文摘录或笔记关键词…"
            autoCapitalize="none"
            onValueChange={(v) => globalAnnotationsQuery.set(v)}
            onSubmit={() => void loadGlobalAnnotations()}
            style={{ flex: 1 }}
          />
          <Button
            testID="btn-annotations-search"
            icon={IconSearch}
            onPress={() => void loadGlobalAnnotations()}
          >
            搜索
          </Button>
        </View>

        {globalAnnotationsError() ? (
          <Alert variant="destructive" icon={IconAlertCircle}>
            <AlertDescription>{globalAnnotationsError()}</AlertDescription>
          </Alert>
        ) : null}

        {globalAnnotationsLoading() && globalAnnotations().length === 0 ? (
          <View class="py-12 items-center justify-center" style={{ gap: 10 }}>
            <Spinner tint={colors.primary} />
            <Text class="text-muted-foreground" style={{ fontSize: 13 }}>
              正在加载摘录…
            </Text>
          </View>
        ) : globalAnnotations().length === 0 ? (
          <Card>
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon" icon={IconHighlighter} />
                <EmptyTitle>还没有任何摘录</EmptyTitle>
                <EmptyDescription>
                  在阅读任意 Markdown、纯文本或 PDF 文档时划选内容即可保存到这里。
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          </Card>
        ) : (
          <View style={{ gap: 10 }}>
            {globalAnnotations().map((ann) => (
              <Card testID={`global-ann-${ann.id}`}>
                <CardContent style={{ gap: 8, paddingVertical: 14 }}>
                  <View
                    class="flex-row items-center justify-between"
                    style={{ gap: 8 }}
                  >
                    <View
                      class="flex-row items-center flex-1"
                      style={{ gap: 6, minWidth: 0 }}
                    >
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
                        style={{
                          fontSize: 12,
                          minWidth: 0,
                          numberOfLines: 1,
                          textOverflow: "ellipsis",
                        }}
                      >
                        {`${ann.docPath} · ${formatRelativeTime(ann.updatedAt)}`}
                      </Text>
                    </View>
                    <View class="flex-row items-center" style={{ gap: 6 }}>
                      <Button
                        testID={`btn-open-ann-${ann.id}`}
                        variant="secondary"
                        size="sm"
                        icon={IconBookOpen}
                        onPress={() =>
                          void openDocument(ann.docPath, {
                            targetAnchor: ann.blockAnchor || undefined,
                            targetQuote: ann.quote || undefined,
                            targetAssetKey: ann.assetKey || undefined,
                            targetStartOffset:
                              ann.targetType === "text"
                                ? ann.startOffset
                                : undefined,
                          })
                        }
                      >
                        打开原文
                      </Button>
                      {!authSession()?.readOnly ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          icon={IconTrash}
                          onPress={() => void removeAnnotationItem(ann.id)}
                        >
                          删除
                        </Button>
                      ) : null}
                    </View>
                  </View>

                  <View class="flex-row items-stretch" style={{ gap: 10 }}>
                    <View
                      style={{
                        width: 2.5,
                        borderRadius: 2,
                        marginVertical: 2,
                        backgroundColor: COLOR_DOT[ann.color] ?? "#e6b84c",
                      }}
                    />
                    <Text
                      class="text-foreground flex-1"
                      style={{ fontSize: 14, lineHeight: 22 }}
                    >
                      {ann.quote || ann.assetKey}
                    </Text>
                  </View>

                  {ann.note ? (
                    <Text class="text-muted-foreground" style={{ fontSize: 13 }}>
                      {`笔记：${ann.note}`}
                    </Text>
                  ) : null}
                </CardContent>
              </Card>
            ))}
          </View>
        )}
      </View>
    </Scroll>
  );
}
