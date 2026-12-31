import { Image, openUrl, resource, signal, Text, View, windowSize } from "nsh";
import { Button, Spinner } from "shadcn-nsh";
import { colors } from "shadcn-nsh/theme";
import { HttpError } from "../services/http";
import {
  loadPrivateImageUri,
  resolveImageSource,
} from "../services/imageLoader";
import { authSession } from "../stores/authStore";
import { readingMaxWidth } from "../stores/prefsStore";
import {
  IconExternalLink,
  IconRefreshCw,
  IconSparkles,
} from "../ui/icons";

export interface AuthImageProps {
  src: string;
  alt?: string;
  href?: string;
  docPath?: string;
  maxHeight?: number;
  onAskImage?: (assetKey: string, dataUri: string | null) => void;
}

function formatLoadError(
  err: unknown,
  resolved: ReturnType<typeof resolveImageSource>,
): { summary: string; detail: string } {
  const target =
    resolved?.kind === "r2"
      ? resolved.key
      : resolved?.kind === "direct"
        ? resolved.uri
        : "";
  if (err instanceof HttpError) {
    if (err.status === 404) {
      return {
        summary: "书库中未找到此图片文件（404）",
        detail: target ? `缺失路径：${target}` : err.message,
      };
    }
    return {
      summary: `图片请求失败（HTTP ${err.status || "网络错误"}）`,
      detail: `${err.message}${target ? ` · ${target}` : ""}`,
    };
  }
  const msg = err instanceof Error ? err.message : String(err ?? "未知错误");
  return {
    summary: "图片加载失败",
    detail: target ? `${msg} · ${target}` : msg,
  };
}

const imageNaturalSizeCache = new Map<
  string,
  { width: number; height: number }
>();

export function AuthImage(props: AuthImageProps) {
  const resolved = resolveImageSource(props.src, props.docPath);
  const sizeCacheKey =
    resolved?.kind === "r2"
      ? `r2:${resolved.key}`
      : resolved?.kind === "direct"
        ? `direct:${resolved.uri}`
        : null;
  const retryTick = signal(0);
  const nativeError = signal<string | null>(null);
  const naturalSize = signal<{ width: number; height: number } | null>(
    sizeCacheKey ? (imageNaturalSizeCache.get(sizeCacheKey) ?? null) : null,
  );
  const initialWidth = Math.max(
    120,
    Math.min(windowSize().width - 48, readingMaxWidth()),
  );
  const containerWidth = signal<number>(initialWidth);

  const loadedUri = resource(
    () => {
      const tick = retryTick();
      const session = authSession();
      if (!resolved) return null;
      if (resolved.kind === "direct") {
        return { kind: "direct" as const, uri: resolved.uri, tick };
      }
      if (!session) return null;
      return {
        kind: "r2" as const,
        serverUrl: session.serverUrl,
        token: session.token,
        key: resolved.key,
        tick,
      };
    },
    async (srcInfo, { signal: abortSignal }) => {
      nativeError.set(null);
      if (srcInfo.kind === "direct") return srcInfo.uri;
      return loadPrivateImageUri(
        srcInfo.serverUrl,
        srcInfo.token,
        srcInfo.key,
        abortSignal,
      );
    },
  );

  const handleRetry = () => {
    nativeError.set(null);
    retryTick.update((n) => n + 1);
  };

  const activeError = () => {
    const fetchErr = loadedUri.error();
    if (fetchErr) return formatLoadError(fetchErr, resolved);
    const natErr = nativeError();
    if (natErr) {
      const target =
        resolved?.kind === "r2"
          ? resolved.key
          : resolved?.kind === "direct"
            ? resolved.uri
            : props.src;
      return {
        summary: "图片渲染失败",
        detail: `${natErr} · ${target}`,
      };
    }
    return null;
  };

  const imageFrame = () => {
    const maxW = Math.max(120, containerWidth());
    const maxH = props.maxHeight ?? 520;
    const nat = naturalSize();
    if (!nat || nat.width <= 0 || nat.height <= 0) {
      return { width: maxW, height: Math.min(maxH, 240) };
    }
    // Never upscale past natural pixel width; shrink proportionally to fit both maxW and maxH
    const scale = Math.min(1, maxW / nat.width, maxH / nat.height);
    return {
      width: Math.max(1, Math.round(nat.width * scale)),
      height: Math.max(1, Math.round(nat.height * scale)),
    };
  };

  const showFooter = () =>
    Boolean(
      props.alt ||
        props.href ||
        (props.onAskImage && resolved && !activeError() && loadedUri()),
    );

  return (
    <View
      class="w-full items-center"
      style={{ gap: 6, paddingVertical: 4 }}
      onLayout={(e) => {
        if (
          e.bounds.size.width > 0 &&
          Math.abs(e.bounds.size.width - containerWidth()) >= 2
        ) {
          containerWidth.set(e.bounds.size.width);
        }
      }}
    >
      {loadedUri.loading() && !loadedUri() ? (
        <View
          class="rounded-lg bg-muted items-center justify-center"
          style={{
            width: imageFrame().width,
            height: imageFrame().height,
            gap: 8,
          }}
        >
          <Spinner tint={colors.mutedForeground} />
          <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
            正在加载图片…
          </Text>
        </View>
      ) : activeError() ? (
        <View
          class="w-full rounded-lg border border-border bg-muted py-5 px-4 items-center justify-center"
          style={{ gap: 6 }}
        >
          <Text
            class="text-destructive"
            style={{ fontSize: 13, fontWeight: 600 }}
          >
            {activeError()!.summary}
          </Text>
          <Text
            class="text-muted-foreground"
            style={{ fontSize: 11, textAlign: "center" }}
          >
            {activeError()!.detail}
          </Text>
          <Button
            variant="outline"
            size="sm"
            icon={IconRefreshCw}
            onPress={handleRetry}
            style={{ marginTop: 4 }}
          >
            重试
          </Button>
        </View>
      ) : loadedUri() ? (
        <Image
          src={loadedUri()!}
          onLoad={(e) => {
            nativeError.set(null);
            if (e.size.width > 0 && e.size.height > 0) {
              const nextSize = { width: e.size.width, height: e.size.height };
              if (sizeCacheKey) {
                imageNaturalSizeCache.set(sizeCacheKey, nextSize);
              }
              const prev = naturalSize();
              if (
                !prev ||
                prev.width !== nextSize.width ||
                prev.height !== nextSize.height
              ) {
                naturalSize.set(nextSize);
              }
            }
          }}
          onError={(e) => {
            nativeError.set(e.message || "图片解码或网络加载失败");
          }}
          style={{
            width: imageFrame().width,
            height: imageFrame().height,
            borderRadius: 8,
            objectFit: "contain",
          }}
        />
      ) : null}

      {showFooter() ? (
        <View
          class="w-full flex-row items-center justify-between"
          style={{ gap: 8, maxWidth: imageFrame().width }}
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
          <View class="flex-row items-center" style={{ gap: 4 }}>
            {props.href ? (
              <Button
                variant="ghost"
                size="sm"
                icon={IconExternalLink}
                onPress={() => void openUrl(props.href!).catch(() => {})}
              >
                打开链接
              </Button>
            ) : null}
            {props.onAskImage && resolved && !activeError() && loadedUri() ? (
              <Button
                variant="ghost"
                size="sm"
                icon={IconSparkles}
                onPress={() => {
                  const key =
                    resolved.kind === "r2" ? resolved.key : resolved.uri;
                  const uri = loadedUri();
                  props.onAskImage?.(
                    key,
                    uri && uri.startsWith("data:") ? uri : null,
                  );
                }}
              >
                问这张图
              </Button>
            ) : null}
          </View>
        </View>
      ) : null}
    </View>
  );
}
