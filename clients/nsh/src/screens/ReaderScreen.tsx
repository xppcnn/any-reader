import { Scroll, signal, Text, View } from "nsh";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  IconButton,
  Pressable,
  Separator,
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  Spinner,
} from "shadcn-nsh";
import { colors } from "shadcn-nsh/theme";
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
  translationBarOpen,
} from "../stores/navStore";
import { translationMode } from "../stores/translationStore";
import {
  currentDocPath,
  currentViewerKind,
  docError,
  docFromOfflineCache,
  docLoading,
  docParsedMd,
  flushPendingProgress,
  openDocument,
  requestDocJump,
} from "../stores/readerStore";
import {
  IconAlertCircle,
  IconArrowLeft,
  IconFileText,
  IconHighlighter,
  IconLanguages,
  IconListTree,
  IconPanelLeft,
  IconRefreshCw,
  IconSettings,
  IconSparkles,
} from "../ui/icons";
import { bookCrumb } from "../utils/bookshelf";
import { ImageReader } from "../viewers/ImageReader";
import { MdReader, type SelectionTrigger } from "../viewers/MdReader";
import { PlainTextReader } from "../viewers/PlainTextReader";

export interface ReaderScreenProps {
  renderTranslationBar?: () => unknown;
  renderTranslationSegment?: (segment: any) => unknown;
  shouldHideOriginal?: (segment: any) => boolean;
  annotationsByAnchor?: () => Record<string, any[]>;
  onTextSelection?: (sel: SelectionTrigger | null) => void;
  onTextSelectionCleared?: () => void;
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
          <Pressable
            testID={`toc-item-${item.id}`}
            onPress={() => {
              requestDocJump({ anchor: item.anchor });
              props.onJump?.();
            }}
            class="w-full py-1.5 px-2 rounded-md"
            style={{
              paddingLeft: Math.max(0, item.level - 1) * 12 + 8,
              alignItems: "flex-start",
            }}
          >
            <Text
              class="text-foreground w-full"
              style={{
                fontSize: 13,
                minWidth: 0,
                numberOfLines: 1,
                textOverflow: "ellipsis",
              }}
            >
              {item.text}
            </Text>
          </Pressable>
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
        class="flex-row items-center justify-between bg-card border-b border-border px-2.5 py-2"
        style={{ gap: 6 }}
      >
        <View
          class="flex-row items-center flex-1"
          style={{ gap: isDesktop() ? 6 : 2, minWidth: 0 }}
        >
          {isDesktop() ? (
            <Button
              testID="btn-reader-back"
              variant="ghost"
              size="sm"
              icon={IconArrowLeft}
              onPress={handleBack}
            >
              书架
            </Button>
          ) : (
            <IconButton
              testID="btn-reader-back"
              accessibilityLabel="返回书架"
              variant="ghost"
              size="sm"
              icon={IconArrowLeft}
              onPress={handleBack}
            />
          )}

          {isDesktop() ? (
            <Button
              testID="btn-toggle-sidebar"
              variant={sidebarOpen() ? "secondary" : "ghost"}
              size="sm"
              icon={IconPanelLeft}
              onPress={() => sidebarOpen.update((v) => !v)}
            >
              目录
            </Button>
          ) : (
            <IconButton
              testID="btn-toggle-sidebar"
              accessibilityLabel="打开目录"
              variant={mobileTreeOpen() ? "secondary" : "ghost"}
              size="sm"
              icon={IconPanelLeft}
              onPress={() => mobileTreeOpen.update((v) => !v)}
            />
          )}

          {isDesktop() ? (
            <Separator orientation="vertical" style={{ height: 18 }} />
          ) : null}

          <View
            class="flex-1 flex-row items-center"
            style={{ gap: 6, minWidth: 0 }}
          >
            <View class="flex-1" style={{ minWidth: 0 }}>
              <Text
                testID="reader-title"
                class="text-foreground"
                style={{
                  fontSize: 14,
                  fontWeight: 600,
                  minWidth: 0,
                  numberOfLines: 1,
                  textOverflow: "ellipsis",
                }}
              >
                {crumb().fileName || "未命名文档"}
              </Text>
              {crumb().bookName ? (
                <Text
                  class="text-muted-foreground"
                  style={{
                    fontSize: 11,
                    minWidth: 0,
                    numberOfLines: 1,
                    textOverflow: "ellipsis",
                  }}
                >
                  {crumb().bookName}
                </Text>
              ) : null}
            </View>
            {isDesktop() && docFromOfflineCache() ? (
              <Badge size="sm" tone="info">
                离线缓存
              </Badge>
            ) : null}
          </View>
        </View>

        <View
          class="flex-row items-center"
          style={{ gap: isDesktop() ? 6 : 2 }}
        >
          {currentViewerKind() === "markdown" &&
          (docParsedMd()?.segments.length ?? 0) > 0 ? (
            isDesktop() ? (
              <Button
                testID="btn-toggle-translate"
                variant={
                  translationBarOpen() || translationMode() !== "original"
                    ? "secondary"
                    : "ghost"
                }
                size="sm"
                icon={IconLanguages}
                onPress={() => translationBarOpen.update((v) => !v)}
              >
                翻译
              </Button>
            ) : (
              <IconButton
                testID="btn-toggle-translate"
                accessibilityLabel="翻译控制条"
                variant={
                  translationBarOpen() || translationMode() !== "original"
                    ? "secondary"
                    : "ghost"
                }
                size="sm"
                icon={IconLanguages}
                onPress={() => translationBarOpen.update((v) => !v)}
              />
            )
          ) : null}

          {currentViewerKind() === "markdown" ? (
            isDesktop() ? (
              <Button
                testID="btn-toggle-toc"
                variant={tocOpen() ? "secondary" : "ghost"}
                size="sm"
                icon={IconListTree}
                onPress={() => tocOpen.update((v) => !v)}
              >
                大纲
              </Button>
            ) : (
              <IconButton
                testID="btn-toggle-toc"
                accessibilityLabel="本文大纲"
                variant={tocOpen() ? "secondary" : "ghost"}
                size="sm"
                icon={IconListTree}
                onPress={() => tocOpen.update((v) => !v)}
              />
            )
          ) : null}

          {isDesktop() ? (
            <Button
              testID="btn-toggle-annotations"
              variant={annotationsDrawerOpen() ? "secondary" : "ghost"}
              size="sm"
              icon={IconHighlighter}
              onPress={() => annotationsDrawerOpen.update((v) => !v)}
            >
              摘录
            </Button>
          ) : (
            <IconButton
              testID="btn-toggle-annotations"
              accessibilityLabel="本文摘录"
              variant={annotationsDrawerOpen() ? "secondary" : "ghost"}
              size="sm"
              icon={IconHighlighter}
              onPress={() => annotationsDrawerOpen.update((v) => !v)}
            />
          )}

          {authSession()?.features.ai && !authSession()?.readOnly ? (
            isDesktop() ? (
              <Button
                testID="btn-toggle-ask"
                variant={askOpen() ? "default" : "outline"}
                size="sm"
                icon={IconSparkles}
                onPress={() => askOpen.update((v) => !v)}
              >
                AI 伴读
              </Button>
            ) : (
              <IconButton
                testID="btn-toggle-ask"
                accessibilityLabel="AI 伴读"
                variant={askOpen() ? "secondary" : "ghost"}
                size="sm"
                icon={IconSparkles}
                onPress={() => askOpen.update((v) => !v)}
              />
            )
          ) : null}

          {isDesktop() ? (
            <Button
              testID="btn-reader-settings"
              variant="ghost"
              size="sm"
              icon={IconSettings}
              onPress={() => settingsOpen.set(true)}
            >
              设置
            </Button>
          ) : (
            <IconButton
              testID="btn-reader-settings"
              accessibilityLabel="阅读设置"
              variant="ghost"
              size="sm"
              icon={IconSettings}
              onPress={() => settingsOpen.set(true)}
            />
          )}
        </View>
      </View>

      {/* Bilingual Translation Bar (collapsed by default, toggled via 翻译 button) */}
      {currentViewerKind() === "markdown" &&
      translationBarOpen() &&
      props.renderTranslationBar
        ? (props.renderTranslationBar() as any)
        : null}

      {/* Main Three-Pane (Desktop) or Single-Pane (Mobile) */}
      <View class="flex-1 flex-row">
        {isDesktop() && sidebarOpen() ? (
          <View
            testID="desktop-sidebar"
            class="bg-muted border-r border-border"
            style={{ width: 268 }}
          >
            <SidebarTree />
          </View>
        ) : null}

        <View class="flex-1">
          {docLoading() ? (
            <View
              class="flex-1 items-center justify-center p-8"
              style={{ gap: 10 }}
            >
              <Spinner tint={colors.primary} />
              <Text class="text-muted-foreground" style={{ fontSize: 13 }}>
                正在加载文档…
              </Text>
            </View>
          ) : docError() ? (
            <View
              testID="reader-error"
              class="flex-1 items-center justify-center p-8"
              style={{ gap: 14 }}
            >
              <View style={{ width: "100%", maxWidth: 420 }}>
                <Alert variant="destructive" icon={IconAlertCircle}>
                  <AlertDescription>{docError()}</AlertDescription>
                </Alert>
              </View>
              {currentDocPath() ? (
                <Button
                  icon={IconRefreshCw}
                  onPress={() => void openDocument(currentDocPath()!)}
                >
                  重试加载
                </Button>
              ) : null}
            </View>
          ) : currentViewerKind() === "markdown" ? (
            <MdReader
              renderTranslation={props.renderTranslationSegment}
              shouldHideOriginal={props.shouldHideOriginal}
              annotationsByAnchor={props.annotationsByAnchor}
              onSelection={props.onTextSelection}
              onSelectionCleared={props.onTextSelectionCleared}
              onAskImage={props.onAskImage}
              onAskMermaid={props.onAskMermaid}
            />
          ) : currentViewerKind() === "text" ? (
            <PlainTextReader
              onTextSelected={(sel) => props.onTextSelection?.(sel)}
              onSelectionCleared={props.onTextSelectionCleared}
            />
          ) : currentViewerKind() === "image" ? (
            <ImageReader />
          ) : currentViewerKind() === "pdf" ? (
            props.renderPdfViewer ? (
              (props.renderPdfViewer() as any)
            ) : (
              <View class="flex-1 items-center justify-center p-8">
                <Spinner tint={colors.primary} />
              </View>
            )
          ) : (
            <Empty testID="unsupported-viewer">
              <EmptyHeader>
                <EmptyMedia variant="icon" icon={IconFileText} />
                <EmptyTitle>暂不支持在线预览此文件格式</EmptyTitle>
                <EmptyDescription>{currentDocPath() ?? ""}</EmptyDescription>
              </EmptyHeader>
            </Empty>
          )}
        </View>

        {isDesktop() && tocOpen() && currentViewerKind() === "markdown" ? (
          <View
            testID="desktop-toc"
            class="bg-muted border-l border-border"
            style={{ width: 228 }}
          >
            <TocContent />
          </View>
        ) : null}
      </View>

      {/* Mobile Sidebar Drawer */}
      <Sheet
        open={!isDesktop() && mobileTreeOpen()}
        onOpenChange={(open) => mobileTreeOpen.set(open)}
      >
        <SheetContent side="left" accessibilityLabel="书库目录">
          <SheetHeader>
            <SheetTitle>书库目录</SheetTitle>
          </SheetHeader>
          <SidebarTree onSelectFile={() => mobileTreeOpen.set(false)} />
        </SheetContent>
      </Sheet>

      {/* Mobile TOC Sheet */}
      <Sheet
        open={!isDesktop() && tocOpen() && currentViewerKind() === "markdown"}
        onOpenChange={(open) => tocOpen.set(open)}
      >
        <SheetContent side="bottom" accessibilityLabel="本文大纲">
          <SheetHeader>
            <SheetTitle>本文大纲</SheetTitle>
          </SheetHeader>
          <TocContent onJump={() => tocOpen.set(false)} />
        </SheetContent>
      </Sheet>

      {props.renderOverlays ? (props.renderOverlays() as any) : null}
    </View>
  );
}
