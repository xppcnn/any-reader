import { Image, resource, Text, View } from "nsh";
import { Button, Card, CardContent, Spinner } from "shadcn-nsh";
import { colors } from "shadcn-nsh/theme";
import {
  loadPrivateImageUri,
  resolveImageSource,
} from "../services/imageLoader";
import { authSession } from "../stores/authStore";
import { IconSparkles } from "../ui/icons";

export interface AuthImageProps {
  src: string;
  alt?: string;
  docPath?: string;
  maxHeight?: number;
  onAskImage?: (assetKey: string, dataUri: string | null) => void;
}

export function AuthImage(props: AuthImageProps) {
  const resolved = resolveImageSource(props.src, props.docPath);

  const loadedUri = resource(
    () => {
      const session = authSession();
      if (!resolved) return null;
      if (resolved.kind === "direct") {
        return { kind: "direct" as const, uri: resolved.uri };
      }
      if (!session) return null;
      return {
        kind: "r2" as const,
        serverUrl: session.serverUrl,
        token: session.token,
        key: resolved.key,
      };
    },
    async (srcInfo, { signal }) => {
      if (srcInfo.kind === "direct") return srcInfo.uri;
      return loadPrivateImageUri(
        srcInfo.serverUrl,
        srcInfo.token,
        srcInfo.key,
        signal,
      );
    },
  );

  return (
    <Card>
      <CardContent style={{ gap: 8, paddingVertical: 12, alignItems: "center" }}>
        {loadedUri.loading() && !loadedUri() ? (
          <View class="py-8 items-center justify-center" style={{ gap: 8 }}>
            <Spinner tint={colors.mutedForeground} />
            <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
              正在加载图片…
            </Text>
          </View>
        ) : loadedUri.error() ? (
          <View class="py-6 px-4 items-center justify-center">
            <Text class="text-destructive" style={{ fontSize: 12 }}>
              {`图片加载失败：${props.alt || props.src}`}
            </Text>
          </View>
        ) : loadedUri() ? (
          <Image
            src={loadedUri()!}
            style={{
              width: "100%",
              height: props.maxHeight ?? 320,
              objectFit: "contain",
            }}
          />
        ) : null}

        <View
          class="w-full flex-row items-center justify-between"
          style={{ gap: 8 }}
        >
          {props.alt ? (
            <Text
              class="text-muted-foreground flex-1"
              style={{ fontSize: 12 }}
            >
              {props.alt}
            </Text>
          ) : (
            <View class="flex-1" />
          )}
          {props.onAskImage && resolved ? (
            <Button
              variant="outline"
              size="sm"
              icon={IconSparkles}
              onPress={() => {
                const key =
                  resolved.kind === "r2" ? resolved.key : resolved.uri;
                props.onAskImage?.(key, loadedUri() ?? null);
              }}
            >
              问这张图
            </Button>
          ) : null}
        </View>
      </CardContent>
    </Card>
  );
}
