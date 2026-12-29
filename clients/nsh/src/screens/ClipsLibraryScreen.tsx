import { Scroll, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import {
  detectClipSourceKind,
  type ClipReadFilter,
  type ClipRecord,
  type ClipSourceKind,
} from "../../../../src/shared/clips";
import { authSession } from "../stores/authStore";
import {
  clipsArchivedFilter,
  clipsCounts,
  clipsError,
  clipsList,
  clipsLoading,
  clipsQuery,
  clipsReadFilter,
  clipsSelectedTag,
  clipsSourceFilter,
  clipsSubmitting,
  clipsTags,
  clipsUntaggedOnly,
  loadClips,
  runAutoTagClip,
  runClipAction,
  saveClipTagInput,
  submitNewClip,
} from "../stores/clipsStore";
import { openDocument } from "../stores/readerStore";
import { formatRelativeTime } from "../utils/progress";

const STATUS_LABEL: Record<string, string> = {
  queued: "排队中",
  processing: "抓取中",
  ready: "已就绪",
  partial: "部分配图待补",
  failed: "抓取失败",
};

function sourceBadge(url: string): string {
  const kind = detectClipSourceKind(url);
  if (kind === "x") return "X";
  if (kind === "wechat") return "公众号";
  return "网页";
}

function ClipCard(props: { clip: ClipRecord }) {
  const editingTags = signal(false);
  const tagDraft = signal((props.clip.tags ?? []).join(", "));
  const canWrite = () => !authSession()?.readOnly;

  return (
    <View
      testID={`clip-card-${props.clip.id}`}
      class="rounded-2xl bg-card border border-border p-4"
      style={{ gap: 8 }}
    >
      <View class="flex-row items-start justify-between" style={{ gap: 10 }}>
        <View class="flex-1" style={{ gap: 4 }}>
          <View class="flex-row items-center" style={{ gap: 6, flexWrap: "wrap" }}>
            <View class="px-2 py-0.5 rounded bg-secondary">
              <Text class="text-muted-foreground" style={{ fontSize: 10 }}>
                {sourceBadge(props.clip.sourceUrl)}
              </Text>
            </View>
            <View class="px-2 py-0.5 rounded bg-accent">
              <Text class="text-accent-foreground" style={{ fontSize: 10 }}>
                {STATUS_LABEL[props.clip.status] ?? props.clip.status}
              </Text>
            </View>
            <Text class="text-muted-foreground" style={{ fontSize: 11 }}>
              {formatRelativeTime(props.clip.updatedAt)}
            </Text>
          </View>
          <Text
            class="text-foreground"
            style={{ fontSize: 15, fontWeight: 700 }}
          >
            {props.clip.title || props.clip.sourceUrl}
          </Text>
          <Text class="text-muted-foreground" style={{ fontSize: 11 }}>
            {props.clip.sourceUrl}
          </Text>
        </View>

        {props.clip.filePath ? (
          <Button
            testID={`btn-open-clip-${props.clip.id}`}
            onPress={() => void openDocument(props.clip.filePath)}
            class="px-3 py-1.5 rounded-lg bg-primary"
          >
            <Text
              class="text-primary-foreground"
              style={{ fontSize: 12, fontWeight: 600 }}
            >
              阅读
            </Text>
          </Button>
        ) : null}
      </View>

      {props.clip.error ? (
        <Text class="text-destructive" style={{ fontSize: 12 }}>
          {props.clip.error}
        </Text>
      ) : null}

      <View class="flex-row items-center" style={{ gap: 6, flexWrap: "wrap" }}>
        {(props.clip.tags ?? []).map((tag) => (
          <View class="px-2 py-0.5 rounded-full bg-secondary border border-border">
            <Text class="text-foreground" style={{ fontSize: 11 }}>
              {`#${tag}`}
            </Text>
          </View>
        ))}

        {canWrite() ? (
          <Button
            testID={`btn-edit-tags-${props.clip.id}`}
            onPress={() => {
              tagDraft.set((props.clip.tags ?? []).join(", "));
              editingTags.update((v) => !v);
            }}
            class="px-2 py-0.5 rounded-md bg-muted border border-border"
          >
            <Text class="text-muted-foreground" style={{ fontSize: 11 }}>
              编辑标签
            </Text>
          </Button>
        ) : null}

        {canWrite() && authSession()?.features.ai ? (
          <Button
            onPress={() => void runAutoTagClip(props.clip.id)}
            class="px-2 py-0.5 rounded-md bg-accent"
          >
            <Text class="text-accent-foreground" style={{ fontSize: 11 }}>
              AI 补标
            </Text>
          </Button>
        ) : null}

        {canWrite() && props.clip.status === "failed" ? (
          <Button
            onPress={() => void runClipAction(props.clip.id, "retry")}
            class="px-2 py-0.5 rounded-md bg-secondary border border-border"
          >
            <Text class="text-foreground" style={{ fontSize: 11 }}>
              重试
            </Text>
          </Button>
        ) : null}

        {canWrite() ? (
          <Button
            onPress={() =>
              void runClipAction(
                props.clip.id,
                props.clip.archivedAt ? "unarchive" : "archive",
              )
            }
            class="px-2 py-0.5 rounded-md bg-secondary border border-border"
          >
            <Text class="text-muted-foreground" style={{ fontSize: 11 }}>
              {props.clip.archivedAt ? "取消归档" : "归档"}
            </Text>
          </Button>
        ) : null}

        {canWrite() ? (
          <Button
            onPress={() => void runClipAction(props.clip.id, "delete")}
            class="px-2 py-0.5 rounded-md bg-danger-soft"
          >
            <Text class="text-destructive" style={{ fontSize: 11 }}>
              删除
            </Text>
          </Button>
        ) : null}
      </View>

      {editingTags() ? (
        <View class="flex-row items-center pt-1" style={{ gap: 6 }}>
          <Input
            testID={`input-tags-${props.clip.id}`}
            value={tagDraft()}
            placeholder="多个标签用逗号分隔，如 AI, Rust"
            onChange={(e) => tagDraft.set(e.value)}
            class="flex-1 px-2.5 py-1.5 rounded-lg bg-muted border border-border text-foreground"
            style={{ fontSize: 12 }}
          />
          <Button
            testID={`btn-save-tags-${props.clip.id}`}
            onPress={async () => {
              await saveClipTagInput(props.clip.id, tagDraft());
              editingTags.set(false);
            }}
            class="px-3 py-1.5 rounded-lg bg-primary"
          >
            <Text class="text-primary-foreground" style={{ fontSize: 11 }}>
              保存
            </Text>
          </Button>
        </View>
      ) : null}
    </View>
  );
}

export function ClipsLibraryScreen() {
  const urlDraft = signal("");
  void loadClips();

  const handleCreate = async () => {
    const ok = await submitNewClip(urlDraft());
    if (ok) urlDraft.set("");
  };

  const sources: readonly { value: ClipSourceKind | null; label: string }[] = [
    { value: null, label: "全部来源" },
    { value: "wechat", label: "公众号" },
    { value: "x", label: "X" },
    { value: "web", label: "网页" },
  ];

  const reads: readonly { value: ClipReadFilter | null; label: string }[] = [
    { value: null, label: "全部进度" },
    { value: "unread", label: "未读" },
    { value: "reading", label: "在读" },
    { value: "done", label: "已读完" },
  ];

  return (
    <Scroll
      testID="clips-screen"
      class="flex-1 bg-background"
      contentStyle={{ padding: 20, alignItems: "center" }}
    >
      <View class="w-full" style={{ maxWidth: 960, gap: 16 }}>
        <View
          class="flex-row items-center justify-between"
          style={{ gap: 10, flexWrap: "wrap" }}
        >
          <View style={{ gap: 2 }}>
            <Text
              class="text-foreground"
              style={{ fontSize: 22, fontWeight: 700 }}
            >
              剪藏库
            </Text>
            <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
              {`活跃 ${clipsCounts().active} 篇 · 已归档 ${clipsCounts().archived} 篇`}
            </Text>
          </View>

          <View class="flex-row items-center" style={{ gap: 6 }}>
            <Button
              onPress={() => {
                clipsArchivedFilter.set("active");
                void loadClips();
              }}
              class={
                clipsArchivedFilter() === "active"
                  ? "px-3 py-1.5 rounded-lg bg-primary"
                  : "px-3 py-1.5 rounded-lg bg-card border border-border"
              }
            >
              <Text
                class={
                  clipsArchivedFilter() === "active"
                    ? "text-primary-foreground"
                    : "text-foreground"
                }
                style={{ fontSize: 12 }}
              >
                活跃
              </Text>
            </Button>
            <Button
              onPress={() => {
                clipsArchivedFilter.set("archived");
                void loadClips();
              }}
              class={
                clipsArchivedFilter() === "archived"
                  ? "px-3 py-1.5 rounded-lg bg-primary"
                  : "px-3 py-1.5 rounded-lg bg-card border border-border"
              }
            >
              <Text
                class={
                  clipsArchivedFilter() === "archived"
                    ? "text-primary-foreground"
                    : "text-foreground"
                }
                style={{ fontSize: 12 }}
              >
                归档
              </Text>
            </Button>
            <Button
              onPress={() => void loadClips()}
              class="px-3 py-1.5 rounded-lg bg-card border border-border"
            >
              <Text class="text-foreground" style={{ fontSize: 12 }}>
                刷新
              </Text>
            </Button>
          </View>
        </View>

        {!authSession()?.readOnly ? (
          <View class="flex-row" style={{ gap: 8 }}>
            <Input
              testID="input-clip-url"
              value={urlDraft()}
              placeholder="粘贴网页、公众号或 X 链接，立即抓取入库…"
              autoCapitalize="none"
              autoCorrect={false}
              onChange={(e) => urlDraft.set(e.value)}
              onSubmit={() => void handleCreate()}
              class="flex-1 px-3.5 py-2.5 rounded-xl bg-card border border-border text-foreground"
              style={{ fontSize: 14 }}
            />
            <Button
              testID="btn-submit-clip"
              disabled={clipsSubmitting()}
              onPress={() => void handleCreate()}
              class="px-4 py-2.5 rounded-xl bg-primary"
            >
              <Text
                class="text-primary-foreground"
                style={{ fontSize: 13, fontWeight: 600 }}
              >
                {clipsSubmitting() ? "提交中…" : "收藏链接"}
              </Text>
            </Button>
          </View>
        ) : null}

        {/* Filter Bar */}
        <View style={{ gap: 8 }}>
          <View class="flex-row" style={{ gap: 8 }}>
            <Input
              testID="clips-search"
              value={clipsQuery()}
              placeholder="搜索剪藏标题或来源…"
              autoCapitalize="none"
              onChange={(e) => clipsQuery.set(e.value)}
              onSubmit={() => void loadClips()}
              class="flex-1 px-3 py-2 rounded-xl bg-card border border-border text-foreground"
              style={{ fontSize: 13 }}
            />
            <Button
              onPress={() => void loadClips()}
              class="px-3.5 py-2 rounded-xl bg-secondary border border-border"
            >
              <Text class="text-foreground" style={{ fontSize: 12 }}>
                筛选
              </Text>
            </Button>
          </View>

          <View class="flex-row items-center" style={{ gap: 6, flexWrap: "wrap" }}>
            {sources.map((s) => (
              <Button
                onPress={() => {
                  clipsSourceFilter.set(s.value);
                  void loadClips();
                }}
                class={
                  clipsSourceFilter() === s.value
                    ? "px-2.5 py-1 rounded-full bg-accent border border-primary"
                    : "px-2.5 py-1 rounded-full bg-card border border-border"
                }
              >
                <Text class="text-foreground" style={{ fontSize: 11 }}>
                  {s.label}
                </Text>
              </Button>
            ))}
            {reads.map((r) => (
              <Button
                onPress={() => {
                  clipsReadFilter.set(r.value);
                  void loadClips();
                }}
                class={
                  clipsReadFilter() === r.value
                    ? "px-2.5 py-1 rounded-full bg-accent border border-primary"
                    : "px-2.5 py-1 rounded-full bg-card border border-border"
                }
              >
                <Text class="text-foreground" style={{ fontSize: 11 }}>
                  {r.label}
                </Text>
              </Button>
            ))}
          </View>

          {clipsTags().length > 0 ? (
            <View class="flex-row items-center" style={{ gap: 6, flexWrap: "wrap" }}>
              <Button
                onPress={() => {
                  clipsSelectedTag.set(null);
                  clipsUntaggedOnly.set(false);
                  void loadClips();
                }}
                class={
                  !clipsSelectedTag() && !clipsUntaggedOnly()
                    ? "px-2.5 py-1 rounded-full bg-primary"
                    : "px-2.5 py-1 rounded-full bg-card border border-border"
                }
              >
                <Text
                  class={
                    !clipsSelectedTag() && !clipsUntaggedOnly()
                      ? "text-primary-foreground"
                      : "text-foreground"
                  }
                  style={{ fontSize: 11 }}
                >
                  全部标签
                </Text>
              </Button>
              <Button
                onPress={() => {
                  clipsSelectedTag.set(null);
                  clipsUntaggedOnly.set(true);
                  void loadClips();
                }}
                class={
                  clipsUntaggedOnly()
                    ? "px-2.5 py-1 rounded-full bg-primary"
                    : "px-2.5 py-1 rounded-full bg-card border border-border"
                }
              >
                <Text
                  class={
                    clipsUntaggedOnly()
                      ? "text-primary-foreground"
                      : "text-foreground"
                  }
                  style={{ fontSize: 11 }}
                >
                  未打标
                </Text>
              </Button>
              {clipsTags().map((t) => (
                <Button
                  testID={`clip-tag-filter-${t.name}`}
                  onPress={() => {
                    clipsUntaggedOnly.set(false);
                    clipsSelectedTag.set(t.name);
                    void loadClips();
                  }}
                  class={
                    clipsSelectedTag() === t.name
                      ? "px-2.5 py-1 rounded-full bg-primary"
                      : "px-2.5 py-1 rounded-full bg-card border border-border"
                  }
                >
                  <Text
                    class={
                      clipsSelectedTag() === t.name
                        ? "text-primary-foreground"
                        : "text-foreground"
                    }
                    style={{ fontSize: 11 }}
                  >
                    {`#${t.name} (${t.count})`}
                  </Text>
                </Button>
              ))}
            </View>
          ) : null}
        </View>

        {clipsError() ? (
          <View
            testID="clips-error"
            class="rounded-xl bg-danger-soft border border-danger-border px-4 py-3"
          >
            <Text class="text-destructive" style={{ fontSize: 13 }}>
              {clipsError()}
            </Text>
          </View>
        ) : null}

        {clipsLoading() && clipsList().length === 0 ? (
          <View class="py-10 items-center">
            <Text class="text-muted-foreground" style={{ fontSize: 13 }}>
              正在加载剪藏…
            </Text>
          </View>
        ) : clipsList().length === 0 ? (
          <View class="rounded-2xl bg-card border border-border p-8 items-center">
            <Text class="text-muted-foreground" style={{ fontSize: 13 }}>
              当前筛选条件下暂无剪藏内容。
            </Text>
          </View>
        ) : (
          <View style={{ gap: 10 }}>
            {clipsList().map((clip) => (
              <ClipCard clip={clip} />
            ))}
          </View>
        )}
      </View>
    </Scroll>
  );
}
