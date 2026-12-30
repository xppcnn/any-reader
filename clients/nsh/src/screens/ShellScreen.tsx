import { Text, View } from "nsh";
import {
  Badge,
  Button,
  Icon,
  SegmentedControl,
  SegmentedControlItem,
  Separator,
} from "shadcn-nsh";
import { colors } from "shadcn-nsh/theme";
import { AnnotationsDrawer } from "../components/AnnotationsDrawer";
import { AskSheet } from "../components/AskSheet";
import { SelectionToolbar } from "../components/SelectionToolbar";
import { SettingsSheet } from "../components/SettingsSheet";
import {
  TranslationBar,
  TranslationSegmentView,
} from "../components/TranslationBar";
import { UploadSheet } from "../components/UploadSheet";
import {
  docAnnotationsByAnchor,
  pendingSelection,
  resetAnnotationsState,
} from "../stores/annotationsStore";
import { openAskWithContext, resetAskState } from "../stores/askStore";
import { authBusy, authSession, logout } from "../stores/authStore";
import { resetClipsState } from "../stores/clipsStore";
import { refreshLibrary, resetLibraryState } from "../stores/libraryStore";
import {
  activeRoute,
  isDesktop,
  navigateToTab,
  type PrimaryTab,
} from "../stores/navStore";
import { resetReaderState } from "../stores/readerStore";
import {
  resetTranslationState,
  translationMode,
  translationsByHash,
} from "../stores/translationStore";
import {
  applyPackageUpdate,
  availablePackage,
  availableShellUpdate,
  updateBannerDismissed,
  updaterStatus,
} from "../stores/updaterStore";
import {
  IconBookOpen,
  IconHighlighter,
  IconLibrary,
  IconLink,
  IconLogOut,
  IconSparkles,
  IconX,
} from "../ui/icons";
import { PdfNativeReader } from "../viewers/PdfNativeReader";
import { AnnotationsScreen } from "./AnnotationsScreen";
import { BookshelfScreen } from "./BookshelfScreen";
import { ClipsLibraryScreen } from "./ClipsLibraryScreen";
import { ReaderScreen } from "./ReaderScreen";

export function ShellScreen() {
  void refreshLibrary();

  const handleLogout = async () => {
    resetReaderState();
    resetLibraryState();
    resetTranslationState();
    resetAnnotationsState();
    resetAskState();
    resetClipsState();
    await logout();
  };

  return (
    <View testID="workspace-shell" class="flex-1 bg-background">
      {authSession()?.readOnly ? (
        <View
          testID="readonly-banner"
          class="bg-accent border-b border-border px-4 py-2 flex-row items-center justify-between"
        >
          <Text
            class="text-primary"
            style={{ fontSize: 12, fontWeight: 600 }}
          >
            只读模式（read 令牌）：仅可浏览与阅读，写入、同步与上传已自动禁用
          </Text>
        </View>
      ) : null}

      {!updateBannerDismissed() &&
      (updaterStatus() === "package_available" ||
        updaterStatus() === "shell_available") ? (
        <View
          testID="ota-update-banner"
          class="bg-accent border-b border-border px-4 py-2 flex-row items-center justify-between"
          style={{ gap: 8 }}
        >
          <View class="flex-row items-center flex-1" style={{ gap: 6, minWidth: 0 }}>
            <Icon icon={IconSparkles} size={14} tint={colors.primary} />
            <Text
              class="text-foreground flex-1"
              style={{
                fontSize: 12,
                fontWeight: 500,
                minWidth: 0,
                numberOfLines: 1,
                textOverflow: "ellipsis",
              }}
            >
              {updaterStatus() === "package_available" && availablePackage()
                ? `发现新热更包 v${availablePackage()!.version} (build ${availablePackage()!.build})`
                : `发现新版安装包 v${availableShellUpdate()?.version ?? ""}`}
            </Text>
          </View>
          <View class="flex-row items-center" style={{ gap: 4 }}>
            {updaterStatus() === "package_available" ? (
              <Button
                size="sm"
                onPress={() => void applyPackageUpdate()}
              >
                立即热更
              </Button>
            ) : null}
            <Button
              variant="ghost"
              size="sm"
              icon={IconX}
              onPress={() => updateBannerDismissed.set(true)}
            />
          </View>
        </View>
      ) : null}

      {activeRoute() !== "reader" ? (
        <View
          testID="session-card"
          class="flex-row items-center justify-between bg-card border-b border-border px-4 py-2.5"
          style={{ gap: 12 }}
        >
          <View class="flex-row items-center" style={{ gap: 14 }}>
            <View class="flex-row items-center" style={{ gap: 8 }}>
              <Icon icon={IconBookOpen} size={18} tint={colors.primary} />
              <Text
                class="text-foreground"
                style={{ fontSize: 16, fontWeight: 700 }}
              >
                Any Reader
              </Text>
            </View>

            {isDesktop() ? (
              <SegmentedControl
                size="sm"
                value={activeRoute()}
                onValueChange={(next) => {
                  if (
                    next === "bookshelf" ||
                    next === "clips" ||
                    next === "annotations"
                  ) {
                    navigateToTab(next as PrimaryTab);
                  }
                }}
              >
                <SegmentedControlItem
                  testID="tab-bookshelf"
                  value="bookshelf"
                  icon={IconLibrary}
                >
                  书架
                </SegmentedControlItem>
                <SegmentedControlItem
                  testID="tab-clips"
                  value="clips"
                  icon={IconLink}
                >
                  剪藏
                </SegmentedControlItem>
                <SegmentedControlItem
                  testID="tab-annotations"
                  value="annotations"
                  icon={IconHighlighter}
                >
                  摘录
                </SegmentedControlItem>
              </SegmentedControl>
            ) : null}
          </View>

          <View class="flex-row items-center" style={{ gap: 8 }}>
            <Badge size="sm" tone="neutral">
              {authSession()?.username ?? "owner"}
            </Badge>
            <Button
              testID="btn-logout"
              variant="outline"
              size="sm"
              icon={IconLogOut}
              pending={authBusy()}
              onPress={() => void handleLogout()}
            >
              退出登录
            </Button>
          </View>
        </View>
      ) : null}

      <View class="flex-1">
        {activeRoute() === "reader" ? (
          <ReaderScreen
            renderTranslationBar={() => <TranslationBar />}
            renderTranslationSegment={(seg) => (
              <TranslationSegmentView segment={seg} />
            )}
            shouldHideOriginal={(seg) =>
              translationMode() === "translated" &&
              Boolean(translationsByHash()[seg.hash])
            }
            annotationsByAnchor={() => docAnnotationsByAnchor()}
            onTextSelection={(sel) => pendingSelection.set(sel)}
            onAskImage={(assetKey, dataUri) =>
              openAskWithContext({
                targetType: "image",
                assetKey,
                imageKey: assetKey.startsWith("http") ? undefined : assetKey,
                imageDataUrl: dataUri ?? undefined,
              })
            }
            onAskMermaid={(source, hash) =>
              openAskWithContext({
                targetType: "mermaid",
                assetKey: hash,
                mermaidSource: source,
              })
            }
            renderPdfViewer={() => (
              <PdfNativeReader
                onSelection={(sel) => pendingSelection.set(sel)}
                onAskPdfPage={(pageNum, jpegDataUrl) =>
                  openAskWithContext({
                    targetType: "pdf_page",
                    blockAnchor: `page-${pageNum}`,
                    assetKey: `page-${pageNum}`,
                    imageDataUrl: jpegDataUrl,
                  })
                }
              />
            )}
            renderOverlays={() => (
              <View>
                <SelectionToolbar
                  onAskSelection={(sel) =>
                    openAskWithContext({
                      targetType: "text",
                      quote: sel.text,
                      surroundingText: sel.fullText,
                      blockAnchor: sel.blockAnchor,
                      startOffset: sel.startOffset,
                      endOffset: sel.endOffset,
                    })
                  }
                />
                <AnnotationsDrawer />
                <AskSheet />
              </View>
            )}
          />
        ) : activeRoute() === "clips" ? (
          <ClipsLibraryScreen />
        ) : activeRoute() === "annotations" ? (
          <AnnotationsScreen />
        ) : (
          <BookshelfScreen />
        )}
      </View>

      {!isDesktop() && activeRoute() !== "reader" ? (
        <View>
          <Separator />
          <View
            testID="mobile-tabbar"
            class="bg-card px-3 py-2"
          >
            <SegmentedControl
              fill={true}
              size="sm"
              value={activeRoute()}
              onValueChange={(next) => {
                if (
                  next === "bookshelf" ||
                  next === "clips" ||
                  next === "annotations"
                ) {
                  navigateToTab(next as PrimaryTab);
                }
              }}
            >
              <SegmentedControlItem
                testID="tab-bookshelf"
                value="bookshelf"
                icon={IconLibrary}
              >
                书架
              </SegmentedControlItem>
              <SegmentedControlItem
                testID="tab-clips"
                value="clips"
                icon={IconLink}
              >
                剪藏
              </SegmentedControlItem>
              <SegmentedControlItem
                testID="tab-annotations"
                value="annotations"
                icon={IconHighlighter}
              >
                摘录
              </SegmentedControlItem>
            </SegmentedControl>
          </View>
        </View>
      ) : null}

      <SettingsSheet />
      <UploadSheet />
    </View>
  );
}
