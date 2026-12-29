import { Scroll, signal, Text, View } from "nsh";
import { Button, Sheet } from "nsh/base";
import { SidebarTree } from "../components/SidebarTree";
import { authSession } from "../stores/authStore";
import {
  annotationsDrawerOpen,
  askOpen,
  isDesktop,
  navigateBackFromReader,
  settingsOpen,
  sidebarOpen,
  tocOpen,
} from "../stores/navStore";
import {
  currentDocPath,
  currentViewerKind,
  docError,
  docFromOfflineCache,
  docJumpTargetAnchor,
  docLoading,
  docParsedMd,
  flushPendingProgress,
  openDocument,
} from "../stores/readerStore";
import { bookCrumb } from "../utils/bookshelf";
import { ImageReader } from "../viewers/ImageReader";
import { MdReader, type SelectionTrigger } from "../viewers/MdReader";
import { PlainTextReader } from "../viewers/PlainTextReader";

export interface ReaderScreenProps {
  /** M2 extension slots so ReaderScreen grows cleanly without rewrite. */
  renderTranslationBar?: () => unknown;
  renderTranslationSegment?: (segment: any) => unknown;
  shouldHideOriginal?: (segment: any) => boolean;
  annotationsByAnchor?: () => Record<string, any[]>;
  onTextSelection?: (sel: SelectionTrigger) => void;
  onAskImage?: (assetKey: string, dataUri: string | null) => void;
  onAskMermaid?: (source: string, hash: string) => void;
  renderPdfViewer?: () => unknown;
  renderOverlays?: () => unknown;
}

function TocContent(props: { onJump?: () => void }) {
  const toc = () => docParsedMd()?.toc ?? [];
  return (
    <Scroll class="flex-1" contentStyle={{ padding: 14, gap: 4 }}>
      <Text
        class="text-muted-foreground pb-2"
        style={{ fontSize: 11, fontWeight: 600 }}
      >
        本文大纲
      </Text>
      {toc().length === 0 ? (
        <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
          当前文档无标题大纲
        </Text>
      ) : (
        toc().map((item) => (
          <Button
            testID={`toc-item-${item.id}`}
            onPress={() => {
              docJumpTargetAnchor.set(item.anchor);
              props.onJump?.();
            }}
            class="w-full py-1.5 px-2 rounded-md hover:bg-secondary"
            style={{
              paddingLeft: Math.max(0, item.level - 1) * 12 + 8,
              alignItems: "flex-start",
            }}
          >
            <Text class="text-foreground" style={{ fontSize: 13 }}>
              {item.text}
            </Text>
          </Button>
        ))
      )}
    </Scroll>
  );
}

export function ReaderScreen(props: ReaderScreenProps) {
  const mobileTreeOpen = signal(false);
  const crumb = () => bookCrumb(currentDocPath());

  const handleBack = () => {
    void flushPendingProgress();
    navigateBackFromReader();
  };

  return (
    <View testID="reader-screen" class="flex-1 bg-background">
      {/* Top Reader Toolbar */}
      <View
        class="flex-row items-center justify-between bg-card border-b border-border px-3 py-2.5"
        style={{ gap: 8 }}
      >
        <View class="flex-row items-center flex-1" style={{ gap: 8 }}>
          <Button
            testID="btn-reader-back"
            onPress={handleBack}
            class="px-2.5 py-1.5 rounded-lg bg-secondary border border-border"
          >
            <Text class="text-foreground" style={{ fontSize: 12, fontWeight: 600 }}>
              ← 书架
            </Text>
          </Button>

          <Button
            testID="btn-toggle-sidebar"
            onPress={() => {
              if (isDesktop()) sidebarOpen.update((v) => !v);
              else mobileTreeOpen.update((v) => !v);
            }}
            class="px-2.5 py-1.5 rounded-lg bg-secondary border border-border"
          >
            <Text class="text-foreground" style={{ fontSize: 12 }}>
              目录
            </Text>
          </Button>

          <View class="flex-1" style={{ gap: 1 }}>
            <Text
              testID="reader-title"
              class="text-foreground"
              style={{ fontSize: 14, fontWeight: 700 }}
            >
              {crumb().fileName || "未命名文档"}
            </Text>
            {crumb().bookName ? (
              <Text class="text-muted-foreground" style={{ fontSize: 11 }}>
                {docFromOfflineCache()
                  ? `${crumb().bookName} · 离线缓存`
                  : crumb().bookName}
              </Text>
            ) : docFromOfflineCache() ? (
              <Text class="text-muted-foreground" style={{ fontSize: 11 }}>
                离线缓存
              </Text>
            ) : null}
          </View>
        </View>

        <View class="flex-row items-center" style={{ gap: 6 }}>
          {currentViewerKind() === "markdown" ? (
            <Button
              testID="btn-toggle-toc"
              selected={tocOpen()}
              onPress={() => tocOpen.update((v) => !v)}
              class={
                tocOpen()
                  ? "px-2.5 py-1.5 rounded-lg bg-accent border border-primary"
                  : "px-2.5 py-1.5 rounded-lg bg-secondary border border-border"
              }
            >
              <Text class="text-foreground" style={{ fontSize: 12 }}>
                大纲
              </Text>
            </Button>
          ) : null}

          <Button
            testID="btn-toggle-annotations"
            selected={annotationsDrawerOpen()}
            onPress={() => annotationsDrawerOpen.update((v) => !v)}
            class={
              annotationsDrawerOpen()
                ? "px-2.5 py-1.5 rounded-lg bg-accent border border-primary"
                : "px-2.5 py-1.5 rounded-lg bg-secondary border border-border"
            }
          >
            <Text class="text-foreground" style={{ fontSize: 12 }}>
              摘录
            </Text>
          </Button>

          {authSession()?.features.ai && !authSession()?.readOnly ? (
            <Button
              testID="btn-toggle-ask"
              selected={askOpen()}
              onPress={() => askOpen.update((v) => !v)}
              class={
                askOpen()
                  ? "px-2.5 py-1.5 rounded-lg bg-primary"
                  : "px-2.5 py-1.5 rounded-lg bg-secondary border border-border"
              }
            >
              <Text
                class={
                  askOpen() ? "text-primary-foreground" : "text-foreground"
                }
                style={{ fontSize: 12, fontWeight: 600 }}
              >
                AI 伴读
              </Text>
            </Button>
          ) : null}

          <Button
            testID="btn-reader-settings"
            onPress={() => settingsOpen.set(true)}
            class="px-2.5 py-1.5 rounded-lg bg-secondary border border-border"
          >
            <Text class="text-foreground" style={{ fontSize: 12 }}>
              设置
            </Text>
          </Button>
        </View>
      </View>

      {/* Optional M2 Bilingual Translation Bar */}
      {currentViewerKind() === "markdown" && props.renderTranslationBar
        ? (props.renderTranslationBar() as any)
        : null}

      {/* Main Three-Pane (Desktop) or Single-Pane (Mobile) Area */}
      <View class="flex-1 flex-row">
        {isDesktop() && sidebarOpen() ? (
          <View
            testID="desktop-sidebar"
            class="bg-sidebar border-r border-border"
            style={{ width: 268 }}
          >
            <SidebarTree />
          </View>
        ) : null}

        <View class="flex-1">
          {docLoading() ? (
            <View class="flex-1 items-center justify-center p-8">
              <Text class="text-muted-foreground" style={{ fontSize: 14 }}>
                正在加载文档…
              </Text>
            </View>
          ) : docError() ? (
            <View
              testID="reader-error"
              class="flex-1 items-center justify-center p-8"
              style={{ gap: 12 }}
            >
              <Text class="text-destructive" style={{ fontSize: 14 }}>
                {docError()}
              </Text>
              {currentDocPath() ? (
                <Button
                  onPress={() => void openDocument(currentDocPath()!)}
                  class="px-4 py-2 rounded-lg bg-primary"
                >
                  <Text class="text-primary-foreground" style={{ fontSize: 13 }}>
                    重试加载
                  </Text>
                </Button>
              ) : null}
            </View>
          ) : currentViewerKind() === "markdown" ? (
            <MdReader
              renderTranslation={props.renderTranslationSegment}
              shouldHideOriginal={props.shouldHideOriginal}
              annotationsByAnchor={props.annotationsByAnchor}
              onSelection={props.onTextSelection}
              onAskImage={props.onAskImage}
              onAskMermaid={props.onAskMermaid}
            />
          ) : currentViewerKind() === "text" ? (
            <PlainTextReader
              onTextSelected={(sel) => props.onTextSelection?.(sel)}
            />
          ) : currentViewerKind() === "image" ? (
            <ImageReader />
          ) : currentViewerKind() === "pdf" ? (
            props.renderPdfViewer ? (
              (props.renderPdfViewer() as any)
            ) : (
              <View class="flex-1 items-center justify-center p-8">
                <Text class="text-muted-foreground" style={{ fontSize: 14 }}>
                  PDF 原生引擎正在准备中…
                </Text>
              </View>
            )
          ) : (
            <View
              testID="unsupported-viewer"
              class="flex-1 items-center justify-center p-8"
              style={{ gap: 6 }}
            >
              <Text
                class="text-foreground"
                style={{ fontSize: 16, fontWeight: 700 }}
              >
                暂不支持在线预览此文件格式
              </Text>
              <Text class="text-muted-foreground" style={{ fontSize: 13 }}>
                {currentDocPath() ?? ""}
              </Text>
            </View>
          )}
        </View>

        {isDesktop() && tocOpen() && currentViewerKind() === "markdown" ? (
          <View
            testID="desktop-toc"
            class="bg-sidebar border-l border-border"
            style={{ width: 220 }}
          >
            <TocContent />
          </View>
        ) : null}
      </View>

      {/* Mobile Sidebar Drawer */}
      <Sheet
        open={!isDesktop() && mobileTreeOpen()}
        side="left"
        accessibilityLabel="书库目录"
        onOpenChange={(e) => mobileTreeOpen.set(e.open)}
        backdropStyle={{ backgroundColor: "rgba(0,0,0,0.36)" }}
        popupClass="bg-sidebar border-r border-border"
        popupStyle={{ width: 280, maxWidth: "85%", height: "100%" }}
      >
        <SidebarTree onSelectFile={() => mobileTreeOpen.set(false)} />
      </Sheet>

      {/* Mobile TOC Sheet */}
      <Sheet
        open={!isDesktop() && tocOpen() && currentViewerKind() === "markdown"}
        side="bottom"
        accessibilityLabel="本文大纲"
        onOpenChange={(e) => tocOpen.set(e.open)}
        backdropStyle={{ backgroundColor: "rgba(0,0,0,0.36)" }}
        popupClass="bg-card border-t border-border rounded-t-2xl"
        popupStyle={{ maxHeight: "65%" }}
      >
        <TocContent onJump={() => tocOpen.set(false)} />
      </Sheet>

      {props.renderOverlays ? (props.renderOverlays() as any) : null}
    </View>
  );
}
