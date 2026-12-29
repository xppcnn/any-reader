import { Picker, Scroll, signal, Text, View } from "nsh";
import { Button, Input, Sheet } from "nsh/base";
import { isValidKey } from "../../../../src/shared/path";
import { uploadBinaryFile } from "../services/http";
import { authSession } from "../stores/authStore";
import { refreshLibrary } from "../stores/libraryStore";
import { uploadOpen } from "../stores/navStore";

interface UploadItem {
  name: string;
  targetPath: string;
  status: "uploading" | "done" | "error";
  error?: string;
}

export function UploadSheet() {
  const folderPrefix = signal("");
  const items = signal<UploadItem[]>([]);
  const uploading = signal(false);
  const sheetError = signal<string | null>(null);

  const handlePickAndUpload = async () => {
    const session = authSession();
    if (!session || session.readOnly || uploading()) return;

    sheetError.set(null);
    let picked;
    try {
      picked = await Picker.pickFiles({
        multiple: true,
        limit: 20,
        filters: [
          {
            name: "Readable Documents",
            extensions: ["md", "markdown", "txt", "pdf", "png", "jpg", "jpeg", "webp"],
          },
        ],
      });
    } catch (err) {
      sheetError.set(err instanceof Error ? err.message : "无法打开系统文件选择器");
      return;
    }

    if (!picked || picked.length === 0) return;

    const rawPrefix = folderPrefix().trim().replace(/^\/+/, "").replace(/\/+$/, "");
    const prefix = rawPrefix ? `${rawPrefix}/` : "";

    uploading.set(true);
    let anySucceeded = false;

    for (const entry of picked) {
      const targetPath = `${prefix}${entry.name}`;
      if (!isValidKey(targetPath)) {
        items.update((prev) => [
          ...prev,
          { name: entry.name, targetPath, status: "error", error: "文件名不合法" },
        ]);
        continue;
      }
      if (!entry.file || entry.status !== "read") {
        items.update((prev) => [
          ...prev,
          { name: entry.name, targetPath, status: "error", error: "文件过大或无法读取" },
        ]);
        continue;
      }

      items.update((prev) => [
        ...prev,
        { name: entry.name, targetPath, status: "uploading" },
      ]);

      try {
        const buf = await entry.file.arrayBuffer();
        await uploadBinaryFile(
          session.serverUrl,
          session.token,
          targetPath,
          new Uint8Array(buf),
        );
        anySucceeded = true;
        items.update((prev) =>
          prev.map((it) =>
            it.targetPath === targetPath ? { ...it, status: "done" } : it,
          ),
        );
      } catch (err) {
        items.update((prev) =>
          prev.map((it) =>
            it.targetPath === targetPath
              ? {
                  ...it,
                  status: "error",
                  error: err instanceof Error ? err.message : "上传失败",
                }
              : it,
          ),
        );
      }
    }

    uploading.set(false);
    if (anySucceeded) {
      await refreshLibrary();
    }
  };

  return (
    <Sheet
      open={uploadOpen()}
      side="right"
      accessibilityLabel="上传文档到书库"
      onOpenChange={(e) => uploadOpen.set(e.open)}
      backdropStyle={{ backgroundColor: "rgba(0,0,0,0.36)" }}
      popupClass="bg-card border-l border-border"
      popupStyle={{ width: 380, maxWidth: "92%", height: "100%" }}
    >
      <View testID="upload-sheet" class="flex-1">
        <View class="flex-row items-center justify-between px-4 py-3 border-b border-border">
          <Text
            class="text-foreground"
            style={{ fontSize: 16, fontWeight: 700 }}
          >
            上传文档到 R2 书库
          </Text>
          <Button
            testID="btn-close-upload"
            onPress={() => uploadOpen.set(false)}
            class="px-2.5 py-1 rounded-md bg-secondary border border-border"
          >
            <Text class="text-foreground" style={{ fontSize: 12 }}>
              关闭
            </Text>
          </Button>
        </View>

        <Scroll class="flex-1" contentStyle={{ padding: 16, gap: 14 }}>
          <View style={{ gap: 6 }}>
            <Text
              class="text-foreground"
              style={{ fontSize: 13, fontWeight: 600 }}
            >
              目标目录（留空上传至根目录）
            </Text>
            <Input
              testID="upload-folder-input"
              value={folderPrefix()}
              placeholder="例如：读书笔记/2026"
              autoCapitalize="none"
              autoCorrect={false}
              onChange={(e) => folderPrefix.set(e.value)}
              class="w-full px-3 py-2 rounded-lg bg-muted border border-border text-foreground"
              style={{ fontSize: 13 }}
            />
          </View>

          <Button
            testID="btn-pick-upload"
            disabled={uploading()}
            onPress={() => void handlePickAndUpload()}
            class="w-full items-center py-3 rounded-xl bg-primary disabled:opacity-60"
          >
            <Text
              class="text-primary-foreground"
              style={{ fontSize: 14, fontWeight: 600 }}
            >
              {uploading() ? "正在上传…" : "选择本地文件并上传"}
            </Text>
          </Button>

          {sheetError() ? (
            <View class="rounded-lg bg-danger-soft border border-danger-border px-3 py-2">
              <Text class="text-destructive" style={{ fontSize: 12 }}>
                {sheetError()}
              </Text>
            </View>
          ) : null}

          {items().length > 0 ? (
            <View style={{ gap: 8 }}>
              <Text
                class="text-muted-foreground"
                style={{ fontSize: 12, fontWeight: 600 }}
              >
                上传记录
              </Text>
              {items().map((it) => (
                <View
                  testID={`upload-item-${it.name}`}
                  class="rounded-xl bg-muted border border-border px-3 py-2.5 flex-row items-center justify-between"
                  style={{ gap: 8 }}
                >
                  <View class="flex-1">
                    <Text class="text-foreground" style={{ fontSize: 13 }}>
                      {it.targetPath}
                    </Text>
                    {it.error ? (
                      <Text class="text-destructive" style={{ fontSize: 11 }}>
                        {it.error}
                      </Text>
                    ) : null}
                  </View>
                  <Text
                    class={
                      it.status === "done"
                        ? "text-primary"
                        : it.status === "error"
                          ? "text-destructive"
                          : "text-muted-foreground"
                    }
                    style={{ fontSize: 11, fontWeight: 600 }}
                  >
                    {it.status === "done"
                      ? "已完成"
                      : it.status === "error"
                        ? "失败"
                        : "上传中…"}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}
        </Scroll>
      </View>
    </Sheet>
  );
}
