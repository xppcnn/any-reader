import { mount, Text, View } from "nsh";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Spinner,
} from "shadcn-nsh";
import { colors } from "shadcn-nsh/theme";
import { LoginScreen } from "./src/screens/LoginScreen";
import { ShellScreen } from "./src/screens/ShellScreen";
import { registerImageDiskCacheHook } from "./src/services/imageLoader";
import {
  decodeTextBytesNative,
  loadOfflineDoc,
  saveOfflineDoc,
} from "./src/services/nativeBridge";
import { registerClipUrlSchemeHandler } from "./src/services/urlScheme";
import {
  authPhase,
  bootstrapAuth,
  clearDegradedAndRelogin,
  degradedMessage,
} from "./src/stores/authStore";
import { initPrefs } from "./src/stores/prefsStore";
import {
  registerOfflineDocHook,
  registerTextDecoder,
} from "./src/stores/readerStore";
import { checkUpdates } from "./src/stores/updaterStore";
import { IconAlertCircle, IconRefreshCw } from "./src/ui/icons";
import { applyAnyReaderTheme } from "./src/ui/theme";

function DegradedScreen() {
  return (
    <View
      testID="degraded-banner"
      class="flex-1 bg-background items-center justify-center p-6"
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      <Card style={{ width: "100%", maxWidth: 440 }}>
        <CardHeader>
          <CardTitle>暂时无法验证会话</CardTitle>
          <CardDescription>
            服务端鉴权暂不可用，本地已保存的访问令牌保持完好。
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Alert icon={IconAlertCircle}>
            <AlertTitle>连接受阻</AlertTitle>
            <AlertDescription>
              {degradedMessage() ?? "服务端暂不可用，本地凭据已保留，请稍后重试。"}
            </AlertDescription>
          </Alert>
        </CardContent>
        <CardFooter style={{ gap: 10 }}>
          <Button
            testID="btn-retry-auth"
            icon={IconRefreshCw}
            onPress={() => {
              void bootstrapAuth();
            }}
            style={{ flex: 1 }}
          >
            重试连接
          </Button>
          <Button
            testID="btn-degraded-relogin"
            variant="outline"
            onPress={() => {
              void clearDegradedAndRelogin();
            }}
            style={{ flex: 1 }}
          >
            重新登录
          </Button>
        </CardFooter>
      </Card>
    </View>
  );
}

function BootScreen() {
  return (
    <View
      class="flex-1 bg-background items-center justify-center p-6"
      style={{ gap: 12 }}
    >
      <Spinner tint={colors.primary} />
      <Text class="text-muted-foreground" style={{ fontSize: 13 }}>
        正在连接 Any Reader 服务器…
      </Text>
    </View>
  );
}

let appInitialized = false;

function ensureAppInitialized(): void {
  if (appInitialized) return;
  appInitialized = true;

  // Apply Any Reader Warm Paper / Ink Night theme on shadcn-nsh
  applyAnyReaderTheme();

  // Wire native Rust GB18030 decoder, SQLite offline cache, image disk cache, and URL-scheme clip handler
  registerTextDecoder(decodeTextBytesNative);
  registerOfflineDocHook({
    saveDoc(path, bytes, etag) {
      saveOfflineDoc(path, bytes, etag);
    },
    loadDoc(path) {
      return loadOfflineDoc(path).bytes;
    },
  });
  registerImageDiskCacheHook({
    saveImage(r2Key, bytes, etag) {
      const saved = saveOfflineDoc(`__img__/${r2Key}`, bytes, etag);
      return saved.ok && saved.filePath ? saved.filePath : null;
    },
  });
  registerClipUrlSchemeHandler();

  void initPrefs();
  void bootstrapAuth();
  void checkUpdates({ silent: true });
}

function App() {
  ensureAppInitialized();

  return (
    <View
      class="flex-1 bg-background"
      style={{
        paddingTop: "env(safe-area-inset-top)",
        paddingRight: "env(safe-area-inset-right)",
        paddingLeft: "env(safe-area-inset-left)",
      }}
    >
      {authPhase() === "booting" ? (
        <BootScreen />
      ) : authPhase() === "authenticated" ? (
        <ShellScreen />
      ) : authPhase() === "degraded_503" ? (
        <DegradedScreen />
      ) : (
        <LoginScreen />
      )}
    </View>
  );
}

mount(App);
