import { Scroll, signal, Text, View } from "nsh";
import { Button, Sheet } from "nsh/base";
import { DeviceInfo, KeychainStore } from "any-reader-nsh-native";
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
import { ThemeSwitcher } from "./ThemeSwitcher";

const FONT_OPTIONS: readonly { value: FontSizePreset; label: string }[] = [
  { value: "sm", label: "小 (15)" },
  { value: "md", label: "标准 (16)" },
  { value: "lg", label: "大 (18)" },
  { value: "xl", label: "特大 (20)" },
];

const WIDTH_OPTIONS: readonly { value: ReadingWidthPreset; label: string }[] = [
  { value: "narrow", label: "窄栏" },
  { value: "medium", label: "适中" },
  { value: "wide", label: "宽栏" },
];

const COLOR_OPTIONS: readonly { value: AnnotationColor; label: string; dot: string }[] = [
  { value: "yellow", label: "暖黄", dot: "#e6b84c" },
  { value: "green", label: "青绿", dot: "#5ba373" },
  { value: "blue", label: "靛蓝", dot: "#5c88d6" },
];

export function SettingsSheet() {
  const cachedCount = signal<number>(listOfflineDocs().length);

  const handleClearOffline = () => {
    for (const doc of listOfflineDocs()) {
      removeOfflineDoc(doc.path);
    }
    cachedCount.set(listOfflineDocs().length);
  };

  return (
    <Sheet
      open={settingsOpen()}
      side="right"
      accessibilityLabel="阅读与账号设置"
      onOpenChange={(e) => settingsOpen.set(e.open)}
      backdropStyle={{ backgroundColor: "rgba(0,0,0,0.36)" }}
      popupClass="bg-card border-l border-border"
      popupStyle={{ width: 340, maxWidth: "90%", height: "100%" }}
    >
      <Scroll class="flex-1" contentStyle={{ padding: 20, gap: 18 }}>
        <View class="flex-row items-center justify-between">
          <Text
            class="text-foreground"
            style={{ fontSize: 17, fontWeight: 700 }}
          >
            阅读设置
          </Text>
          <Button
            testID="btn-close-settings"
            onPress={() => settingsOpen.set(false)}
            class="px-2.5 py-1 rounded-md bg-secondary border border-border"
          >
            <Text class="text-foreground" style={{ fontSize: 12 }}>
              关闭
            </Text>
          </Button>
        </View>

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
          <View class="flex-row" style={{ gap: 6, flexWrap: "wrap" }}>
            {FONT_OPTIONS.map((opt) => (
              <Button
                testID={`font-${opt.value}`}
                selected={fontSizePref() === opt.value}
                onPress={() => {
                  void updateFontSizePref(opt.value);
                }}
                class={
                  fontSizePref() === opt.value
                    ? "px-3 py-1.5 rounded-lg bg-primary"
                    : "px-3 py-1.5 rounded-lg bg-secondary border border-border"
                }
              >
                <Text
                  class={
                    fontSizePref() === opt.value
                      ? "text-primary-foreground"
                      : "text-foreground"
                  }
                  style={{ fontSize: 12, fontWeight: 600 }}
                >
                  {opt.label}
                </Text>
              </Button>
            ))}
          </View>
        </View>

        <View style={{ gap: 8 }}>
          <Text
            class="text-foreground"
            style={{ fontSize: 13, fontWeight: 600 }}
          >
            正文栏宽
          </Text>
          <View class="flex-row" style={{ gap: 6 }}>
            {WIDTH_OPTIONS.map((opt) => (
              <Button
                testID={`width-${opt.value}`}
                selected={readingWidthPref() === opt.value}
                onPress={() => {
                  void updateReadingWidthPref(opt.value);
                }}
                class={
                  readingWidthPref() === opt.value
                    ? "flex-1 items-center py-1.5 rounded-lg bg-primary"
                    : "flex-1 items-center py-1.5 rounded-lg bg-secondary border border-border"
                }
              >
                <Text
                  class={
                    readingWidthPref() === opt.value
                      ? "text-primary-foreground"
                      : "text-foreground"
                  }
                  style={{ fontSize: 12, fontWeight: 600 }}
                >
                  {opt.label}
                </Text>
              </Button>
            ))}
          </View>
        </View>

        <View style={{ gap: 8 }}>
          <Text
            class="text-foreground"
            style={{ fontSize: 13, fontWeight: 600 }}
          >
            默认高亮颜色
          </Text>
          <View class="flex-row" style={{ gap: 8 }}>
            {COLOR_OPTIONS.map((opt) => (
              <Button
                testID={`hl-color-${opt.value}`}
                selected={highlightColorPref() === opt.value}
                onPress={() => {
                  void updateHighlightColorPref(opt.value);
                }}
                class={
                  highlightColorPref() === opt.value
                    ? "flex-1 flex-row items-center justify-center py-1.5 rounded-lg bg-accent border border-primary"
                    : "flex-1 flex-row items-center justify-center py-1.5 rounded-lg bg-secondary border border-border"
                }
                style={{ gap: 6 }}
              >
                <View
                  style={{
                    width: 10,
                    height: 10,
                    borderRadius: 5,
                    backgroundColor: opt.dot,
                  }}
                />
                <Text class="text-foreground" style={{ fontSize: 12 }}>
                  {opt.label}
                </Text>
              </Button>
            ))}
          </View>
        </View>

        <View
          class="rounded-xl bg-muted border border-border p-3.5"
          style={{ gap: 6 }}
        >
          <Text
            class="text-foreground"
            style={{ fontSize: 13, fontWeight: 600 }}
          >
            当前会话
          </Text>
          <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
            {`服务器：${authSession()?.serverUrl ?? ""}`}
          </Text>
          <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
            {`账号：${authSession()?.username ?? ""} · ${
              authSession()?.readOnly ? "只读令牌 (read)" : "完整令牌 (full)"
            }`}
          </Text>
          <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
            {`设备：${DeviceInfo.defaultName()}`}
          </Text>
          <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
            {`AI 伴读与翻译：${
              authSession()?.features.ai ? "已启用" : "未配置"
            }`}
          </Text>
          <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
            {`系统钥匙串：${KeychainStore.available() ? "已就绪" : "使用本地存储"}`}
          </Text>
        </View>

        <View
          class="rounded-xl bg-muted border border-border p-3.5"
          style={{ gap: 8 }}
        >
          <View class="flex-row items-center justify-between">
            <Text
              class="text-foreground"
              style={{ fontSize: 13, fontWeight: 600 }}
            >
              本地离线缓存（SQLite）
            </Text>
            <Button
              onPress={() => cachedCount.set(listOfflineDocs().length)}
              class="px-2 py-0.5 rounded bg-card border border-border"
            >
              <Text class="text-muted-foreground" style={{ fontSize: 11 }}>
                刷新
              </Text>
            </Button>
          </View>
          <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
            {`已缓存 ${cachedCount()} 篇文档，断网时自动切入离线阅读。`}
          </Text>
          {cachedCount() > 0 ? (
            <Button
              testID="btn-clear-offline"
              onPress={handleClearOffline}
              class="px-3 py-1.5 rounded-lg bg-card border border-border"
              style={{ alignSelf: "flex-start" }}
            >
              <Text class="text-foreground" style={{ fontSize: 12 }}>
                清空离线缓存
              </Text>
            </Button>
          ) : null}
        </View>

        <Button
          testID="btn-settings-logout"
          disabled={authBusy()}
          onPress={() => {
            settingsOpen.set(false);
            void logout();
          }}
          class="w-full items-center py-2.5 rounded-lg bg-danger-soft border border-danger-border"
        >
          <Text
            class="text-destructive"
            style={{ fontSize: 13, fontWeight: 600 }}
          >
            退出登录并吊销当前令牌
          </Text>
        </Button>
      </Scroll>
    </Sheet>
  );
}
