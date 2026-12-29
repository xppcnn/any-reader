import { Scroll, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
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

  const kindBadge = () => {
    if (props.book.kind === "folder") return "书籍目录";
    const kind = viewerKindFor(props.book.path);
    if (kind === "pdf") return "PDF";
    if (kind === "markdown") return "Markdown";
    if (kind === "image") return "图片";
    if (kind === "text") return "纯文本";
    return "文件";
  };

  return (
    <Button
      testID={`book-card-${props.book.path}`}
      onPress={() => {
        void handleOpen();
      }}
      class="bg-card border border-border rounded-2xl p-4 active:opacity-85"
      style={{
        width: isDesktop() ? 240 : "100%",
        gap: 8,
        alignItems: "flex-start",
      }}
    >
      <View class="w-full flex-row items-center justify-between" style={{ gap: 8 }}>
        <View class="px-2 py-0.5 rounded-md bg-secondary">
          <Text class="text-muted-foreground" style={{ fontSize: 11 }}>
            {kindBadge()}
          </Text>
        </View>
        <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
          {props.book.kind === "folder" ? "📁" : "📄"}
        </Text>
      </View>
      <Text
        class="text-foreground"
        style={{ fontSize: 15, fontWeight: 700 }}
      >
        {props.book.title}
      </Text>
      <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
        {meta()}
      </Text>
    </Button>
  );
}

export function BookshelfScreen() {
  return (
    <Scroll
      testID="bookshelf-screen"
      class="flex-1 bg-background"
      contentStyle={{ padding: 20, alignItems: "center" }}
    >
      <View class="w-full" style={{ maxWidth: 1040, gap: 18 }}>
        <View
          class="flex-row items-center justify-between"
          style={{ gap: 10, flexWrap: "wrap" }}
        >
          <View style={{ gap: 2 }}>
            <Text
              class="text-foreground"
              style={{ fontSize: 22, fontWeight: 700 }}
            >
              我的书架
            </Text>
            <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
              {`${shelfBooks().length} 本书籍与文档`}
            </Text>
          </View>

          <View
            class="flex-row items-center"
            style={{ gap: 8, flexWrap: "wrap" }}
          >
            <Button
              testID="btn-sort-toggle"
              onPress={() =>
                shelfSort.update((m) => (m === "recent" ? "name" : "recent"))
              }
              class="px-3 py-1.5 rounded-lg bg-card border border-border"
            >
              <Text class="text-foreground" style={{ fontSize: 12 }}>
                {shelfSort() === "recent" ? "排序：最近阅读" : "排序：名称"}
              </Text>
            </Button>
            {!authSession()?.readOnly ? (
              <Button
                testID="btn-open-upload"
                onPress={() => uploadOpen.set(true)}
                class="px-3 py-1.5 rounded-lg bg-primary"
              >
                <Text
                  class="text-primary-foreground"
                  style={{ fontSize: 12, fontWeight: 600 }}
                >
                  上传文件
                </Text>
              </Button>
            ) : null}
            <Button
              testID="btn-refresh-shelf"
              onPress={() => void refreshLibrary()}
              class="px-3 py-1.5 rounded-lg bg-card border border-border"
            >
              <Text class="text-foreground" style={{ fontSize: 12 }}>
                {libraryLoading() ? "刷新中…" : "刷新"}
              </Text>
            </Button>
            <Button
              testID="btn-open-settings"
              onPress={() => settingsOpen.set(true)}
              class="px-3 py-1.5 rounded-lg bg-card border border-border"
            >
              <Text class="text-foreground" style={{ fontSize: 12 }}>
                设置
              </Text>
            </Button>
          </View>
        </View>

        <Input
          testID="shelf-search"
          value={shelfQuery()}
          placeholder="搜索书名或路径…"
          autoCapitalize="none"
          autoCorrect={false}
          onChange={(e) => shelfQuery.set(e.value)}
          class="w-full px-3.5 py-2.5 rounded-xl bg-card border border-border text-foreground"
          style={{ fontSize: 14 }}
        />

        {libraryError() ? (
          <View
            testID="shelf-error"
            class="rounded-xl bg-danger-soft border border-danger-border px-4 py-3"
          >
            <Text class="text-destructive" style={{ fontSize: 13 }}>
              {libraryError()}
            </Text>
          </View>
        ) : null}

        {recentDocs().length > 0 && !shelfQuery().trim() ? (
          <View style={{ gap: 10 }}>
            <Text
              class="text-foreground"
              style={{ fontSize: 14, fontWeight: 700 }}
            >
              继续阅读
            </Text>
            <View
              class="flex-row"
              style={{ gap: 10, flexWrap: "wrap" }}
            >
              {recentDocs().map((entry) => {
                const crumb = bookCrumb(entry.path);
                return (
                  <Button
                    testID={`recent-doc-${entry.path}`}
                    onPress={() => void openDocument(entry.path)}
                    class="bg-card border border-border rounded-xl px-4 py-3 active:opacity-85"
                    style={{
                      width: isDesktop() ? 240 : "100%",
                      gap: 4,
                      alignItems: "flex-start",
                    }}
                  >
                    <Text
                      class="text-foreground"
                      style={{ fontSize: 14, fontWeight: 600 }}
                    >
                      {crumb.fileName}
                    </Text>
                    <Text
                      class="text-muted-foreground"
                      style={{ fontSize: 12 }}
                    >
                      {`${crumb.bookName ? `${crumb.bookName} · ` : ""}${progressText(entry)} · ${formatRelativeTime(entry.updatedAt)}`}
                    </Text>
                  </Button>
                );
              })}
            </View>
          </View>
        ) : null}

        <View style={{ gap: 10 }}>
          <Text
            class="text-foreground"
            style={{ fontSize: 14, fontWeight: 700 }}
          >
            全部书库
          </Text>
          {libraryLoading() && shelfBooks().length === 0 ? (
            <View class="py-10 items-center">
              <Text class="text-muted-foreground" style={{ fontSize: 13 }}>
                正在加载书库…
              </Text>
            </View>
          ) : shelfBooks().length === 0 ? (
            <View
              testID="shelf-empty"
              class="rounded-2xl bg-card border border-border p-8 items-center"
              style={{ gap: 6 }}
            >
              <Text
                class="text-foreground"
                style={{ fontSize: 15, fontWeight: 600 }}
              >
                {shelfQuery().trim() ? "没有匹配的文档" : "书架还是空的"}
              </Text>
              <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
                {shelfQuery().trim()
                  ? "换个关键词试试"
                  : "点击右上角上传文档，或前往剪藏页收藏网页文章。"}
              </Text>
            </View>
          ) : (
            <View
              class="flex-row"
              style={{ gap: 12, flexWrap: "wrap" }}
            >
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
