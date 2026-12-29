import type {
  CreateDeviceTokenRequest,
  CreateTokenResponse,
  RevokeTokenResponse,
} from "../../../../src/shared/auth";
import type {
  ClipReadFilter,
  ClipRecord,
  ClipSourceKind,
  ClipsResponse,
} from "../../../../src/shared/clips";
import { decodeTextBytes } from "../../../../src/shared/text-encoding";
import type {
  CreateTranslationJobRequest,
  CreateTranslationJobResponse,
  TranslateBatchRequest,
  TranslateBatchResponse,
  TranslationJobGetResponse,
  TranslationsGetResponse,
} from "../../../../src/shared/translation";
import type {
  Annotation,
  AnnotationCreateRequest,
  AnnotationCreateResponse,
  AnnotationListResponse,
  AnnotationUpdateRequest,
  AnnotationUpdateResponse,
  MeResponse,
  ProgressGetResponse,
  ProgressListResponse,
  ProgressPutRequest,
  ProgressPutResponse,
  QaCreateRequest,
  QaCreateResponse,
  QaListResponse,
  TreeResponse,
  UploadResponse,
} from "../../../../src/shared/types";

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
    const detail =
      err instanceof Error && err.message ? `（${err.message}）` : "";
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

// ── Auth ───────────────────────────────────────────────────────────────────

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

// ── Library & Files ────────────────────────────────────────────────────────

export function fetchTree(
  serverUrl: string,
  token: string,
  prefix = "",
  cursor?: string,
  signal?: AbortSignal,
): Promise<TreeResponse> {
  const params = new URLSearchParams();
  if (prefix) params.set("prefix", prefix);
  if (cursor) params.set("cursor", cursor);
  const qs = params.toString();
  return apiFetch<TreeResponse>(
    serverUrl,
    qs ? `/api/tree?${qs}` : "/api/tree",
    { method: "GET", token, signal },
  );
}

export function fetchRootTree(
  serverUrl: string,
  token: string,
  signal?: AbortSignal,
): Promise<TreeResponse> {
  return fetchTree(serverUrl, token, "", undefined, signal);
}

export interface FileBytesResult {
  bytes: Uint8Array;
  contentType: string;
  etag: string | null;
}

export async function fetchFileBytes(
  serverUrl: string,
  token: string,
  path: string,
  signal?: AbortSignal,
): Promise<FileBytesResult> {
  let response: Response;
  try {
    response = await fetch(
      `${serverUrl}/api/file?path=${encodeURIComponent(path)}`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
        signal,
      },
    );
  } catch (err) {
    const detail =
      err instanceof Error && err.message ? `（${err.message}）` : "";
    throw new HttpError(0, `无法连接到服务器${detail}`, true);
  }

  if (!response.ok) {
    let message = `文件加载失败（HTTP ${response.status}）`;
    try {
      const data = (await response.json()) as { error?: string };
      if (typeof data.error === "string" && data.error) message = data.error;
    } catch {
      // ignore non-json error body
    }
    throw new HttpError(response.status, message, false);
  }

  const buffer = await response.arrayBuffer();
  return {
    bytes: new Uint8Array(buffer),
    contentType:
      response.headers.get("content-type") ?? "application/octet-stream",
    etag: response.headers.get("etag"),
  };
}

export async function fetchFileText(
  serverUrl: string,
  token: string,
  path: string,
  signal?: AbortSignal,
  customDecoder?: (bytes: Uint8Array) => string,
): Promise<{ text: string; bytes: Uint8Array; etag: string | null }> {
  const { bytes, etag } = await fetchFileBytes(serverUrl, token, path, signal);
  const text = customDecoder ? customDecoder(bytes) : decodeTextBytes(bytes);
  return { text, bytes, etag };
}

export function deleteLibraryFile(
  serverUrl: string,
  token: string,
  path: string,
): Promise<{ ok: true }> {
  return apiFetch<{ ok: true }>(
    serverUrl,
    `/api/file?path=${encodeURIComponent(path)}`,
    { method: "DELETE", token },
  );
}

export function deleteLibraryFolder(
  serverUrl: string,
  token: string,
  prefix: string,
): Promise<{ deletedCount: number }> {
  return apiFetch<{ deletedCount: number }>(
    serverUrl,
    `/api/folder?prefix=${encodeURIComponent(prefix)}`,
    { method: "DELETE", token },
  );
}

export async function uploadBinaryFile(
  serverUrl: string,
  token: string,
  path: string,
  data: Uint8Array,
  signal?: AbortSignal,
): Promise<UploadResponse> {
  let response: Response;
  try {
    response = await fetch(
      `${serverUrl}/api/upload?path=${encodeURIComponent(path)}`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/octet-stream",
        },
        body: data,
        signal,
      },
    );
  } catch (err) {
    const detail =
      err instanceof Error && err.message ? `（${err.message}）` : "";
    throw new HttpError(0, `上传失败：无法连接服务器${detail}`, true);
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
    const msg =
      parsed &&
      typeof parsed === "object" &&
      "error" in parsed &&
      typeof (parsed as { error?: unknown }).error === "string"
        ? (parsed as { error: string }).error
        : `上传失败（HTTP ${response.status}）`;
    throw new HttpError(response.status, msg, false);
  }
  return parsed as UploadResponse;
}

// ── Reading Progress ───────────────────────────────────────────────────────

export function fetchProgress(
  serverUrl: string,
  token: string,
  path: string,
  signal?: AbortSignal,
): Promise<ProgressGetResponse> {
  return apiFetch<ProgressGetResponse>(
    serverUrl,
    `/api/progress?path=${encodeURIComponent(path)}`,
    { method: "GET", token, signal },
  );
}

export function fetchAllProgress(
  serverUrl: string,
  token: string,
  limit?: number,
  signal?: AbortSignal,
): Promise<ProgressListResponse> {
  const qs = limit ? `?limit=${limit}` : "";
  return apiFetch<ProgressListResponse>(serverUrl, `/api/progress${qs}`, {
    method: "GET",
    token,
    signal,
  });
}

export function saveProgress(
  serverUrl: string,
  token: string,
  body: ProgressPutRequest,
): Promise<ProgressPutResponse> {
  return apiFetch<ProgressPutResponse>(serverUrl, "/api/progress", {
    method: "PUT",
    token,
    body,
  });
}

export function deleteProgress(
  serverUrl: string,
  token: string,
  path: string,
): Promise<{ ok: true }> {
  return apiFetch<{ ok: true }>(
    serverUrl,
    `/api/progress?path=${encodeURIComponent(path)}`,
    { method: "DELETE", token },
  );
}

// ── Annotations & Q&A ──────────────────────────────────────────────────────

export function fetchAnnotations(
  serverUrl: string,
  token: string,
  options: { path?: string; q?: string; limit?: number } = {},
  signal?: AbortSignal,
): Promise<AnnotationListResponse> {
  const params = new URLSearchParams();
  if (options.path) params.set("path", options.path);
  if (options.q?.trim()) params.set("q", options.q.trim());
  if (options.limit !== undefined) params.set("limit", String(options.limit));
  const qs = params.toString();
  return apiFetch<AnnotationListResponse>(
    serverUrl,
    qs ? `/api/annotations?${qs}` : "/api/annotations",
    { method: "GET", token, signal },
  );
}

export function createAnnotation(
  serverUrl: string,
  token: string,
  body: AnnotationCreateRequest,
): Promise<AnnotationCreateResponse> {
  return apiFetch<AnnotationCreateResponse>(serverUrl, "/api/annotations", {
    method: "POST",
    token,
    body,
  });
}

export function updateAnnotation(
  serverUrl: string,
  token: string,
  id: string,
  body: AnnotationUpdateRequest,
): Promise<AnnotationUpdateResponse> {
  return apiFetch<AnnotationUpdateResponse>(
    serverUrl,
    `/api/annotations/${encodeURIComponent(id)}`,
    { method: "PATCH", token, body },
  );
}

export function deleteAnnotation(
  serverUrl: string,
  token: string,
  id: string,
): Promise<{ ok: true }> {
  return apiFetch<{ ok: true }>(
    serverUrl,
    `/api/annotations/${encodeURIComponent(id)}`,
    { method: "DELETE", token },
  );
}

export function fetchQaHistory(
  serverUrl: string,
  token: string,
  path: string,
  signal?: AbortSignal,
): Promise<QaListResponse> {
  return apiFetch<QaListResponse>(
    serverUrl,
    `/api/qa?path=${encodeURIComponent(path)}`,
    { method: "GET", token, signal },
  );
}

export function createQaEntry(
  serverUrl: string,
  token: string,
  body: QaCreateRequest,
): Promise<QaCreateResponse> {
  return apiFetch<QaCreateResponse>(serverUrl, "/api/qa", {
    method: "POST",
    token,
    body,
  });
}

export function deleteQaEntry(
  serverUrl: string,
  token: string,
  id: string,
): Promise<{ ok: true }> {
  return apiFetch<{ ok: true }>(
    serverUrl,
    `/api/qa/${encodeURIComponent(id)}`,
    { method: "DELETE", token },
  );
}

// ── Translations ───────────────────────────────────────────────────────────

export function fetchTranslations(
  serverUrl: string,
  token: string,
  docPath: string,
  signal?: AbortSignal,
): Promise<TranslationsGetResponse> {
  return apiFetch<TranslationsGetResponse>(
    serverUrl,
    `/api/translations?path=${encodeURIComponent(docPath)}&lang=zh`,
    { method: "GET", token, signal },
  );
}

export function translateBatch(
  serverUrl: string,
  token: string,
  body: TranslateBatchRequest,
  signal?: AbortSignal,
): Promise<TranslateBatchResponse> {
  return apiFetch<TranslateBatchResponse>(
    serverUrl,
    "/api/translations/batch",
    { method: "POST", token, body, signal },
  );
}

export function clearDocTranslations(
  serverUrl: string,
  token: string,
  docPath: string,
): Promise<{ ok: true }> {
  return apiFetch<{ ok: true }>(
    serverUrl,
    `/api/translations?path=${encodeURIComponent(docPath)}&lang=zh`,
    { method: "DELETE", token },
  );
}

export function fetchTranslationJob(
  serverUrl: string,
  token: string,
  docPath: string,
  signal?: AbortSignal,
): Promise<TranslationJobGetResponse> {
  return apiFetch<TranslationJobGetResponse>(
    serverUrl,
    `/api/translations/job?path=${encodeURIComponent(docPath)}&lang=zh`,
    { method: "GET", token, signal },
  );
}

export function createTranslationJob(
  serverUrl: string,
  token: string,
  body: CreateTranslationJobRequest,
): Promise<CreateTranslationJobResponse> {
  return apiFetch<CreateTranslationJobResponse>(
    serverUrl,
    "/api/translations/jobs",
    { method: "POST", token, body },
  );
}

export function cancelTranslationJob(
  serverUrl: string,
  token: string,
  jobId: string,
): Promise<{ ok: true }> {
  return apiFetch<{ ok: true }>(
    serverUrl,
    `/api/translations/jobs/${encodeURIComponent(jobId)}`,
    { method: "DELETE", token },
  );
}

// ── Clips ──────────────────────────────────────────────────────────────────

export interface FetchClipsOptions {
  archived?: "active" | "archived" | "all";
  tags?: string[];
  untagged?: boolean;
  hasFile?: boolean;
  q?: string;
  source?: ClipSourceKind;
  status?: "failed";
  read?: ClipReadFilter;
  limit?: number;
  offset?: number;
  signal?: AbortSignal;
}

export function fetchClipsPage(
  serverUrl: string,
  token: string,
  options: FetchClipsOptions = {},
): Promise<ClipsResponse> {
  const params = new URLSearchParams();
  if (options.archived === "archived") params.set("archived", "only");
  else if (options.archived === "all") params.set("archived", "1");
  if (options.untagged) {
    params.set("untagged", "1");
  } else if (options.tags && options.tags.length > 0) {
    for (const tag of options.tags) params.append("tag", tag);
  }
  if (options.hasFile) params.set("hasFile", "1");
  if (options.q?.trim()) params.set("q", options.q.trim());
  if (options.source) params.set("source", options.source);
  if (options.status) params.set("status", options.status);
  if (options.read) params.set("read", options.read);
  if (options.limit !== undefined) params.set("limit", String(options.limit));
  if (options.offset !== undefined && options.offset > 0) {
    params.set("offset", String(options.offset));
  }
  const qs = params.toString();
  return apiFetch<ClipsResponse>(
    serverUrl,
    qs ? `/api/clips?${qs}` : "/api/clips",
    { method: "GET", token, signal: options.signal },
  );
}

export function createClip(
  serverUrl: string,
  token: string,
  url: string,
  tags?: string[],
): Promise<{ clip: ClipRecord; created: boolean }> {
  const body = tags && tags.length > 0 ? { url, tags } : { url };
  return apiFetch<{ clip: ClipRecord; created: boolean }>(
    serverUrl,
    "/api/clips",
    { method: "POST", token, body },
  );
}

export async function updateClipTags(
  serverUrl: string,
  token: string,
  id: string,
  tags: string[],
): Promise<ClipRecord> {
  const res = await apiFetch<{ clip: ClipRecord }>(
    serverUrl,
    `/api/clips/${encodeURIComponent(id)}/tags`,
    { method: "PUT", token, body: { tags } },
  );
  return res.clip;
}

export function autoTagClip(
  serverUrl: string,
  token: string,
  id: string,
): Promise<{ clip: ClipRecord; addedTags: string[] }> {
  return apiFetch<{ clip: ClipRecord; addedTags: string[] }>(
    serverUrl,
    `/api/clips/${encodeURIComponent(id)}/auto-tag`,
    { method: "POST", token },
  );
}

export async function retryClip(
  serverUrl: string,
  token: string,
  id: string,
): Promise<ClipRecord> {
  const res = await apiFetch<{ clip: ClipRecord }>(
    serverUrl,
    `/api/clips/${encodeURIComponent(id)}/retry`,
    { method: "POST", token },
  );
  return res.clip;
}

export async function refetchClip(
  serverUrl: string,
  token: string,
  id: string,
): Promise<ClipRecord> {
  const res = await apiFetch<{ clip: ClipRecord }>(
    serverUrl,
    `/api/clips/${encodeURIComponent(id)}/refetch`,
    { method: "POST", token },
  );
  return res.clip;
}

export async function archiveClipImages(
  serverUrl: string,
  token: string,
  id: string,
): Promise<ClipRecord> {
  const res = await apiFetch<{ clip: ClipRecord }>(
    serverUrl,
    `/api/clips/${encodeURIComponent(id)}/archive-images`,
    { method: "POST", token },
  );
  return res.clip;
}

export async function archiveClip(
  serverUrl: string,
  token: string,
  id: string,
  archived: boolean,
): Promise<ClipRecord> {
  const res = await apiFetch<{ clip: ClipRecord }>(
    serverUrl,
    `/api/clips/${encodeURIComponent(id)}/archive`,
    { method: "PATCH", token, body: { archived } },
  );
  return res.clip;
}

export function deleteClip(
  serverUrl: string,
  token: string,
  id: string,
): Promise<{ ok: true }> {
  return apiFetch<{ ok: true }>(
    serverUrl,
    `/api/clips/${encodeURIComponent(id)}`,
    { method: "DELETE", token },
  );
}

export type { Annotation };
