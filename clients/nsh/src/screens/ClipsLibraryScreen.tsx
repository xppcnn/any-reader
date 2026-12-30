import { Scroll, signal, Text, View } from "nsh";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  CardContent,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Input,
  SegmentedControl,
  SegmentedControlItem,
  Spinner,
} from "shadcn-nsh";
import { colors } from "shadcn-nsh/theme";
import {
  detectClipSourceKind,
  type ClipReadFilter,
  type ClipRecord,
  type ClipSourceKind,
} from "../../../../src/shared/clips";
import { authSession } from "../stores/authStore";
import { isDesktop } from "../stores/navStore";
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
import {
  IconAlertCircle,
  IconArchive,
  IconBookOpen,
  IconLink,
  IconRefreshCw,
  IconSearch,
  IconSparkles,
  IconTag,
  IconTrash,
} from "../ui/icons";
import { formatRelativeTime } from "../utils/progress";

const STATUS_LABEL: Record<string, string> = {
  queued: "排队中",
  processing: "抓取中",
  ready: "已就绪",
  partial: "部分配图待补",
  failed: "抓取失败",
};

function statusTone(
  status: string,
): "neutral" | "info" | "success" | "warning" | "destructive" {
  if (status === "ready") return "success";
  if (status === "failed") return "destructive";
  if (status === "partial") return "warning";
  return "info";
}

function sourceBadge(url: string): string {
  const kind = detectClipSourceKind(url);
  if (kind === "x") return "X";
  if (kind === "wechat") return "公众号";
  return "网页";
}

function ClipCard(props: { clip: ClipRecord }) {
  const editingTags = signal(false);
  const confirmDelete = signal(false);
  const tagDraft = signal((props.clip.tags ?? []).join(", "));
  const canWrite = () => !authSession()?.readOnly;

  const progressBadge = () => {
    const frac = props.clip.progress?.fraction ?? 0;
    if (frac >= 0.98) return { label: "已读完", tone: "success" as const };
    if (frac > 0) return { label: `已读 ${Math.round(frac * 100)}%`, tone: "info" as const };
    return null;
  };

  return (
    <Card testID={`clip-card-${props.clip.id}`}>
      <CardContent style={{ gap: 10, paddingVertical: 14 }}>
        <View class="flex-row items-start justify-between" style={{ gap: 12 }}>
          <View class="flex-1" style={{ gap: 4, minWidth: 0 }}>
            <View
              class="flex-row items-center"
              style={{ gap: 6, flexWrap: "wrap" }}
            >
              <Badge size="sm" tone="neutral">
                {sourceBadge(props.clip.sourceUrl)}
              </Badge>
              <Badge size="sm" tone={statusTone(props.clip.status)}>
                {STATUS_LABEL[props.clip.status] ?? props.clip.status}
              </Badge>
              {progressBadge() ? (
                <Badge size="sm" tone={progressBadge()!.tone} variant="outline">
                  {progressBadge()!.label}
                </Badge>
              ) : null}
              <Text class="text-muted-foreground" style={{ fontSize: 11 }}>
                {formatRelativeTime(props.clip.updatedAt)}
              </Text>
            </View>
            <Text
              class="text-foreground"
              style={{
                fontSize: 15,
                fontWeight: 600,
                minWidth: 0,
                numberOfLines: 2,
                textOverflow: "ellipsis",
              }}
            >
              {props.clip.title || props.clip.sourceUrl}
            </Text>
            <Text
              class="text-muted-foreground"
              style={{
                fontSize: 11,
                minWidth: 0,
                numberOfLines: 1,
                textOverflow: "ellipsis",
              }}
            >
              {props.clip.sourceUrl}
            </Text>
          </View>

          {props.clip.filePath ? (
            <Button
              testID={`btn-open-clip-${props.clip.id}`}
              size="sm"
              icon={IconBookOpen}
              onPress={() => void openDocument(props.clip.filePath)}
            >
              阅读
            </Button>
          ) : null}
        </View>

        {props.clip.error ? (
          <Text class="text-destructive" style={{ fontSize: 12 }}>
            {props.clip.error}
          </Text>
        ) : null}

        <View
          class="flex-row items-center"
          style={{ gap: 6, flexWrap: "wrap" }}
        >
          {(props.clip.tags ?? []).map((tag) => (
            <Badge size="sm" tone="info" variant="outline">
              {`#${tag}`}
            </Badge>
          ))}

          {canWrite() ? (
            <Button
              testID={`btn-edit-tags-${props.clip.id}`}
              variant="ghost"
              size="sm"
              icon={IconTag}
              onPress={() => {
                tagDraft.set((props.clip.tags ?? []).join(", "));
                editingTags.update((v) => !v);
              }}
            >
              标签
            </Button>
          ) : null}

          {canWrite() && authSession()?.features.ai ? (
            <Button
              variant="ghost"
              size="sm"
              icon={IconSparkles}
              onPress={() => void runAutoTagClip(props.clip.id)}
            >
              AI 补标
            </Button>
          ) : null}

          {canWrite() && props.clip.status === "failed" ? (
            <Button
              variant="outline"
              size="sm"
              icon={IconRefreshCw}
              onPress={() => void runClipAction(props.clip.id, "retry")}
            >
              重试
            </Button>
          ) : null}

          {canWrite() ? (
            <Button
              variant="ghost"
              size="sm"
              icon={IconArchive}
              onPress={() =>
                void runClipAction(
                  props.clip.id,
                  props.clip.archivedAt ? "unarchive" : "archive",
                )
              }
            >
              {props.clip.archivedAt ? "取消归档" : "归档"}
            </Button>
          ) : null}

          {canWrite() ? (
            confirmDelete() ? (
              <View class="flex-row items-center" style={{ gap: 4 }}>
                <Button
                  variant="destructive"
                  size="sm"
                  onPress={() => {
                    confirmDelete.set(false);
                    void runClipAction(props.clip.id, "delete");
                  }}
                >
                  确认删除
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onPress={() => confirmDelete.set(false)}
                >
                  取消
                </Button>
              </View>
            ) : (
              <Button
                variant="ghost"
                size="sm"
                icon={IconTrash}
                onPress={() => confirmDelete.set(true)}
              >
                删除
              </Button>
            )
          ) : null}
        </View>

        {editingTags() ? (
          <View class="flex-row items-center" style={{ gap: 8 }}>
            <Input
              testID={`input-tags-${props.clip.id}`}
              size="sm"
              value={tagDraft()}
              placeholder="多个标签用逗号分隔，如 AI, Rust"
              onValueChange={(v) => tagDraft.set(v)}
              style={{ flex: 1 }}
            />
            <Button
              testID={`btn-save-tags-${props.clip.id}`}
              size="sm"
              onPress={async () => {
                await saveClipTagInput(props.clip.id, tagDraft());
                editingTags.set(false);
              }}
            >
              保存
            </Button>
          </View>
        ) : null}
      </CardContent>
    </Card>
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
      contentStyle={{ padding: isDesktop() ? 24 : 16, alignItems: "center" }}
    >
      <View class="w-full" style={{ maxWidth: 980, gap: 16 }}>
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

          <View class="flex-row items-center" style={{ gap: 8 }}>
            <SegmentedControl
              size="sm"
              value={clipsArchivedFilter()}
              onValueChange={(next) => {
                if (next === "active" || next === "archived") {
                  clipsArchivedFilter.set(next);
                  void loadClips();
                }
              }}
            >
              <SegmentedControlItem value="active">活跃</SegmentedControlItem>
              <SegmentedControlItem value="archived">归档</SegmentedControlItem>
            </SegmentedControl>
            <Button
              variant="outline"
              size="sm"
              icon={IconRefreshCw}
              pending={clipsLoading()}
              onPress={() => void loadClips()}
            >
              刷新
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
              onValueChange={(v) => urlDraft.set(v)}
              onSubmit={() => void handleCreate()}
              style={{ flex: 1 }}
            />
            <Button
              testID="btn-submit-clip"
              icon={IconLink}
              pending={clipsSubmitting()}
              onPress={() => void handleCreate()}
            >
              收藏链接
            </Button>
          </View>
        ) : null}

        <View style={{ gap: 10 }}>
          <View class="flex-row" style={{ gap: 8 }}>
            <Input
              testID="clips-search"
              size="sm"
              value={clipsQuery()}
              placeholder="搜索剪藏标题或来源…"
              autoCapitalize="none"
              onValueChange={(v) => clipsQuery.set(v)}
              onSubmit={() => void loadClips()}
              style={{ flex: 1 }}
            />
            <Button
              variant="outline"
              size="sm"
              icon={IconSearch}
              onPress={() => void loadClips()}
            >
              筛选
            </Button>
          </View>

          <View
            class="flex-row items-center"
            style={{ gap: 6, flexWrap: "wrap" }}
          >
            {sources.map((s) => (
              <Button
                variant={clipsSourceFilter() === s.value ? "secondary" : "outline"}
                size="sm"
                onPress={() => {
                  clipsSourceFilter.set(s.value);
                  void loadClips();
                }}
              >
                {s.label}
              </Button>
            ))}
            {reads.map((r) => (
              <Button
                variant={clipsReadFilter() === r.value ? "secondary" : "outline"}
                size="sm"
                onPress={() => {
                  clipsReadFilter.set(r.value);
                  void loadClips();
                }}
              >
                {r.label}
              </Button>
            ))}
          </View>

          {clipsTags().length > 0 ? (
            <View
              class="flex-row items-center"
              style={{ gap: 6, flexWrap: "wrap" }}
            >
              <Button
                variant={
                  !clipsSelectedTag() && !clipsUntaggedOnly()
                    ? "default"
                    : "outline"
                }
                size="sm"
                onPress={() => {
                  clipsSelectedTag.set(null);
                  clipsUntaggedOnly.set(false);
                  void loadClips();
                }}
              >
                全部标签
              </Button>
              <Button
                variant={clipsUntaggedOnly() ? "default" : "outline"}
                size="sm"
                onPress={() => {
                  clipsSelectedTag.set(null);
                  clipsUntaggedOnly.set(true);
                  void loadClips();
                }}
              >
                未打标
              </Button>
              {clipsTags().map((t) => (
                <Button
                  testID={`clip-tag-filter-${t.name}`}
                  variant={clipsSelectedTag() === t.name ? "default" : "outline"}
                  size="sm"
                  onPress={() => {
                    clipsUntaggedOnly.set(false);
                    clipsSelectedTag.set(t.name);
                    void loadClips();
                  }}
                >
                  {`#${t.name} (${t.count})`}
                </Button>
              ))}
            </View>
          ) : null}
        </View>

        {clipsError() ? (
          <Alert
            testID="clips-error"
            variant="destructive"
            icon={IconAlertCircle}
          >
            <AlertDescription>{clipsError()}</AlertDescription>
          </Alert>
        ) : null}

        {clipsLoading() && clipsList().length === 0 ? (
          <View class="py-12 items-center justify-center" style={{ gap: 10 }}>
            <Spinner tint={colors.primary} />
            <Text class="text-muted-foreground" style={{ fontSize: 13 }}>
              正在加载剪藏…
            </Text>
          </View>
        ) : clipsList().length === 0 ? (
          <Card>
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon" icon={IconLink} />
                <EmptyTitle>当前条件下暂无剪藏</EmptyTitle>
                <EmptyDescription>
                  在上方粘贴网页、公众号或 X 链接即可抓取为离线 Markdown。
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          </Card>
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
