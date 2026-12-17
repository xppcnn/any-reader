import type { ApiError, LoginResponse, MeResponse, TreeResponse } from '../shared/types';

export class ApiRequestError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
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
  const res = await fetch('/api/auth/me', { credentials: 'same-origin' });
  if (!res.ok) throw new ApiRequestError(await readErrorMessage(res), res.status);
  return (await res.json()) as MeResponse;
}

export async function login(username: string, password: string): Promise<LoginResponse> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  if (!res.ok) throw new ApiRequestError(await readErrorMessage(res), res.status);
  return (await res.json()) as LoginResponse;
}

export async function logout(): Promise<void> {
  await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
}

export async function fetchTree(prefix: string): Promise<TreeResponse> {
  const query = prefix ? `?prefix=${encodeURIComponent(prefix)}` : '';
  const res = await fetch(`/api/tree${query}`, { credentials: 'same-origin' });
  if (!res.ok) throw new ApiRequestError(await readErrorMessage(res), res.status);
  return (await res.json()) as TreeResponse;
}

export async function fetchFileText(path: string): Promise<string> {
  const res = await fetch(`/api/file?path=${encodeURIComponent(path)}`, { credentials: 'same-origin' });
  if (!res.ok) throw new ApiRequestError(await readErrorMessage(res), res.status);
  return res.text();
}
