import { Text, View } from "nsh";
import { NavPage, NavStack, Tab, Tabs } from "nsh/base";
import {
  BackHandler,
  Haptics,
  Icon as MobileTabIcon,
  isAvailable as isNativeTabBarAvailable,
  TabBar,
} from "nsh/mobile";
import {
  Badge,
  Button,
  Icon,
  IconButton,
  type IconNode,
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
  resetAnnotationsState,
  scheduleClearPendingSelection,
  setPendingSelectionImmediate,
} from "../stores/annotationsStore";
import { openAskWithContext, resetAskState } from "../stores/askStore";
import { authBusy, authSession, logout } from "../stores/authStore";
import { resetClipsState } from "../stores/clipsStore";
import { refreshLibrary, resetLibraryState } from "../stores/libraryStore";
import {
  activeRoute,
  isDesktop,
  lastPrimaryTab,
  navigateToTab,
  navStack,
  resetNavState,
  settingsOpen,
  syncReaderPopped,
  syncStackRoutes,
  type PrimaryTab,
} from "../stores/navStore";
import {
  flushPendingProgress,
  resetReaderState,
} from "../stores/readerStore";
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
  iconNodeToSvg,
  IconSettings,
  IconSparkles,
  IconX,
} from "../ui/icons";
import { PdfNativeReader } from "../viewers/PdfNativeReader";
import { AnnotationsScreen } from "./AnnotationsScreen";
import { BookshelfScreen } from "./BookshelfScreen";
import { ClipsLibraryScreen } from "./ClipsLibraryScreen";
import { ReaderScreen } from "./ReaderScreen";

interface MobileTabSpec {
  id: PrimaryTab;
  title: string;
  symbol: string;
  icon: IconNode;
  svg: string;
  selectedSvg: string;
}

const PRIMARY_TABS: MobileTabSpec[] = [
  {
    id: "bookshelf",
    title: "书架",
    symbol: "books.vertical",
    icon: IconLibrary,
    svg: iconNodeToSvg(IconLibrary, { strokeWidth: 1.65 }),
    selectedSvg: iconNodeToSvg(IconLibrary, { strokeWidth: 2.1 }),
  },
  {
    id: "clips",
    title: "剪藏",
    symbol: "link",
    icon: IconLink,
    svg: iconNodeToSvg(IconLink, { strokeWidth: 1.65 }),
    selectedSvg: iconNodeToSvg(IconLink, { strokeWidth: 2.1 }),
  },
  {
    id: "annotations",
    title: "摘录",
    symbol: "highlighter",
    icon: IconHighlighter,
    svg: iconNodeToSvg(IconHighlighter, { strokeWidth: 1.65 }),
    selectedSvg: iconNodeToSvg(IconHighlighter, { strokeWidth: 2.1 }),
  },
];

function selectTabWithHaptics(tab: PrimaryTab): void {
  if (isNativeTabBarAvailable) {
    try {
      Haptics.selection();
    } catch {
      // Non-fatal on platforms without haptics
    }
  }
  navigateToTab(tab);
}

export function ShellScreen() {
  void refreshLibrary();

  // Android back press: let NavStack pop reader naturally; on clips/annotations tabs return to bookshelf first.
  try {
    BackHandler.on("press", () => {
      if (navStack.routes().length > 1) return false;
      if (lastPrimaryTab() !== "bookshelf") {
        navigateToTab("bookshelf");
        return true;
      }
      return false;
    });
  } catch {
    // Non-mobile runtime
  }

  const handleLogout = async () => {
    resetNavState();
    resetReaderState();
    resetLibraryState();
    resetTranslationState();
    resetAnnotationsState();
    resetAskState();
    resetClipsState();
    await logout();
  };

  const selectedTabIndex = () => {
    const idx = PRIMARY_TABS.findIndex((t) => t.id === lastPrimaryTab());
    return idx >= 0 ? idx : 0;
  };

  const renderReaderPage = () => (
    <NavPage
      testID="nav-page-reader"
      headerVisible={false}
      hidesBottomBarWhenPushed={true}
      popOnSwipe={true}
      popOnBack={true}
      class="flex-1 bg-background"
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      onDismiss={() => {
        void flushPendingProgress();
        syncReaderPopped();
      }}
    >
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
        onTextSelection={(sel) => setPendingSelectionImmediate(sel)}
        onTextSelectionCleared={() => scheduleClearPendingSelection(220)}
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
            onSelection={(sel) => setPendingSelectionImmediate(sel)}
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
    </NavPage>
  );

  const renderTabsPage = () => (
    <NavPage
      testID="nav-page-tabs"
      headerVisible={false}
      class="flex-1 bg-background"
    >
      <View class="flex-1 bg-background">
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
            <View
              class="flex-row items-center flex-1"
              style={{ gap: 6, minWidth: 0 }}
            >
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
                <Button size="sm" onPress={() => void applyPackageUpdate()}>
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

        <View
          testID="session-card"
          class={
            isDesktop()
              ? "flex-row items-center justify-between bg-card border-b border-border px-4 py-2.5"
              : "flex-row items-center justify-between bg-background border-b border-border px-4 py-2"
          }
          style={{ gap: 12 }}
        >
          <View class="flex-row items-center" style={{ gap: 14 }}>
            <View class="flex-row items-center" style={{ gap: 8 }}>
              <View
                class="items-center justify-center rounded-lg bg-accent"
                style={{ width: 28, height: 28 }}
              >
                <Icon icon={IconBookOpen} size={15} tint={colors.primary} />
              </View>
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
                value={lastPrimaryTab()}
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
            {isDesktop() ? (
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
            ) : (
              <IconButton
                testID="btn-open-settings"
                accessibilityLabel="打开设置"
                variant="ghost"
                size="sm"
                icon={IconSettings}
                onPress={() => settingsOpen.set(true)}
              />
            )}
          </View>
        </View>

        <View class="flex-1">
          {lastPrimaryTab() === "clips" ? (
            <ClipsLibraryScreen />
          ) : lastPrimaryTab() === "annotations" ? (
            <AnnotationsScreen />
          ) : (
            <BookshelfScreen />
          )}
        </View>

        {!isDesktop() ? (
          isNativeTabBarAvailable ? (
            <View
              class="bg-card border-t border-border"
              style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
            >
              <TabBar
                testID="mobile-tabbar"
                class="bg-card"
                selectedIndex={selectedTabIndex()}
                hidden={activeRoute() === "reader"}
                onChange={({ index }) => {
                  const next = PRIMARY_TABS[index];
                  if (next) selectTabWithHaptics(next.id);
                }}
                items={PRIMARY_TABS.map((t) => ({
                  title: t.title,
                  icon: <MobileTabIcon symbol={t.symbol} svg={t.svg} />,
                  selectedIcon: (
                    <MobileTabIcon symbol={t.symbol} svg={t.selectedSvg} />
                  ),
                }))}
              />
            </View>
          ) : (
            <View
              class="bg-card"
              style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
            >
              <Separator />
              <Tabs
                testID="mobile-tabbar"
                orientation="horizontal"
                accessibilityLabel="主导航"
                class="flex-row bg-card px-2 py-1.5"
              >
                {PRIMARY_TABS.map((t) => {
                  const active = () => lastPrimaryTab() === t.id;
                  return (
                    <Tab
                      testID={`tab-${t.id}`}
                      selected={active()}
                      onPress={() => navigateToTab(t.id)}
                      class="flex-1 items-center justify-center rounded-xl py-1.5"
                      style={{ gap: 2 }}
                    >
                      <Icon
                        icon={t.icon}
                        size={18}
                        tint={active() ? colors.primary : colors.mutedForeground}
                      />
                      <Text
                        class={
                          active() ? "text-primary" : "text-muted-foreground"
                        }
                        style={{
                          fontSize: 11,
                          fontWeight: active() ? 600 : 500,
                        }}
                      >
                        {t.title}
                      </Text>
                    </Tab>
                  );
                })}
              </Tabs>
            </View>
          )
        ) : null}
      </View>
    </NavPage>
  );

  return (
    <View testID="workspace-shell" class="flex-1 bg-background">
      <NavStack
        testID="main-nav-stack"
        class="flex-1 bg-background"
        state={navStack}
        onChange={({ routes }) => {
          syncStackRoutes(routes);
        }}
      >
        {(route) =>
          route.kind === "reader" ? renderReaderPage() : renderTabsPage()
        }
      </NavStack>

      <SettingsSheet />
      <UploadSheet />
    </View>
  );
}
