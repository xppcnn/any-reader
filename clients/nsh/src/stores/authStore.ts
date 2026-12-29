import { signal } from "nsh";
import { DeviceInfo } from "any-reader-nsh-native";
import {
  DEFAULT_TOKEN_TTL_DAYS,
  normalizeTokenName,
  type AuthKind,
  type TokenScope,
} from "../../../../src/shared/auth";
import type { FeatureFlags, MeResponse } from "../../../../src/shared/types";
import {
  exchangeDeviceToken,
  fetchMe,
  HttpError,
  revokeCurrentToken,
} from "../services/http";
import {
  loadServerUrl,
  saveServerUrl,
  type SecretStore,
} from "../services/storage";
import { resolveDefaultSecretStore } from "../services/nativeBridge";
import { normalizeServerUrl } from "../utils/url";

export type AuthPhase =
  | "booting"
  | "unauthenticated"
  | "authenticated"
  | "degraded_503";

export interface AuthSession {
  serverUrl: string;
  token: string;
  username: string;
  authKind: AuthKind;
  scope: TokenScope;
  readOnly: boolean;
  tokenId?: string;
  tokenName?: string;
  expiresAt?: number | null;
  features: FeatureFlags;
}

export const authPhase = signal<AuthPhase>("booting");
export const authSession = signal<AuthSession | null>(null);
export const savedServerUrl = signal<string>("");
export const authError = signal<string | null>(null);
export const authBusy = signal<boolean>(false);
export const degradedMessage = signal<string | null>(null);

const secretStore: SecretStore = resolveDefaultSecretStore();

type SessionEval =
  | { ok: true; session: AuthSession }
  | { ok: false; kind: "unauthorized" | "forbidden_scope"; error: string };

export function evaluateMeResponse(
  serverUrl: string,
  token: string,
  me: MeResponse,
): SessionEval {
  if (!me.authenticated || !me.username) {
    return {
      ok: false,
      kind: "unauthorized",
      error: "凭据无效或已过期，请重新登录",
    };
  }

  const scope: TokenScope = me.scope ?? "full";
  if (scope === "clip") {
    return {
      ok: false,
      kind: "forbidden_scope",
      error:
        "当前令牌仅具备 clip（剪藏写入）权限，无法用于阅读器登录；请使用 read 或 full 权限令牌。",
    };
  }

  return {
    ok: true,
    session: {
      serverUrl,
      token,
      username: me.username,
      authKind: me.authKind ?? "bearer",
      scope,
      readOnly: scope === "read",
      tokenId: me.tokenId,
      tokenName: me.tokenName,
      expiresAt: me.expiresAt ?? null,
      features: me.features ?? { ai: false, aiVision: false },
    },
  };
}

export async function bootstrapAuth(): Promise<void> {
  authPhase.set("booting");
  authError.set(null);
  degradedMessage.set(null);

  const [storedUrl, storedToken] = await Promise.all([
    loadServerUrl(),
    secretStore.getToken(),
  ]);

  if (storedUrl) {
    savedServerUrl.set(storedUrl);
  }

  if (!storedUrl || !storedToken) {
    authSession.set(null);
    authPhase.set("unauthenticated");
    return;
  }

  const normalized = normalizeServerUrl(storedUrl);
  if (!normalized.ok) {
    authSession.set(null);
    authError.set(normalized.error);
    authPhase.set("unauthenticated");
    return;
  }

  try {
    const me = await fetchMe(normalized.url, storedToken);
    const evaluated = evaluateMeResponse(normalized.url, storedToken, me);
    if (!evaluated.ok) {
      await secretStore.clearToken();
      authSession.set(null);
      authError.set(evaluated.error);
      authPhase.set("unauthenticated");
      return;
    }
    authSession.set(evaluated.session);
    authPhase.set("authenticated");
  } catch (err) {
    if (err instanceof HttpError) {
      if (err.status === 401) {
        await secretStore.clearToken();
        authSession.set(null);
        authError.set("登录凭据已失效，请重新登录");
        authPhase.set("unauthenticated");
        return;
      }
      if (err.status === 503 || err.isNetworkError || err.status >= 500) {
        // Keep local token intact on transient 503 / network / 5xx errors
        authSession.set(null);
        degradedMessage.set(
          err.status === 503
            ? "服务端鉴权暂不可用（503），本地凭据已保留，请稍后重试。"
            : `${err.message}，本地凭据已保留，请稍后重试。`,
        );
        authPhase.set("degraded_503");
        return;
      }
      authSession.set(null);
      authError.set(err.message);
      authPhase.set("unauthenticated");
      return;
    }
    authSession.set(null);
    degradedMessage.set("连接服务器时出现异常，本地凭据已保留，请稍后重试。");
    authPhase.set("degraded_503");
  }
}

export async function loginWithPassword(input: {
  rawServerUrl: string;
  username: string;
  password: string;
  deviceName?: string;
}): Promise<boolean> {
  authError.set(null);
  const normalized = normalizeServerUrl(input.rawServerUrl);
  if (!normalized.ok) {
    authError.set(normalized.error);
    return false;
  }

  const username = input.username.trim();
  if (!username) {
    authError.set("请输入用户名");
    return false;
  }
  if (!input.password) {
    authError.set("请输入密码");
    return false;
  }

  const name =
    normalizeTokenName(input.deviceName) ??
    normalizeTokenName(DeviceInfo.defaultName()) ??
    "Any Reader Native";

  authBusy.set(true);
  try {
    const created = await exchangeDeviceToken(normalized.url, {
      username,
      password: input.password,
      name,
      scope: "full",
      expiresInDays: DEFAULT_TOKEN_TTL_DAYS,
    });

    const me = await fetchMe(normalized.url, created.token);
    const evaluated = evaluateMeResponse(normalized.url, created.token, me);
    if (!evaluated.ok) {
      authError.set(evaluated.error);
      return false;
    }

    await saveServerUrl(normalized.url);
    await secretStore.setToken(created.token);
    savedServerUrl.set(normalized.url);
    authSession.set(evaluated.session);
    authPhase.set("authenticated");
    return true;
  } catch (err) {
    authError.set(
      err instanceof Error ? err.message : "登录失败，请检查服务器地址与凭据",
    );
    return false;
  } finally {
    authBusy.set(false);
  }
}

export async function loginWithPat(input: {
  rawServerUrl: string;
  pat: string;
}): Promise<boolean> {
  authError.set(null);
  const normalized = normalizeServerUrl(input.rawServerUrl);
  if (!normalized.ok) {
    authError.set(normalized.error);
    return false;
  }

  const token = input.pat.trim();
  if (!token) {
    authError.set("请输入个人访问令牌 (PAT)");
    return false;
  }

  authBusy.set(true);
  try {
    const me = await fetchMe(normalized.url, token);
    const evaluated = evaluateMeResponse(normalized.url, token, me);
    if (!evaluated.ok) {
      authError.set(evaluated.error);
      return false;
    }

    await saveServerUrl(normalized.url);
    await secretStore.setToken(token);
    savedServerUrl.set(normalized.url);
    authSession.set(evaluated.session);
    authPhase.set("authenticated");
    return true;
  } catch (err) {
    authError.set(
      err instanceof Error ? err.message : "令牌验证失败，请检查服务器地址与令牌",
    );
    return false;
  } finally {
    authBusy.set(false);
  }
}

export async function logout(): Promise<void> {
  const current = authSession();
  authBusy.set(true);
  authError.set(null);
  try {
    if (current) {
      try {
        await revokeCurrentToken(current.serverUrl, current.token);
      } catch {
        // Best-effort revoke; always clear local credentials on explicit logout
      }
    }
    await secretStore.clearToken();
    authSession.set(null);
    authPhase.set("unauthenticated");
  } finally {
    authBusy.set(false);
  }
}

export async function clearDegradedAndRelogin(): Promise<void> {
  await secretStore.clearToken();
  authSession.set(null);
  degradedMessage.set(null);
  authError.set(null);
  authPhase.set("unauthenticated");
}
