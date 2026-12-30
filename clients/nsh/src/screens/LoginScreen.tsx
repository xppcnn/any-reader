import { linkedSignal, Scroll, signal, View } from "nsh";
import { DeviceInfo } from "any-reader-nsh-native";
import {
  Alert,
  AlertDescription,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Field,
  FieldDescription,
  FieldLabel,
  Icon,
  Input,
  PasswordInput,
  SegmentedControl,
  SegmentedControlItem,
} from "shadcn-nsh";
import { colors } from "shadcn-nsh/theme";
import { ThemeSwitcher } from "../components/ThemeSwitcher";
import {
  authBusy,
  authError,
  loginWithPassword,
  loginWithPat,
  savedServerUrl,
} from "../stores/authStore";
import {
  IconAlertCircle,
  IconBookOpen,
  IconKeyRound,
} from "../ui/icons";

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
        padding: 24,
      }}
    >
      <View class="w-full" style={{ maxWidth: 460, gap: 16 }}>
        <View
          class="flex-row items-center justify-between"
          style={{ gap: 12, flexWrap: "wrap" }}
        >
          <View class="flex-row items-center" style={{ gap: 10 }}>
            <View
              class="items-center justify-center rounded-xl bg-accent border border-border"
              style={{ width: 38, height: 38 }}
            >
              <Icon icon={IconBookOpen} size={20} tint={colors.primary} />
            </View>
            <View>
              <CardTitle>Any Reader</CardTitle>
              <CardDescription>原生跨端阅读器</CardDescription>
            </View>
          </View>
          <ThemeSwitcher />
        </View>

        <Card>
          <CardHeader>
            <CardTitle>连接自托管书库</CardTitle>
            <CardDescription>
              使用你的 Cloudflare Worker 地址登录，与网页端实时同步阅读进度、双语译文与摘录。
            </CardDescription>
          </CardHeader>

          <CardContent style={{ gap: 16 }}>
            <SegmentedControl
              fill={true}
              value={mode()}
              onValueChange={(next) => {
                if (next === "password" || next === "pat") {
                  authError.set(null);
                  mode.set(next);
                }
              }}
            >
              <SegmentedControlItem testID="mode-password" value="password">
                账号密码登录
              </SegmentedControlItem>
              <SegmentedControlItem
                testID="mode-pat"
                value="pat"
                icon={IconKeyRound}
              >
                个人令牌 (PAT)
              </SegmentedControlItem>
            </SegmentedControl>

            <Field>
              <FieldLabel>服务器地址 (BaseURL)</FieldLabel>
              <Input
                testID="input-server-url"
                value={serverUrl()}
                placeholder="https://reader.example.com 或 http://localhost:5188"
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                onValueChange={(value) => serverUrl.set(value)}
              />
              <FieldDescription>
                公网强制 HTTPS；本地 localhost / 局域网 / Tailscale 允许 HTTP。
              </FieldDescription>
            </Field>

            {mode() === "password" ? (
              <View style={{ gap: 14 }}>
                <Field>
                  <FieldLabel>用户名</FieldLabel>
                  <Input
                    testID="input-username"
                    value={username()}
                    placeholder="owner"
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="username"
                    onValueChange={(value) => username.set(value)}
                  />
                </Field>

                <Field>
                  <FieldLabel>密码</FieldLabel>
                  <PasswordInput
                    testID="input-password"
                    value={password()}
                    placeholder="输入登录密码"
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="current-password"
                    onValueChange={(value) => password.set(value)}
                    onSubmit={() => {
                      void handleSubmit();
                    }}
                  />
                </Field>

                <Field>
                  <FieldLabel>设备名称</FieldLabel>
                  <Input
                    testID="input-device-name"
                    value={deviceName()}
                    placeholder="Any Reader (macOS)"
                    autoCorrect={false}
                    onValueChange={(value) => deviceName.set(value)}
                  />
                  <FieldDescription>
                    自动换发 90 天设备令牌（full 权限），可在网页端随时吊销。
                  </FieldDescription>
                </Field>
              </View>
            ) : (
              <Field>
                <FieldLabel>个人访问令牌 (Bearer Token)</FieldLabel>
                <PasswordInput
                  testID="input-pat"
                  value={pat()}
                  placeholder="ar_pat_..."
                  autoCapitalize="none"
                  autoCorrect={false}
                  onValueChange={(value) => pat.set(value)}
                  onSubmit={() => {
                    void handleSubmit();
                  }}
                />
                <FieldDescription>
                  支持 full（完整读写）或 read（只读模式）令牌；clip 剪藏令牌无法用于阅读器登录。
                </FieldDescription>
              </Field>
            )}

            {authError() ? (
              <Alert
                testID="login-error"
                variant="destructive"
                icon={IconAlertCircle}
              >
                <AlertDescription>{authError()}</AlertDescription>
              </Alert>
            ) : null}
          </CardContent>

          <CardFooter>
            <Button
              testID="btn-login-submit"
              size="lg"
              pending={authBusy()}
              onPress={() => {
                void handleSubmit();
              }}
              style={{ width: "100%" }}
            >
              {mode() === "password" ? "登录并签发设备令牌" : "验证令牌并进入"}
            </Button>
          </CardFooter>
        </Card>
      </View>
    </Scroll>
  );
}
