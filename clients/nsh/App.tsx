import { mount, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Window } from "nsh/desktop";
import { LoginScreen } from "./src/screens/LoginScreen";
import { ShellScreen } from "./src/screens/ShellScreen";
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

function DegradedScreen() {
  return (
    <View
      testID="degraded-banner"
      class="flex-1 bg-background items-center justify-center p-6"
    >
      <View
        class="w-full bg-card border border-border rounded-2xl p-6"
        style={{ maxWidth: 420, gap: 14 }}
      >
        <Text
          class="text-foreground"
          style={{ fontSize: 18, fontWeight: 700 }}
        >
          暂时无法验证会话
        </Text>
        <Text class="text-muted-foreground" style={{ fontSize: 13 }}>
          {degradedMessage() ?? "服务端暂不可用，本地凭据已保留，请稍后重试。"}
        </Text>
        <View class="flex-row" style={{ gap: 10 }}>
          <Button
            testID="btn-retry-auth"
            onPress={() => {
              void bootstrapAuth();
            }}
            class="flex-1 items-center py-2.5 rounded-lg bg-primary"
          >
            <Text
              class="text-primary-foreground"
              style={{ fontSize: 13, fontWeight: 600 }}
            >
              重试连接
            </Text>
          </Button>
          <Button
            testID="btn-degraded-relogin"
            onPress={() => {
              void clearDegradedAndRelogin();
            }}
            class="flex-1 items-center py-2.5 rounded-lg bg-secondary border border-border"
          >
            <Text
              class="text-foreground"
              style={{ fontSize: 13, fontWeight: 600 }}
            >
              重新登录
            </Text>
          </Button>
        </View>
      </View>
    </View>
  );
}

function BootScreen() {
  return (
    <View class="flex-1 bg-background items-center justify-center p-6">
      <Text class="text-muted-foreground" style={{ fontSize: 14 }}>
        正在连接 Any Reader 服务器…
      </Text>
    </View>
  );
}

function App() {
  // Wire native Rust GB18030 decoder, SQLite offline cache, and URL-scheme clip handler
  registerTextDecoder(decodeTextBytesNative);
  registerOfflineDocHook({
    saveDoc(path, bytes, etag) {
      saveOfflineDoc(path, bytes, etag);
    },
    loadDoc(path) {
      return loadOfflineDoc(path).bytes;
    },
  });
  registerClipUrlSchemeHandler();

  void initPrefs();
  void bootstrapAuth();

  return (
    <View
      class="flex-1 bg-background"
      style={{
        paddingTop: "env(safe-area-inset-top)",
        paddingRight: "env(safe-area-inset-right)",
        paddingBottom: "env(safe-area-inset-bottom)",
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

mount(() => <Window id="main">{App}</Window>);
