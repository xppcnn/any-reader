import { linkedSignal, Scroll, signal, Text, View } from "nsh";
import { DeviceInfo } from "any-reader-nsh-native";
import {
  Alert,
  AlertDescription,
  Button,
  Card,
  CardContent,
  Field,
  FieldLabel,
  Icon,
  Input,
  PasswordInput,
  Pressable,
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
  IconChevronDown,
  IconChevronRight,
  IconKeyRound,
} from "../ui/icons";

type LoginMode = "password" | "pat";

export function LoginScreen() {
  const mode = signal<LoginMode>("password");
  const serverUrl = linkedSignal(() => savedServerUrl());
  const username = signal<string>("");
  const password = signal<string>("");
  const deviceName = signal<string>(DeviceInfo.defaultName());
  const showDeviceField = signal<boolean>(false);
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
    <View
      class="flex-1 bg-background"
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      {/* Quiet top corner bar with theme switcher */}
      <View
        class="w-full flex-row items-center justify-end px-5 py-3"
        style={{ gap: 8 }}
      >
        <ThemeSwitcher />
      </View>

      <Scroll
        class="flex-1"
        contentStyle={{
          flexGrow: 1,
          alignItems: "center",
          justifyContent: "center",
          paddingHorizontal: 20,
          paddingBottom: 40,
        }}
      >
        <View
          class="w-full items-center"
          style={{ maxWidth: 392, gap: 22 }}
        >
          {/* Centered editorial brand header (aligned with Web LoginView) */}
          <View class="items-center" style={{ gap: 8 }}>
            <View
              class="items-center justify-center rounded-xl bg-card border border-border"
              style={{ width: 46, height: 46 }}
            >
              <Icon icon={IconBookOpen} size={22} tint={colors.primary} />
            </View>
            <View class="items-center" style={{ gap: 3 }}>
              <Text
                class="text-foreground"
                style={{ fontSize: 23, fontWeight: 700, letterSpacing: -0.3 }}
              >
                Any Reader
              </Text>
              <Text class="text-muted-foreground" style={{ fontSize: 13 }}>
                私人数字书房 · 仅限本人访问
              </Text>
            </View>
          </View>

          <Card class="w-full">
            <CardContent style={{ gap: 16, paddingVertical: 20 }}>
              <SegmentedControl
                fill={true}
                size="lg"
                value={mode()}
                onValueChange={(next) => {
                  if (next === "password" || next === "pat") {
                    authError.set(null);
                    mode.set(next);
                  }
                }}
              >
                <SegmentedControlItem testID="mode-password" value="password">
                  账号密码
                </SegmentedControlItem>
                <SegmentedControlItem
                  testID="mode-pat"
                  value="pat"
                  icon={IconKeyRound}
                >
                  访问令牌
                </SegmentedControlItem>
              </SegmentedControl>

              <Field>
                <FieldLabel>服务器地址</FieldLabel>
                <Input
                  testID="input-server-url"
                  value={serverUrl()}
                  placeholder="https://your-reader.workers.dev"
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  onValueChange={(value) => serverUrl.set(value)}
                />
              </Field>

              {mode() === "password" ? (
                <View style={{ gap: 14 }}>
                  <Field>
                    <FieldLabel>用户名</FieldLabel>
                    <Input
                      testID="input-username"
                      value={username()}
                      placeholder="输入用户名"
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
                      placeholder="输入密码"
                      autoCapitalize="none"
                      autoCorrect={false}
                      autoComplete="current-password"
                      onValueChange={(value) => password.set(value)}
                      onSubmit={() => {
                        void handleSubmit();
                      }}
                    />
                  </Field>

                  <View style={{ gap: 8 }}>
                    <Pressable
                      onPress={() => showDeviceField.update((v) => !v)}
                      class="flex-row items-center py-1 px-1 rounded-md self-start"
                      style={{ gap: 4 }}
                    >
                      <Icon
                        icon={
                          showDeviceField()
                            ? IconChevronDown
                            : IconChevronRight
                        }
                        size={13}
                        tint={colors.mutedForeground}
                      />
                      <Text
                        class="text-muted-foreground"
                        style={{ fontSize: 12 }}
                      >
                        {`设备名称：${deviceName().trim() || DeviceInfo.defaultName()}`}
                      </Text>
                    </Pressable>

                    {showDeviceField() ? (
                      <Input
                        testID="input-device-name"
                        size="sm"
                        value={deviceName()}
                        placeholder={DeviceInfo.defaultName()}
                        autoCorrect={false}
                        onValueChange={(value) => deviceName.set(value)}
                      />
                    ) : null}
                  </View>
                </View>
              ) : (
                <Field>
                  <FieldLabel>个人访问令牌 (PAT)</FieldLabel>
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

              <Button
                testID="btn-login-submit"
                size="lg"
                pending={authBusy()}
                onPress={() => {
                  void handleSubmit();
                }}
                style={{ width: "100%", marginTop: 2 }}
              >
                {mode() === "password" ? "登录" : "验证并进入"}
              </Button>
            </CardContent>
          </Card>

          <Text
            class="text-muted-foreground"
            style={{ fontSize: 11.5, textAlign: "center" }}
          >
            {mode() === "password"
              ? "自动签发 90 天设备令牌，可在网页端随时吊销"
              : "支持 full（读写）与 read（只读）权限令牌"}
          </Text>
        </View>
      </Scroll>
    </View>
  );
}
