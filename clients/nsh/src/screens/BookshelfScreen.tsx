import { Scroll, Text, View } from "nsh";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Icon,
  IconButton,
  Input,
  Pressable,
  Separator,
  Spinner,
} from "shadcn-nsh";
import { colors } from "shadcn-nsh/theme";
import { authSession } from "../stores/authStore";
import {
  folderSummaryFor,
  libraryError,
  libraryLoading,
  progressByPath,
  progressList,
  recentDocs,
  refreshLibrary,
  resolveBookEntryDoc,
  shelfBooks,
  shelfQuery,
  shelfSort,
} from "../stores/libraryStore";
import { isDesktop, settingsOpen, uploadOpen } from "../stores/navStore";
import { openDocument } from "../stores/readerStore";
import {
  IconAlertCircle,
  IconArrowUpDown,
  IconBookOpen,
  IconFileImage,
  IconFilePdf,
  IconFileText,
  IconFolder,
  IconRefreshCw,
  IconSettings,
  IconUpload,
} from "../ui/icons";
import {
  bookCrumb,
  formatFolderCountLabel,
  type ShelfBook,
} from "../utils/bookshelf";
import {
  folderMetaLabel,
  folderProgress,
  formatBytes,
  formatRelativeTime,
  progressText,
  singleMetaLabel,
} from "../utils/progress";
import { viewerKindFor } from "../utils/viewerKind";

function iconForBook(book: ShelfBook) {
  if (book.kind === "folder") return IconFolder;
  const kind = viewerKindFor(book.path);
  if (kind === "pdf") return IconFilePdf;
  if (kind === "image") return IconFileImage;
  return IconFileText;
}

function badgeForBook(book: ShelfBook): {
  label: string;
  tone: "neutral" | "info" | "success" | "warning";
} {
  if (book.kind === "folder") return { label: "书籍目录", tone: "info" };
  const kind = viewerKindFor(book.path);
  if (kind === "pdf") return { label: "PDF", tone: "warning" };
  if (kind === "markdown") return { label: "Markdown", tone: "neutral" };
  if (kind === "image") return { label: "图片", tone: "success" };
  if (kind === "text") return { label: "纯文本", tone: "neutral" };
  return { label: "文件", tone: "neutral" };
}

function BookCard(props: { book: ShelfBook }) {
  const handleOpen = async () => {
    const entry = await resolveBookEntryDoc(props.book);
    if (entry) {
      await openDocument(entry);
    }
  };

  const meta = () => {
    if (props.book.kind === "folder") {
      const summary = folderSummaryFor(props.book.path);
      const fp = folderProgress(progressList(), props.book.path);
      const fpLabel = folderMetaLabel(
        fp,
        summary?.files ?? 0,
        Date.now(),
        (summary?.folders ?? 0) > 0,
      );
      if (fpLabel) return fpLabel;
      return summary ? formatFolderCountLabel(summary) : "文件夹书籍";
    }
    const entry = progressByPath()[props.book.path];
    return singleMetaLabel(entry, formatBytes(props.book.size ?? 0));
  };

  const badge = badgeForBook(props.book);

  return !isDesktop() ? (
    <Pressable
      testID={`book-card-${props.book.path}`}
      onPress={() => {
        void handleOpen();
      }}
      scale={0.99}
      class="w-full rounded-xl bg-card border border-border px-3.5 py-3 flex-row items-center justify-between"
      style={{ gap: 12 }}
    >
      <View
        class="items-center justify-center rounded-xl bg-accent"
        style={{ width: 40, height: 40 }}
      >
        <Icon
          icon={iconForBook(props.book)}
          size={18}
          tint={
            props.book.kind === "folder"
              ? colors.primary
              : colors.mutedForeground
          }
        />
      </View>
      <View class="flex-1" style={{ gap: 3, minWidth: 0 }}>
        <Text
          class="text-foreground"
          style={{
            fontSize: 15,
            fontWeight: 600,
            numberOfLines: 1,
            textOverflow: "ellipsis",
          }}
        >
          {props.book.title}
        </Text>
        <Text
          class="text-muted-foreground"
          style={{
            fontSize: 12,
            numberOfLines: 1,
            textOverflow: "ellipsis",
          }}
        >
          {meta()}
        </Text>
      </View>
      <Badge size="sm" tone={badge.tone}>
        {badge.label}
      </Badge>
    </Pressable>
  ) : (
    <Pressable
      testID={`book-card-${props.book.path}`}
      onPress={() => {
        void handleOpen();
      }}
      scale={0.99}
      class="rounded-xl bg-card border border-border p-4 justify-between hover:bg-accent hover:border-foreground/20"
      style={{
        width: 248,
        gap: 12,
      }}
    >
      <View
        class="w-full flex-row items-center justify-between"
        style={{ gap: 8 }}
      >
        <View
          class="items-center justify-center rounded-lg bg-muted"
          style={{ width: 32, height: 32 }}
        >
          <Icon
            icon={iconForBook(props.book)}
            size={16}
            tint={
              props.book.kind === "folder"
                ? colors.primary
                : colors.mutedForeground
            }
          />
        </View>
        <Badge size="sm" tone={badge.tone}>
          {badge.label}
        </Badge>
      </View>
      <View class="w-full" style={{ gap: 4 }}>
        <Text
          class="text-foreground"
          style={{ fontSize: 15, fontWeight: 600 }}
        >
          {props.book.title}
        </Text>
        <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
          {meta()}
        </Text>
      </View>
    </Pressable>
  );
}

export function BookshelfScreen() {
  return (
    <Scroll
      testID="bookshelf-screen"
      class="flex-1 bg-background"
      contentStyle={{
        padding: isDesktop() ? 24 : 16,
        alignItems: "center",
      }}
    >
      <View class="w-full" style={{ maxWidth: 1060, gap: 18 }}>
        {/* Header Row */}
        <View
          class="w-full flex-row items-center justify-between"
          style={{ gap: 12, flexWrap: "wrap" }}
        >
          <View style={{ gap: 2 }}>
            <Text
              class="text-foreground"
              style={{ fontSize: 22, fontWeight: 700 }}
            >
              我的书架
            </Text>
            <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
              {`共 ${shelfBooks().length} 本书籍与文档`}
            </Text>
          </View>

          <View
            class="flex-row items-center"
            style={{
              gap: 8,
              flexWrap: "wrap",
              maxWidth: "100%",
            }}
          >
            <Button
              testID="btn-sort-toggle"
              variant="outline"
              size="sm"
              icon={IconArrowUpDown}
              onPress={() =>
                shelfSort.update((m) => (m === "recent" ? "name" : "recent"))
              }
            >
              {shelfSort() === "recent" ? "最近阅读" : "名称排序"}
            </Button>
            {!authSession()?.readOnly ? (
              <Button
                testID="btn-open-upload"
                size="sm"
                icon={IconUpload}
                onPress={() => uploadOpen.set(true)}
              >
                {isDesktop() ? "上传文件" : "上传"}
              </Button>
            ) : null}
            {isDesktop() ? (
              <Button
                testID="btn-refresh-shelf"
                variant="outline"
                size="sm"
                icon={IconRefreshCw}
                pending={libraryLoading()}
                onPress={() => void refreshLibrary()}
              >
                刷新
              </Button>
            ) : (
              <IconButton
                testID="btn-refresh-shelf"
                accessibilityLabel="刷新书库"
                variant="outline"
                size="sm"
                icon={IconRefreshCw}
                pending={libraryLoading()}
                onPress={() => void refreshLibrary()}
              />
            )}
            {isDesktop() ? (
              <Button
                testID="btn-open-settings"
                variant="outline"
                size="sm"
                icon={IconSettings}
                onPress={() => settingsOpen.set(true)}
              >
                设置
              </Button>
            ) : null}
          </View>
        </View>

        <Input
          testID="shelf-search"
          value={shelfQuery()}
          placeholder="搜索书名或目录路径…"
          autoCapitalize="none"
          autoCorrect={false}
          onValueChange={(value) => shelfQuery.set(value)}
        />

        {libraryError() ? (
          <Alert
            testID="shelf-error"
            variant="destructive"
            icon={IconAlertCircle}
          >
            <AlertDescription>{libraryError()}</AlertDescription>
          </Alert>
        ) : null}

        {recentDocs().length > 0 && !shelfQuery().trim() ? (
          <View style={{ gap: 12 }}>
            <View class="flex-row items-center" style={{ gap: 6 }}>
              <Icon icon={IconBookOpen} size={15} tint={colors.primary} />
              <Text
                class="text-foreground"
                style={{ fontSize: 14, fontWeight: 600 }}
              >
                继续阅读
              </Text>
            </View>
            <View class="flex-row" style={{ gap: isDesktop() ? 12 : 10, flexWrap: "wrap" }}>
              {recentDocs().map((entry) => {
                const crumb = bookCrumb(entry.path);
                return (
                  <Pressable
                    testID={`recent-doc-${entry.path}`}
                    onPress={() => void openDocument(entry.path)}
                    scale={0.99}
                    class={
                      isDesktop()
                        ? "rounded-xl bg-card border border-border p-4 justify-between hover:bg-accent hover:border-foreground/20"
                        : "w-full rounded-xl bg-card border border-border px-3.5 py-3 justify-between"
                    }
                    style={{ width: isDesktop() ? 248 : "100%", gap: isDesktop() ? 8 : 5 }}
                  >
                    <Text
                      class="w-full text-foreground"
                      style={{
                        fontSize: 14,
                        fontWeight: 600,
                        numberOfLines: isDesktop() ? 2 : 1,
                        textOverflow: "ellipsis",
                      }}
                    >
                      {crumb.fileName}
                    </Text>
                    <Text
                      class="w-full text-muted-foreground"
                      style={{
                        fontSize: 12,
                        numberOfLines: 1,
                        textOverflow: "ellipsis",
                      }}
                    >
                      {`${crumb.bookName ? `${crumb.bookName} · ` : ""}${progressText(entry)} · ${formatRelativeTime(entry.updatedAt)}`}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <Separator />
          </View>
        ) : null}

        <View style={{ gap: 12 }}>
          <Text
            class="text-foreground"
            style={{ fontSize: 14, fontWeight: 600 }}
          >
            全部书库
          </Text>

          {libraryLoading() && shelfBooks().length === 0 ? (
            <View
              class="py-12 items-center justify-center"
              style={{ gap: 10 }}
            >
              <Spinner tint={colors.primary} />
              <Text class="text-muted-foreground" style={{ fontSize: 13 }}>
                正在加载书库…
              </Text>
            </View>
          ) : shelfBooks().length === 0 ? (
            <Card testID="shelf-empty">
              <Empty>
                <EmptyHeader>
                  <EmptyMedia variant="icon" icon={IconBookOpen} />
                  <EmptyTitle>
                    {shelfQuery().trim() ? "没有匹配的文档" : "书架还是空的"}
                  </EmptyTitle>
                  <EmptyDescription>
                    {shelfQuery().trim()
                      ? "试试更换关键词，或清空搜索查看全部书籍。"
                      : "点击右上角「上传文件」添加文档，或前往「剪藏」页收藏网页文章。"}
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            </Card>
          ) : (
            <View class="flex-row" style={{ gap: 12, flexWrap: "wrap" }}>
              {shelfBooks().map((book) => (
                <BookCard book={book} />
              ))}
            </View>
          )}
        </View>
      </View>
    </Scroll>
  );
}
