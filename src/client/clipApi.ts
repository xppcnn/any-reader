import type { ClipRecord, ClipsResponse } from '../shared/clips';
import { ApiRequestError } from './api';

async function clipRequest(input: string, init?: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(input, { credentials: 'same-origin', ...init });
  } catch {
    throw new ApiRequestError('网络错误，收藏内容尚未提交，请重试', 0);
  }
  if (!res.ok) {
    let message = `请求失败（${res.status}）`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) message = body.error;
    } catch {
      /* ignore */
    }
    throw new ApiRequestError(message, res.status);
  }
  return res;
}

export async function fetchClipsPage(
  options: { archived?: 'active' | 'archived' | 'all'; limit?: number; offset?: number } = {},
): Promise<ClipsResponse> {
  const params = new URLSearchParams();
  if (options.archived === 'archived') params.set('archived', 'only');
  else if (options.archived === 'all') params.set('archived', '1');
  if (options.limit !== undefined) params.set('limit', String(options.limit));
  if (options.offset !== undefined && options.offset > 0) params.set('offset', String(options.offset));
  const query = params.toString();
  const url = query ? `/api/clips?${query}` : '/api/clips';
  return (await (await clipRequest(url)).json()) as ClipsResponse;
}

export async function fetchClips(includeArchived = false): Promise<ClipRecord[]> {
  const res = await fetchClipsPage({ archived: includeArchived ? 'all' : 'active' });
  return res.clips;
}

export async function createClip(url: string): Promise<{ clip: ClipRecord; created: boolean }> {
  return (await (
    await clipRequest('/api/clips', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    })
  ).json()) as { clip: ClipRecord; created: boolean };
}

export async function retryClip(id: string): Promise<ClipRecord> {
  return ((await (await clipRequest(`/api/clips/${id}/retry`, { method: 'POST' })).json()) as { clip: ClipRecord }).clip;
}

export async function refetchClip(id: string): Promise<ClipRecord> {
  return ((await (await clipRequest(`/api/clips/${id}/refetch`, { method: 'POST' })).json()) as { clip: ClipRecord }).clip;
}

export async function archiveClipImages(id: string): Promise<ClipRecord> {
  return (
    (await (await clipRequest(`/api/clips/${id}/archive-images`, { method: 'POST' })).json()) as { clip: ClipRecord }
  ).clip;
}

export async function saveClipContent(id: string, markdown: string, title?: string): Promise<ClipRecord> {
  return (
    (await (
      await clipRequest(`/api/clips/${id}/content`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(title ? { markdown, title } : { markdown }),
      })
    ).json()) as { clip: ClipRecord }
  ).clip;
}

export async function archiveClip(id: string, archived: boolean): Promise<ClipRecord> {
  return (
    (await (
      await clipRequest(`/api/clips/${id}/archive`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ archived }),
      })
    ).json()) as { clip: ClipRecord }
  ).clip;
}

export async function deleteClip(id: string): Promise<void> {
  await clipRequest(`/api/clips/${id}`, { method: 'DELETE' });
}
