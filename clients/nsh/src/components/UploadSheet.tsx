import { Picker, signal, Text, View } from "nsh";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  CardContent,
  Field,
  FieldDescription,
  FieldLabel,
  Input,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "shadcn-nsh";
import { isValidKey } from "../../../../src/shared/path";
import { uploadBinaryFile } from "../services/http";
import { authSession } from "../stores/authStore";
import { refreshLibrary } from "../stores/libraryStore";
import { uploadOpen } from "../stores/navStore";
import { IconAlertCircle, IconUpload } from "../ui/icons";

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
            extensions: [
              "md",
              "markdown",
              "txt",
              "pdf",
              "png",
              "jpg",
              "jpeg",
              "webp",
            ],
          },
        ],
      });
    } catch (err) {
      sheetError.set(
        err instanceof Error ? err.message : "无法打开系统文件选择器",
      );
      return;
    }

    if (!picked || picked.length === 0) return;

    const rawPrefix = folderPrefix()
      .trim()
      .replace(/^\/+/, "")
      .replace(/\/+$/, "");
    const prefix = rawPrefix ? `${rawPrefix}/` : "";

    uploading.set(true);
    let anySucceeded = false;

    for (const entry of picked) {
      const targetPath = `${prefix}${entry.name}`;
      if (!isValidKey(targetPath)) {
        items.update((prev) => [
          ...prev,
          {
            name: entry.name,
            targetPath,
            status: "error",
            error: "文件名不合法",
          },
        ]);
        continue;
      }
      if (!entry.file || entry.status !== "read") {
        items.update((prev) => [
          ...prev,
          {
            name: entry.name,
            targetPath,
            status: "error",
            error: "文件过大或无法读取",
          },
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
    <Sheet open={uploadOpen()} onOpenChange={(open) => uploadOpen.set(open)}>
      <SheetContent
        side="right"
        accessibilityLabel="上传文档到书库"
        style={{ width: 390, maxWidth: "92%" }}
      >
        <SheetHeader
          action={
            <Button
              testID="btn-close-upload"
              variant="ghost"
              size="sm"
              onPress={() => uploadOpen.set(false)}
            >
              关闭
            </Button>
          }
        >
          <SheetTitle>上传文档到 R2 书库</SheetTitle>
          <SheetDescription>
            支持 Markdown、PDF、纯文本与图片文件
          </SheetDescription>
        </SheetHeader>

        <View testID="upload-sheet" style={{ gap: 16 }}>
          <Field>
            <FieldLabel>目标目录</FieldLabel>
            <Input
              testID="upload-folder-input"
              value={folderPrefix()}
              placeholder="例如：读书笔记/2026（留空上传至根目录）"
              autoCapitalize="none"
              autoCorrect={false}
              onValueChange={(v) => folderPrefix.set(v)}
            />
            <FieldDescription>
              使用系统原生文件选择器一次最多上传 20 个文件。
            </FieldDescription>
          </Field>

          <Button
            testID="btn-pick-upload"
            size="lg"
            icon={IconUpload}
            pending={uploading()}
            onPress={() => void handlePickAndUpload()}
            style={{ width: "100%" }}
          >
            选择本地文件并上传
          </Button>

          {sheetError() ? (
            <Alert variant="destructive" icon={IconAlertCircle}>
              <AlertDescription>{sheetError()}</AlertDescription>
            </Alert>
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
                <Card testID={`upload-item-${it.name}`}>
                  <CardContent
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      paddingVertical: 10,
                      gap: 8,
                    }}
                  >
                    <View class="flex-1">
                      <Text class="text-foreground" style={{ fontSize: 13 }}>
                        {it.targetPath}
                      </Text>
                      {it.error ? (
                        <Text
                          class="text-destructive"
                          style={{ fontSize: 11 }}
                        >
                          {it.error}
                        </Text>
                      ) : null}
                    </View>
                    <Badge
                      size="sm"
                      tone={
                        it.status === "done"
                          ? "success"
                          : it.status === "error"
                            ? "destructive"
                            : "info"
                      }
                    >
                      {it.status === "done"
                        ? "已完成"
                        : it.status === "error"
                          ? "失败"
                          : "上传中"}
                    </Badge>
                  </CardContent>
                </Card>
              ))}
            </View>
          ) : null}
        </View>
      </SheetContent>
    </Sheet>
  );
}
