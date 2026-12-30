import { Image, Scroll, signal, Text, View } from "nsh";
import { Alert, AlertDescription, Button, Spinner } from "shadcn-nsh";
import { colors } from "shadcn-nsh/theme";
import {
  currentDocPath,
  docImageUri,
  openDocument,
} from "../stores/readerStore";
import { IconAlertCircle, IconRefreshCw } from "../ui/icons";

export function ImageReader() {
  const nativeError = signal<string | null>(null);

  return (
    <Scroll
      class="flex-1 bg-background"
      minimumZoomScale={1}
      maximumZoomScale={4}
      zoomable={true}
      centerContent={true}
      contentStyle={{
        flexGrow: 1,
        alignItems: "center",
        justifyContent: "center",
        padding: 20,
      }}
    >
      {nativeError() ? (
        <View
          class="w-full items-center justify-center p-6"
          style={{ maxWidth: 420, gap: 12 }}
        >
          <Alert variant="destructive" icon={IconAlertCircle}>
            <AlertDescription>
              {`图片渲染失败：${nativeError()}${currentDocPath() ? `（${currentDocPath()}）` : ""}`}
            </AlertDescription>
          </Alert>
          {currentDocPath() ? (
            <Button
              variant="outline"
              size="sm"
              icon={IconRefreshCw}
              onPress={() => {
                nativeError.set(null);
                void openDocument(currentDocPath()!);
              }}
            >
              重新加载
            </Button>
          ) : null}
        </View>
      ) : docImageUri() ? (
        <Image
          testID="image-viewer-img"
          src={docImageUri()!}
          onLoad={() => nativeError.set(null)}
          onError={(e) => {
            nativeError.set(e.message || "图片解码失败");
          }}
          style={{
            width: "100%",
            height: 560,
            objectFit: "contain",
          }}
        />
      ) : (
        <View class="py-12 items-center" style={{ gap: 8 }}>
          <Spinner tint={colors.mutedForeground} />
          <Text class="text-muted-foreground" style={{ fontSize: 13 }}>
            正在加载图片…
          </Text>
        </View>
      )}
    </Scroll>
  );
}
