import { Text, View } from "nsh";
import { Button } from "nsh/base";
import { SettingsSheet } from "../components/SettingsSheet";
import { authBusy, authSession, logout } from "../stores/authStore";
import { refreshLibrary, resetLibraryState } from "../stores/libraryStore";
import {
  activeRoute,
  isDesktop,
  navigateToTab,
  type PrimaryTab,
} from "../stores/navStore";
import { resetReaderState } from "../stores/readerStore";
import { BookshelfScreen } from "./BookshelfScreen";
import { ReaderScreen, type ReaderScreenProps } from "./ReaderScreen";

const TABS: readonly { id: PrimaryTab; label: string; testID: string }[] = [
  { id: "bookshelf", label: "书架", testID: "tab-bookshelf" },
  { id: "clips", label: "剪藏", testID: "tab-clips" },
  { id: "annotations", label: "摘录", testID: "tab-annotations" },
];

export interface ShellScreenProps {
  renderClipsScreen?: () => unknown;
  renderAnnotationsScreen?: () => unknown;
  renderUploadSheet?: () => unknown;
  readerProps?: ReaderScreenProps;
}

export function ShellScreen(props: ShellScreenProps = {}) {
  // Kick off initial library + progress load once shell mounts
  void refreshLibrary();

  const handleLogout = async () => {
    resetReaderState();
    resetLibraryState();
    await logout();
  };

  return (
    <View testID="workspace-shell" class="flex-1 bg-background">
      {/* Read-only scope notice (persists cleanly for read PAT sessions) */}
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

      {/* Top Navigation Bar (when not in full-screen Reader) */}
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

      {/* Main Content */}
      <View class="flex-1">
        {activeRoute() === "reader" ? (
          <ReaderScreen {...(props.readerProps ?? {})} />
        ) : activeRoute() === "clips" ? (
          props.renderClipsScreen ? (
            (props.renderClipsScreen() as any)
          ) : (
            <View class="flex-1 items-center justify-center p-8">
              <Text class="text-muted-foreground" style={{ fontSize: 14 }}>
                剪藏库加载中…
              </Text>
            </View>
          )
        ) : activeRoute() === "annotations" ? (
          props.renderAnnotationsScreen ? (
            (props.renderAnnotationsScreen() as any)
          ) : (
            <View class="flex-1 items-center justify-center p-8">
              <Text class="text-muted-foreground" style={{ fontSize: 14 }}>
                摘录库加载中…
              </Text>
            </View>
          )
        ) : (
          <BookshelfScreen />
        )}
      </View>

      {/* Mobile Bottom TabBar (hidden inside Reader) */}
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
      {props.renderUploadSheet ? (props.renderUploadSheet() as any) : null}
    </View>
  );
}
