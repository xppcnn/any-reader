import type {
  CreateDeviceTokenRequest,
  CreateTokenResponse,
  RevokeTokenResponse,
} from "../../../../src/shared/auth";
import type { MeResponse, TreeResponse } from "../../../../src/shared/types";

export class HttpError extends Error {
  readonly status: number;
  readonly isNetworkError: boolean;

  constructor(status: number, message: string, isNetworkError = false) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.isNetworkError = isNetworkError;
  }
}

export interface ApiFetchOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  token?: string;
  body?: unknown;
  signal?: AbortSignal;
}

export async function apiFetch<T>(
  serverUrl: string,
  path: string,
  options: ApiFetchOptions = {},
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: "application/json",
  };
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  let encodedBody: string | undefined;
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    encodedBody = JSON.stringify(options.body);
  }

  let response: Response;
  try {
    response = await fetch(`${serverUrl}${path}`, {
      method: options.method ?? "GET",
      headers,
      body: encodedBody,
      signal: options.signal,
    });
  } catch (err) {
    const detail = err instanceof Error && err.message ? `（${err.message}）` : "";
    throw new HttpError(0, `无法连接到服务器${detail}`, true);
  }

  const rawText = await response.text();
  let parsed: unknown = null;
  if (rawText) {
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = null;
    }
  }

  if (!response.ok) {
    const serverMessage =
      parsed &&
      typeof parsed === "object" &&
      "error" in parsed &&
      typeof (parsed as { error?: unknown }).error === "string"
        ? (parsed as { error: string }).error
        : null;
    const fallback =
      response.status === 401
        ? "认证失败或凭据已过期"
        : response.status === 403
          ? "当前令牌权限不足"
          : response.status === 503
            ? "服务暂不可用（503）"
            : `请求失败（HTTP ${response.status}）`;
    throw new HttpError(response.status, serverMessage || fallback, false);
  }

  return parsed as T;
}

export function exchangeDeviceToken(
  serverUrl: string,
  payload: CreateDeviceTokenRequest,
): Promise<CreateTokenResponse> {
  return apiFetch<CreateTokenResponse>(serverUrl, "/api/auth/token", {
    method: "POST",
    body: payload,
  });
}

export function fetchMe(serverUrl: string, token: string): Promise<MeResponse> {
  return apiFetch<MeResponse>(serverUrl, "/api/auth/me", {
    method: "GET",
    token,
  });
}

export function revokeCurrentToken(
  serverUrl: string,
  token: string,
): Promise<RevokeTokenResponse> {
  return apiFetch<RevokeTokenResponse>(serverUrl, "/api/auth/token/revoke", {
    method: "POST",
    token,
  });
}

export function fetchRootTree(
  serverUrl: string,
  token: string,
  signal?: AbortSignal,
): Promise<TreeResponse> {
  return apiFetch<TreeResponse>(serverUrl, "/api/tree", {
    method: "GET",
    token,
    signal,
  });
}
