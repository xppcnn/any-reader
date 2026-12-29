import { Text, View } from "nsh";
import { Button } from "nsh/base";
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
import { PdfNativeReader } from "../viewers/PdfNativeReader";
import { AnnotationsScreen } from "./AnnotationsScreen";
import { BookshelfScreen } from "./BookshelfScreen";
import { ClipsLibraryScreen } from "./ClipsLibraryScreen";
import { ReaderScreen } from "./ReaderScreen";

const TABS: readonly { id: PrimaryTab; label: string; testID: string }[] = [
  { id: "bookshelf", label: "书架", testID: "tab-bookshelf" },
  { id: "clips", label: "剪藏", testID: "tab-clips" },
  { id: "annotations", label: "摘录", testID: "tab-annotations" },
];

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
            class="text-accent-foreground"
            style={{ fontSize: 12, fontWeight: 600 }}
          >
            只读模式（read 令牌）：仅可浏览与阅读，写入/同步/上传已自动禁用
          </Text>
        </View>
      ) : null}

      {activeRoute() !== "reader" ? (
        <View
          testID="session-card"
          class="flex-row items-center justify-between bg-card border-b border-border px-4 py-2.5"
          style={{ gap: 12 }}
        >
          <View class="flex-row items-center" style={{ gap: 14 }}>
            <Text
              class="text-foreground"
              style={{ fontSize: 17, fontWeight: 700 }}
            >
              Any Reader
            </Text>
            {isDesktop() ? (
              <View class="flex-row items-center" style={{ gap: 4 }}>
                {TABS.map((tab) => (
                  <Button
                    testID={tab.testID}
                    selected={activeRoute() === tab.id}
                    onPress={() => navigateToTab(tab.id)}
                    class={
                      activeRoute() === tab.id
                        ? "px-3 py-1.5 rounded-lg bg-accent"
                        : "px-3 py-1.5 rounded-lg"
                    }
                  >
                    <Text
                      class={
                        activeRoute() === tab.id
                          ? "text-accent-foreground"
                          : "text-muted-foreground"
                      }
                      style={{
                        fontSize: 13,
                        fontWeight: activeRoute() === tab.id ? 600 : 400,
                      }}
                    >
                      {tab.label}
                    </Text>
                  </Button>
                ))}
              </View>
            ) : null}
          </View>

          <View class="flex-row items-center" style={{ gap: 8 }}>
            <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
              {authSession()?.username ?? ""}
            </Text>
            <Button
              testID="btn-logout"
              disabled={authBusy()}
              onPress={() => void handleLogout()}
              class="px-3 py-1.5 rounded-lg bg-secondary border border-border"
            >
              <Text class="text-foreground" style={{ fontSize: 12 }}>
                退出登录
              </Text>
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
        <View
          testID="mobile-tabbar"
          class="flex-row items-center justify-around bg-card border-t border-border py-2 px-2"
        >
          {TABS.map((tab) => (
            <Button
              testID={tab.testID}
              selected={activeRoute() === tab.id}
              onPress={() => navigateToTab(tab.id)}
              class={
                activeRoute() === tab.id
                  ? "flex-1 items-center py-1.5 rounded-lg bg-accent"
                  : "flex-1 items-center py-1.5 rounded-lg"
              }
            >
              <Text
                class={
                  activeRoute() === tab.id
                    ? "text-accent-foreground"
                    : "text-muted-foreground"
                }
                style={{
                  fontSize: 13,
                  fontWeight: activeRoute() === tab.id ? 600 : 400,
                }}
              >
                {tab.label}
              </Text>
            </Button>
          ))}
        </View>
      ) : null}

      <SettingsSheet />
      <UploadSheet />
    </View>
  );
}
