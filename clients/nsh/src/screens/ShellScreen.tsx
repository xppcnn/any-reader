import { resource, Scroll, Text, View } from "nsh";
import { Button } from "nsh/base";
import { DeviceInfo } from "any-reader-nsh-native";
import { ThemeSwitcher } from "../components/ThemeSwitcher";
import { fetchRootTree, HttpError } from "../services/http";
import { authBusy, authSession, logout } from "../stores/authStore";

function formatScopeLabel(scope: string): string {
  if (scope === "full") return "full · 完整读写";
  if (scope === "read") return "read · 只读模式";
  return scope;
}

function formatTreeError(err: unknown): string {
  if (err instanceof HttpError) return err.message;
  if (err instanceof Error) return err.message;
  return "加载书库目录失败";
}

export function ShellScreen() {
  const tree = resource(authSession, (session, { signal }) =>
    fetchRootTree(session.serverUrl, session.token, signal),
  );

  return (
    <Scroll
      class="flex-1 bg-background"
      contentStyle={{
        padding: 20,
        alignItems: "center",
      }}
    >
      <View class="w-full" style={{ maxWidth: 760, gap: 16 }}>
        <View
          class="flex-row items-center justify-between bg-card border border-border rounded-2xl px-5 py-4"
          style={{ gap: 12, flexWrap: "wrap" }}
        >
          <View style={{ gap: 2 }}>
            <Text
              class="text-foreground"
              style={{ fontSize: 20, fontWeight: 700 }}
            >
              Any Reader
            </Text>
            <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
              M0 鉴权与工作区骨架 · {DeviceInfo.platform()}
            </Text>
          </View>
          <View
            class="flex-row items-center"
            style={{ gap: 10, flexWrap: "wrap" }}
          >
            <ThemeSwitcher />
            <Button
              testID="btn-logout"
              disabled={authBusy()}
              onPress={() => {
                void logout();
              }}
              class="px-3.5 py-2 rounded-lg bg-secondary border border-border active:opacity-80"
            >
              <Text
                class="text-foreground"
                style={{ fontSize: 13, fontWeight: 600 }}
              >
                {authBusy() ? "退出中…" : "退出登录"}
              </Text>
            </Button>
          </View>
        </View>

        {authSession()?.readOnly ? (
          <View
            testID="readonly-banner"
            class="rounded-xl bg-accent border border-border px-4 py-3"
          >
            <Text
              class="text-accent-foreground"
              style={{ fontSize: 13, fontWeight: 600 }}
            >
              只读模式（read 令牌）
            </Text>
            <Text
              class="text-foreground"
              style={{ fontSize: 12, marginTop: 4 }}
            >
              当前会话仅可浏览书库与阅读文档，进度同步、批注写入与文件上传功能已自动禁用。
            </Text>
          </View>
        ) : null}

        <View
          testID="session-card"
          class="bg-card border border-border rounded-2xl p-5"
          style={{ gap: 10 }}
        >
          <Text
            class="text-foreground"
            style={{ fontSize: 15, fontWeight: 700 }}
          >
            已连接会话
          </Text>
          <View style={{ gap: 6 }}>
            <Text class="text-muted-foreground" style={{ fontSize: 13 }}>
              {`服务器：${authSession()?.serverUrl ?? ""}`}
            </Text>
            <Text class="text-muted-foreground" style={{ fontSize: 13 }}>
              {`账号：${authSession()?.username ?? ""}`}
            </Text>
            <Text class="text-muted-foreground" style={{ fontSize: 13 }}>
              {`令牌权限：${formatScopeLabel(authSession()?.scope ?? "full")}`}
            </Text>
            {authSession()?.tokenName ? (
              <Text class="text-muted-foreground" style={{ fontSize: 13 }}>
                {`令牌名称：${authSession()?.tokenName}`}
              </Text>
            ) : null}
            <Text class="text-muted-foreground" style={{ fontSize: 13 }}>
              {`AI 能力：${
                authSession()?.features.ai
                  ? authSession()?.features.aiVision
                    ? "已启用（含 Vision）"
                    : "已启用（纯文本）"
                  : "未配置"
              }`}
            </Text>
          </View>
        </View>

        <View
          testID="library-probe-card"
          class="bg-card border border-border rounded-2xl p-5"
          style={{ gap: 12 }}
        >
          <View class="flex-row items-center justify-between">
            <Text
              class="text-foreground"
              style={{ fontSize: 15, fontWeight: 700 }}
            >
              书库连通性（GET /api/tree）
            </Text>
            <Button
              testID="btn-refresh-tree"
              onPress={() => {
                tree.refetch();
              }}
              class="px-3 py-1.5 rounded-lg bg-secondary border border-border"
            >
              <Text class="text-foreground" style={{ fontSize: 12 }}>
                刷新
              </Text>
            </Button>
          </View>

          {tree.loading() && !tree() ? (
            <Text class="text-muted-foreground" style={{ fontSize: 13 }}>
              正在读取根目录…
            </Text>
          ) : tree.error() ? (
            <View class="rounded-lg bg-danger-soft border border-danger-border px-3 py-2">
              <Text class="text-destructive" style={{ fontSize: 13 }}>
                {formatTreeError(tree.error())}
              </Text>
            </View>
          ) : tree() ? (
            <View style={{ gap: 8 }}>
              <Text class="text-foreground" style={{ fontSize: 13 }}>
                {`已读取根目录：${tree()!.folders.length} 个文件夹，${tree()!.files.length} 个文件`}
              </Text>
              {tree()!.folders.slice(0, 5).map((folder) => (
                <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
                  {`📁 ${folder.name}`}
                </Text>
              ))}
              {tree()!.files.slice(0, 5).map((file) => (
                <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
                  {`📄 ${file.name}`}
                </Text>
              ))}
            </View>
          ) : null}
        </View>
      </View>
    </Scroll>
  );
}
