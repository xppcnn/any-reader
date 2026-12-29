import { linkedSignal, Scroll, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { DeviceInfo } from "any-reader-nsh-native";
import { ThemeSwitcher } from "../components/ThemeSwitcher";
import {
  authBusy,
  authError,
  loginWithPassword,
  loginWithPat,
  savedServerUrl,
} from "../stores/authStore";

type LoginMode = "password" | "pat";

export function LoginScreen() {
  const mode = signal<LoginMode>("password");
  const serverUrl = linkedSignal(() => savedServerUrl());
  const username = signal<string>("");
  const password = signal<string>("");
  const deviceName = signal<string>(DeviceInfo.defaultName());
  const pat = signal<string>("");

  const handleSubmit = async () => {
    if (authBusy()) return;
    if (mode() === "password") {
      await loginWithPassword({
        rawServerUrl: serverUrl(),
        username: username(),
        password: password(),
        deviceName: deviceName(),
      });
    } else {
      await loginWithPat({
        rawServerUrl: serverUrl(),
        pat: pat(),
      });
    }
  };

  return (
    <Scroll
      class="flex-1 bg-background"
      contentStyle={{
        flexGrow: 1,
        alignItems: "center",
        justifyContent: "center",
        padding: 20,
      }}
    >
      <View
        class="w-full bg-card border border-border rounded-2xl p-6"
        style={{ maxWidth: 440, gap: 18 }}
      >
        <View
          class="flex-row items-start justify-between"
          style={{ gap: 12, flexWrap: "wrap" }}
        >
          <View style={{ gap: 4 }}>
            <Text
              class="text-foreground"
              style={{ fontSize: 22, fontWeight: 700 }}
            >
              Any Reader
            </Text>
            <Text class="text-muted-foreground" style={{ fontSize: 13 }}>
              原生阅读器 · 连接你的自托管 Worker
            </Text>
          </View>
          <ThemeSwitcher />
        </View>

        <View
          class="flex-row rounded-lg bg-secondary border border-border p-1"
          style={{ gap: 4 }}
        >
          <Button
            testID="mode-password"
            selected={mode() === "password"}
            onPress={() => {
              authError.set(null);
              mode.set("password");
            }}
            class={
              mode() === "password"
                ? "flex-1 items-center py-2 rounded-md bg-card border border-border"
                : "flex-1 items-center py-2 rounded-md"
            }
          >
            <Text
              class={
                mode() === "password"
                  ? "text-foreground"
                  : "text-muted-foreground"
              }
              style={{
                fontSize: 13,
                fontWeight: mode() === "password" ? 600 : 400,
              }}
            >
              账号密码登录
            </Text>
          </Button>
          <Button
            testID="mode-pat"
            selected={mode() === "pat"}
            onPress={() => {
              authError.set(null);
              mode.set("pat");
            }}
            class={
              mode() === "pat"
                ? "flex-1 items-center py-2 rounded-md bg-card border border-border"
                : "flex-1 items-center py-2 rounded-md"
            }
          >
            <Text
              class={
                mode() === "pat" ? "text-foreground" : "text-muted-foreground"
              }
              style={{
                fontSize: 13,
                fontWeight: mode() === "pat" ? 600 : 400,
              }}
            >
              个人令牌 (PAT)
            </Text>
          </Button>
        </View>

        <View style={{ gap: 6 }}>
          <Text
            class="text-foreground"
            style={{ fontSize: 13, fontWeight: 600 }}
          >
            服务器地址 (BaseURL)
          </Text>
          <Input
            testID="input-server-url"
            value={serverUrl()}
            placeholder="https://reader.example.com 或 http://localhost:5188"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            onChange={(e) => serverUrl.set(e.value)}
            class="w-full px-3 py-2.5 rounded-lg bg-muted border border-border text-foreground"
            style={{ fontSize: 14 }}
          />
          <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
            公网强制 HTTPS；本地 localhost / 局域网 / Tailscale 允许 HTTP。
          </Text>
        </View>

        {mode() === "password" ? (
          <View style={{ gap: 14 }}>
            <View style={{ gap: 6 }}>
              <Text
                class="text-foreground"
                style={{ fontSize: 13, fontWeight: 600 }}
              >
                用户名
              </Text>
              <Input
                testID="input-username"
                value={username()}
                placeholder="owner"
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="username"
                onChange={(e) => username.set(e.value)}
                class="w-full px-3 py-2.5 rounded-lg bg-muted border border-border text-foreground"
                style={{ fontSize: 14 }}
              />
            </View>

            <View style={{ gap: 6 }}>
              <Text
                class="text-foreground"
                style={{ fontSize: 13, fontWeight: 600 }}
              >
                密码
              </Text>
              <Input
                testID="input-password"
                value={password()}
                placeholder="输入登录密码"
                masked={true}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="current-password"
                onChange={(e) => password.set(e.value)}
                onSubmit={() => {
                  void handleSubmit();
                }}
                class="w-full px-3 py-2.5 rounded-lg bg-muted border border-border text-foreground"
                style={{ fontSize: 14 }}
              />
            </View>

            <View style={{ gap: 6 }}>
              <Text
                class="text-foreground"
                style={{ fontSize: 13, fontWeight: 600 }}
              >
                设备名称
              </Text>
              <Input
                testID="input-device-name"
                value={deviceName()}
                placeholder="Any Reader (macOS)"
                autoCorrect={false}
                onChange={(e) => deviceName.set(e.value)}
                class="w-full px-3 py-2.5 rounded-lg bg-muted border border-border text-foreground"
                style={{ fontSize: 14 }}
              />
              <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
                将自动向服务器换发 90 天有效期设备令牌（full 权限），可在网页端随时吊销。
              </Text>
            </View>
          </View>
        ) : (
          <View style={{ gap: 8 }}>
            <Text
              class="text-foreground"
              style={{ fontSize: 13, fontWeight: 600 }}
            >
              个人访问令牌 (Bearer Token)
            </Text>
            <Input
              testID="input-pat"
              value={pat()}
              placeholder="ar_pat_..."
              masked={true}
              autoCapitalize="none"
              autoCorrect={false}
              onChange={(e) => pat.set(e.value)}
              onSubmit={() => {
                void handleSubmit();
              }}
              class="w-full px-3 py-2.5 rounded-lg bg-muted border border-border text-foreground"
              style={{ fontSize: 14 }}
            />
            <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
              支持 full（完整读写）或 read（只读模式）令牌；clip 剪藏令牌无法用于阅读器登录。
            </Text>
          </View>
        )}

        {authError() ? (
          <View
            testID="login-error"
            class="rounded-lg bg-danger-soft border border-danger-border px-3 py-2.5"
          >
            <Text class="text-destructive" style={{ fontSize: 13 }}>
              {authError()}
            </Text>
          </View>
        ) : null}

        <Button
          testID="btn-login-submit"
          disabled={authBusy()}
          busy={authBusy()}
          onPress={() => {
            void handleSubmit();
          }}
          class="w-full items-center justify-center py-3 rounded-lg bg-primary active:opacity-90 disabled:opacity-60"
        >
          <Text
            class="text-primary-foreground"
            style={{ fontSize: 14, fontWeight: 600 }}
          >
            {authBusy()
              ? "正在验证…"
              : mode() === "password"
                ? "登录并签发设备令牌"
                : "验证令牌并进入"}
          </Text>
        </Button>
      </View>
    </Scroll>
  );
}
