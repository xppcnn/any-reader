import type { ApiError, LoginResponse, MeResponse, TreeResponse } from '../shared/types';
import type {
  CreatePatRequest,
  CreateTokenResponse,
  ListTokensResponse,
  RevokeTokenResponse,
} from '../shared/auth';
import { decodeTextBytes } from '../shared/text-encoding';

export class ApiRequestError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
  }
}

async function request(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(input, init);
  } catch (error) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new ApiRequestError('当前离线，联网后可继续阅读', 0);
    }
    if (error instanceof ApiRequestError) throw error;
    throw new ApiRequestError('网络错误，请检查连接后重试', 0);
  }
}

async function readErrorMessage(res: Response): Promise<string> {
  try {
    const data = (await res.json()) as Partial<ApiError>;
    if (typeof data.error === 'string' && data.error) return data.error;
  } catch {
    // fall through to status message
  }
  return `请求失败（${res.status}）`;
}

export async function fetchMe(): Promise<MeResponse> {
  const res = await request('/api/auth/me', { credentials: 'same-origin' });
  if (!res.ok) throw new ApiRequestError(await readErrorMessage(res), res.status);
  return (await res.json()) as MeResponse;
}

export async function login(username: string, password: string): Promise<LoginResponse> {
  const res = await request('/api/auth/login', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  if (!res.ok) throw new ApiRequestError(await readErrorMessage(res), res.status);
  return (await res.json()) as LoginResponse;
}

export async function logout(): Promise<void> {
  await request('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
}

export async function fetchTree(prefix: string, cursor?: string): Promise<TreeResponse> {
  const params = new URLSearchParams();
  if (prefix) params.set('prefix', prefix);
  if (cursor) params.set('cursor', cursor);
  const query = params.toString();
  const res = await request(`/api/tree${query ? `?${query}` : ''}`, { credentials: 'same-origin' });
  if (!res.ok) throw new ApiRequestError(await readErrorMessage(res), res.status);
  return (await res.json()) as TreeResponse;
}

export async function fetchFileText(path: string): Promise<string> {
  const res = await request(`/api/file?path=${encodeURIComponent(path)}`, { credentials: 'same-origin' });
  if (!res.ok) throw new ApiRequestError(await readErrorMessage(res), res.status);
  return decodeTextBytes(new Uint8Array(await res.arrayBuffer()));
}

export async function deleteFile(path: string): Promise<void> {
  const res = await request(`/api/file?path=${encodeURIComponent(path)}`, {
    method: 'DELETE',
    credentials: 'same-origin',
  });
  if (!res.ok) throw new ApiRequestError(await readErrorMessage(res), res.status);
}

export async function deleteFolder(prefix: string): Promise<{ deletedCount: number }> {
  const res = await request(`/api/folder?prefix=${encodeURIComponent(prefix)}`, {
    method: 'DELETE',
    credentials: 'same-origin',
  });
  if (!res.ok) throw new ApiRequestError(await readErrorMessage(res), res.status);
  return (await res.json()) as { deletedCount: number };
}

import type {
  ProgressGetResponse,
  ProgressListResponse,
  ProgressPutRequest,
  ProgressPutResponse,
  UploadResponse,
} from '../shared/types';

export async function fetchProgress(path: string): Promise<ProgressGetResponse> {
  const res = await request(`/api/progress?path=${encodeURIComponent(path)}`, { credentials: 'same-origin' });
  if (!res.ok) throw new ApiRequestError(await readErrorMessage(res), res.status);
  return (await res.json()) as ProgressGetResponse;
}

export async function fetchAllProgress(): Promise<ProgressListResponse> {
  const res = await request('/api/progress', { credentials: 'same-origin' });
  if (!res.ok) throw new ApiRequestError(await readErrorMessage(res), res.status);
  return (await res.json()) as ProgressListResponse;
}

export async function saveProgress(
  body: ProgressPutRequest,
  options: { keepalive?: boolean } = {},
): Promise<ProgressPutResponse> {
  const res = await request('/api/progress', {
    method: 'PUT',
    credentials: 'same-origin',
    keepalive: options.keepalive,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new ApiRequestError(await readErrorMessage(res), res.status);
  return (await res.json()) as ProgressPutResponse;
}

export async function deleteProgress(path: string): Promise<void> {
  const res = await request(`/api/progress?path=${encodeURIComponent(path)}`, {
    method: 'DELETE',
    credentials: 'same-origin',
  });
  if (!res.ok) throw new ApiRequestError(await readErrorMessage(res), res.status);
}

export function uploadFile(
  path: string,
  file: Blob,
  options: { onProgress?: (loaded: number, total: number) => void; signal?: AbortSignal } = {},
): Promise<UploadResponse> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', `/api/upload?path=${encodeURIComponent(path)}`);
    xhr.withCredentials = true;
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) options.onProgress?.(event.loaded, event.total);
    };
    xhr.onload = () => {
      let data: unknown = null;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        data = null;
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(data as UploadResponse);
      } else {
        const message =
          data && typeof data === 'object' && 'error' in data && typeof (data as { error: unknown }).error === 'string'
            ? (data as { error: string }).error
            : `上传失败（${xhr.status}）`;
        reject(new ApiRequestError(message, xhr.status));
      }
    };
    xhr.onerror = () => reject(new ApiRequestError('网络错误，上传失败', 0));
    xhr.onabort = () => reject(new ApiRequestError('已取消', 0));
    if (options.signal) {
      if (options.signal.aborted) {
        reject(new ApiRequestError('已取消', 0));
        return;
      }
      options.signal.addEventListener('abort', () => xhr.abort(), { once: true });
    }
    xhr.send(file);
  });
}

import type {
  Annotation,
  AnnotationCreateRequest,
  AnnotationCreateResponse,
  AnnotationListResponse,
  AnnotationUpdateRequest,
  AnnotationUpdateResponse,
} from '../shared/types';

export async function fetchAnnotations(options: { path?: string; q?: string; limit?: number } = {}): Promise<Annotation[]> {
  const params = new URLSearchParams();
  if (options.path !== undefined) params.set('path', options.path);
  if (options.q) params.set('q', options.q);
  if (options.limit !== undefined) params.set('limit', String(options.limit));
  const query = params.toString();
  const res = await request(`/api/annotations${query ? `?${query}` : ''}`, { credentials: 'same-origin' });
  if (!res.ok) throw new ApiRequestError(await readErrorMessage(res), res.status);
  const data = (await res.json()) as AnnotationListResponse;
  return data.annotations;
}

export async function createAnnotation(body: AnnotationCreateRequest): Promise<Annotation> {
  const res = await request('/api/annotations', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new ApiRequestError(await readErrorMessage(res), res.status);
  return ((await res.json()) as AnnotationCreateResponse).annotation;
}

export async function updateAnnotation(id: string, body: AnnotationUpdateRequest): Promise<Annotation> {
  const res = await request(`/api/annotations/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new ApiRequestError(await readErrorMessage(res), res.status);
  return ((await res.json()) as AnnotationUpdateResponse).annotation;
}

export async function deleteAnnotation(id: string): Promise<void> {
  const res = await request(`/api/annotations/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    credentials: 'same-origin',
  });
  if (!res.ok) throw new ApiRequestError(await readErrorMessage(res), res.status);
}

import type { AskRequest, QaCreateRequest, QaCreateResponse, QaHistoryEntry, QaListResponse } from '../shared/types';

export async function fetchQaHistory(path: string, limit = 50): Promise<QaHistoryEntry[]> {
  const params = new URLSearchParams({ path, limit: String(limit) });
  const res = await request(`/api/qa?${params.toString()}`, { credentials: 'same-origin' });
  if (!res.ok) throw new ApiRequestError(await readErrorMessage(res), res.status);
  return ((await res.json()) as QaListResponse).entries;
}

export async function createQaEntry(body: QaCreateRequest): Promise<QaHistoryEntry> {
  const res = await request('/api/qa', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new ApiRequestError(await readErrorMessage(res), res.status);
  return ((await res.json()) as QaCreateResponse).entry;
}

export async function deleteQaEntry(id: string): Promise<void> {
  const res = await request(`/api/qa/${encodeURIComponent(id)}`, { method: 'DELETE', credentials: 'same-origin' });
  if (!res.ok) throw new ApiRequestError(await readErrorMessage(res), res.status);
}

export interface AskStreamHandlers {
  onDelta: (text: string) => void;
  onError?: (message: string) => void;
  onDone?: () => void;
}

/** Calls POST /api/ai/ask and consumes the normalized SSE delta stream. */
export async function askAi(body: AskRequest, handlers: AskStreamHandlers, signal?: AbortSignal): Promise<void> {
  const res = await request('/api/ai/ask', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) throw new ApiRequestError(await readErrorMessage(res), res.status);
  if (!res.body) throw new ApiRequestError('AI 响应为空', 0);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const processLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) return;
    const raw = trimmed.slice(5).trim();
    if (!raw) return;
    try {
      const event = JSON.parse(raw) as { delta?: unknown; done?: unknown; error?: unknown };
      if (typeof event.error === 'string' && event.error) handlers.onError?.(event.error);
      else if (typeof event.delta === 'string') handlers.onDelta(event.delta);
      else if (event.done === true) handlers.onDone?.();
    } catch {
      // ignore malformed SSE events
    }
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newline = buffer.indexOf('\n');
      while (newline >= 0) {
        processLine(buffer.slice(0, newline));
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf('\n');
      }
    }
    if (buffer) processLine(buffer);
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // already released
    }
  }
}


export async function fetchApiTokens(includeRevoked = false): Promise<ListTokensResponse> {
  const query = includeRevoked ? '?includeRevoked=1' : '';
  const res = await request(`/api/auth/tokens${query}`, { credentials: 'same-origin' });
  if (!res.ok) throw new ApiRequestError(await readErrorMessage(res), res.status);
  return (await res.json()) as ListTokensResponse;
}

export async function createPatToken(payload: CreatePatRequest): Promise<CreateTokenResponse> {
  const res = await request('/api/auth/tokens', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new ApiRequestError(await readErrorMessage(res), res.status);
  return (await res.json()) as CreateTokenResponse;
}

export async function revokeApiTokenById(id: string): Promise<RevokeTokenResponse> {
  const res = await request(`/api/auth/tokens/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    credentials: 'same-origin',
  });
  if (!res.ok) throw new ApiRequestError(await readErrorMessage(res), res.status);
  return (await res.json()) as RevokeTokenResponse;
}
