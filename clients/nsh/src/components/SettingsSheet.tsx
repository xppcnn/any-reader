import { signal, Text, View } from "nsh";
import { DeviceInfo, KeychainStore } from "any-reader-nsh-native";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  CardContent,
  Progress,
  SegmentedControl,
  SegmentedControlItem,
  Separator,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "shadcn-nsh";
import type { AnnotationColor } from "../../../../src/shared/types";
import {
  listOfflineDocs,
  removeOfflineDoc,
} from "../services/nativeBridge";
import type {
  FontSizePreset,
  ReadingWidthPreset,
} from "../services/storage";
import { authBusy, authSession, logout } from "../stores/authStore";
import { settingsOpen } from "../stores/navStore";
import {
  fontSizePref,
  highlightColorPref,
  readingWidthPref,
  updateFontSizePref,
  updateHighlightColorPref,
  updateReadingWidthPref,
} from "../stores/prefsStore";
import {
  applyPackageUpdate,
  applyShellUpdate,
  availablePackage,
  availableShellUpdate,
  checkUpdates,
  currentRuntimeSummary,
  downloadPercent,
  updaterError,
  updaterStatus,
} from "../stores/updaterStore";
import {
  IconAlertCircle,
  IconLogOut,
  IconRefreshCw,
  IconSparkles,
  IconTrash,
} from "../ui/icons";
import { formatBytes } from "../utils/progress";
import { ThemeSwitcher } from "./ThemeSwitcher";

function readCacheStats(): { docs: number; images: number; totalBytes: number } {
  const all = listOfflineDocs();
  let docs = 0;
  let images = 0;
  let totalBytes = 0;
  for (const item of all) {
    totalBytes += item.size;
    if (item.path.startsWith("__img__/")) images += 1;
    else docs += 1;
  }
  return { docs, images, totalBytes };
}

export function SettingsSheet() {
  const cacheTick = signal(0);
  const stats = () => {
    void cacheTick();
    void settingsOpen();
    return readCacheStats();
  };

  const handleClearOffline = () => {
    for (const doc of listOfflineDocs()) {
      removeOfflineDoc(doc.path);
    }
    cacheTick.update((n) => n + 1);
  };

  return (
    <Sheet
      open={settingsOpen()}
      onOpenChange={(open) => settingsOpen.set(open)}
    >
      <SheetContent
        side="right"
        accessibilityLabel="阅读与账号设置"
        style={{ width: 360, maxWidth: "92%" }}
      >
        <SheetHeader
          action={
            <Button
              testID="btn-close-settings"
              variant="ghost"
              size="sm"
              onPress={() => settingsOpen.set(false)}
            >
              关闭
            </Button>
          }
        >
          <SheetTitle>阅读设置</SheetTitle>
          <SheetDescription>
            外观主题、排版尺寸与离线缓存配置
          </SheetDescription>
        </SheetHeader>

        <View style={{ gap: 18 }}>
          <View style={{ gap: 8 }}>
            <Text
              class="text-foreground"
              style={{ fontSize: 13, fontWeight: 600 }}
            >
              外观主题
            </Text>
            <ThemeSwitcher />
          </View>

          <View style={{ gap: 8 }}>
            <Text
              class="text-foreground"
              style={{ fontSize: 13, fontWeight: 600 }}
            >
              正文字号
            </Text>
            <SegmentedControl
              fill={true}
              size="sm"
              value={fontSizePref()}
              onValueChange={(next) => {
                if (
                  next === "sm" ||
                  next === "md" ||
                  next === "lg" ||
                  next === "xl"
                ) {
                  void updateFontSizePref(next as FontSizePreset);
                }
              }}
            >
              <SegmentedControlItem testID="font-sm" value="sm">
                15
              </SegmentedControlItem>
              <SegmentedControlItem testID="font-md" value="md">
                16
              </SegmentedControlItem>
              <SegmentedControlItem testID="font-lg" value="lg">
                18
              </SegmentedControlItem>
              <SegmentedControlItem testID="font-xl" value="xl">
                20
              </SegmentedControlItem>
            </SegmentedControl>
          </View>

          <View style={{ gap: 8 }}>
            <Text
              class="text-foreground"
              style={{ fontSize: 13, fontWeight: 600 }}
            >
              正文栏宽
            </Text>
            <SegmentedControl
              fill={true}
              size="sm"
              value={readingWidthPref()}
              onValueChange={(next) => {
                if (
                  next === "narrow" ||
                  next === "medium" ||
                  next === "wide"
                ) {
                  void updateReadingWidthPref(next as ReadingWidthPreset);
                }
              }}
            >
              <SegmentedControlItem testID="width-narrow" value="narrow">
                窄栏
              </SegmentedControlItem>
              <SegmentedControlItem testID="width-medium" value="medium">
                适中
              </SegmentedControlItem>
              <SegmentedControlItem testID="width-wide" value="wide">
                宽栏
              </SegmentedControlItem>
            </SegmentedControl>
          </View>

          <View style={{ gap: 8 }}>
            <Text
              class="text-foreground"
              style={{ fontSize: 13, fontWeight: 600 }}
            >
              默认高亮颜色
            </Text>
            <SegmentedControl
              fill={true}
              size="sm"
              value={highlightColorPref()}
              onValueChange={(next) => {
                if (next === "yellow" || next === "green" || next === "blue") {
                  void updateHighlightColorPref(next as AnnotationColor);
                }
              }}
            >
              <SegmentedControlItem testID="hl-color-yellow" value="yellow">
                暖黄
              </SegmentedControlItem>
              <SegmentedControlItem testID="hl-color-green" value="green">
                青绿
              </SegmentedControlItem>
              <SegmentedControlItem testID="hl-color-blue" value="blue">
                靛蓝
              </SegmentedControlItem>
            </SegmentedControl>
          </View>

          <Separator />

          <Card>
            <CardContent style={{ gap: 6, paddingVertical: 12 }}>
              <View class="flex-row items-center justify-between">
                <Text
                  class="text-foreground"
                  style={{ fontSize: 13, fontWeight: 600 }}
                >
                  当前会话
                </Text>
                <Badge
                  size="sm"
                  tone={authSession()?.readOnly ? "warning" : "success"}
                >
                  {authSession()?.readOnly ? "只读 (read)" : "完整 (full)"}
                </Badge>
              </View>
              <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
                {`服务器：${authSession()?.serverUrl ?? ""}`}
              </Text>
              <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
                {`账号：${authSession()?.username ?? ""}`}
              </Text>
              <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
                {`设备：${DeviceInfo.defaultName()}`}
              </Text>
              <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
                {`AI 能力：${authSession()?.features.ai ? "已启用" : "未配置"} · 钥匙串：${KeychainStore.available() ? "已就绪" : "本地存储"}`}
              </Text>
            </CardContent>
          </Card>

          <Card>
            <CardContent style={{ gap: 8, paddingVertical: 12 }}>
              <View class="flex-row items-center justify-between">
                <Text
                  class="text-foreground"
                  style={{ fontSize: 13, fontWeight: 600 }}
                >
                  离线缓存（SQLite）
                </Text>
                <Button
                  variant="ghost"
                  size="sm"
                  icon={IconRefreshCw}
                  onPress={() => cacheTick.update((n) => n + 1)}
                >
                  刷新
                </Button>
              </View>
              <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
                {`已缓存 ${stats().docs} 篇文档 · ${stats().images} 张图片（共 ${formatBytes(stats().totalBytes)}），断网时自动切入离线阅读。`}
              </Text>
              {stats().docs + stats().images > 0 ? (
                <Button
                  testID="btn-clear-offline"
                  variant="outline"
                  size="sm"
                  icon={IconTrash}
                  onPress={handleClearOffline}
                >
                  清空离线缓存
                </Button>
              ) : null}
            </CardContent>
          </Card>

          <Card testID="settings-ota-card">
            <CardContent style={{ gap: 8, paddingVertical: 12 }}>
              <View class="flex-row items-center justify-between" style={{ gap: 8 }}>
                <Text
                  class="text-foreground"
                  style={{ fontSize: 13, fontWeight: 600 }}
                >
                  应用更新（OTA 热更）
                </Text>
                <Badge
                  size="sm"
                  tone={
                    updaterStatus() === "package_available" ||
                    updaterStatus() === "shell_available"
                      ? "info"
                      : "neutral"
                  }
                >
                  {`v${currentRuntimeSummary().version} · b${currentRuntimeSummary().build}`}
                </Badge>
              </View>

              <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
                {`运行时：NSH ${currentRuntimeSummary().nshVersion}${currentRuntimeSummary().isHotPackage ? "（已应用热更包）" : ""} · 更新源：GitHub Releases`}
              </Text>

              {updaterStatus() === "downloading" ||
              updaterStatus() === "applying" ? (
                <View style={{ gap: 6 }}>
                  <Progress value={downloadPercent()} />
                  <Text class="text-muted-foreground" style={{ fontSize: 11 }}>
                    {updaterStatus() === "applying"
                      ? "正在校验签名并应用更新…"
                      : `正在下载更新包 ${downloadPercent()}%…`}
                  </Text>
                </View>
              ) : null}

              {updaterStatus() === "package_available" && availablePackage() ? (
                <View style={{ gap: 8 }}>
                  <Text
                    class="text-primary"
                    style={{ fontSize: 12, fontWeight: 600 }}
                  >
                    {`发现新热更包 v${availablePackage()!.version} (build ${availablePackage()!.build})${availablePackage()!.size ? ` · ${formatBytes(availablePackage()!.size!)}` : ""}`}
                  </Text>
                  {availablePackage()!.notes ? (
                    <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
                      {availablePackage()!.notes!}
                    </Text>
                  ) : null}
                  <Button
                    testID="btn-apply-pkg-update"
                    size="sm"
                    icon={IconSparkles}
                    onPress={() => void applyPackageUpdate()}
                  >
                    下载并热更新（免重装）
                  </Button>
                </View>
              ) : updaterStatus() === "shell_available" &&
                availableShellUpdate() ? (
                <View style={{ gap: 8 }}>
                  <Text
                    class="text-primary"
                    style={{ fontSize: 12, fontWeight: 600 }}
                  >
                    {`发现新版安装包 v${availableShellUpdate()!.version}`}
                  </Text>
                  {availableShellUpdate()!.notes ? (
                    <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
                      {availableShellUpdate()!.notes!}
                    </Text>
                  ) : null}
                  <Button
                    testID="btn-apply-shell-update"
                    size="sm"
                    onPress={() => void applyShellUpdate()}
                  >
                    {availableShellUpdate()!.canInstall
                      ? "下载并安装新版"
                      : "前往 GitHub Releases 下载"}
                  </Button>
                </View>
              ) : null}

              {updaterStatus() === "up_to_date" ? (
                <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
                  当前已是最新版本。
                </Text>
              ) : updaterStatus() === "dev_mode" ? (
                <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
                  当前为本地开发模式，请打包正式 APK / .app 后体验线上 OTA 热更新。
                </Text>
              ) : updaterStatus() === "error" && updaterError() ? (
                <Alert variant="destructive" icon={IconAlertCircle}>
                  <AlertDescription>{updaterError()!}</AlertDescription>
                </Alert>
              ) : null}

              <Button
                testID="btn-check-update"
                variant="outline"
                size="sm"
                icon={IconRefreshCw}
                pending={updaterStatus() === "checking"}
                disabled={
                  updaterStatus() === "downloading" ||
                  updaterStatus() === "applying"
                }
                onPress={() => void checkUpdates({ silent: false })}
              >
                {updaterStatus() === "checking" ? "正在检查更新…" : "检查更新"}
              </Button>
            </CardContent>
          </Card>

          <Button
            testID="btn-settings-logout"
            variant="destructive"
            icon={IconLogOut}
            pending={authBusy()}
            onPress={() => {
              settingsOpen.set(false);
              void logout();
            }}
            style={{ width: "100%" }}
          >
            退出登录并吊销当前令牌
          </Button>
        </View>
      </SheetContent>
    </Sheet>
  );
}
