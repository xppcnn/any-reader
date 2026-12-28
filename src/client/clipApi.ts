import type { ClipReadFilter, ClipRecord, ClipSourceKind, ClipsResponse } from '../shared/clips';
import { ApiRequestError } from './api';

async function clipRequest(input: string, init?: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(input, { credentials: 'same-origin', ...init });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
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

export interface FetchClipsOptions {
  archived?: 'active' | 'archived' | 'all';
  tags?: string[];
  untagged?: boolean;
  hasFile?: boolean;
  q?: string;
  source?: ClipSourceKind;
  status?: 'failed';
  read?: ClipReadFilter;
  limit?: number;
  offset?: number;
  signal?: AbortSignal;
}

export async function fetchClipsPage(options: FetchClipsOptions = {}): Promise<ClipsResponse> {
  const params = new URLSearchParams();
  if (options.archived === 'archived') params.set('archived', 'only');
  else if (options.archived === 'all') params.set('archived', '1');
  if (options.untagged) {
    params.set('untagged', '1');
  } else if (options.tags && options.tags.length > 0) {
    for (const tag of options.tags) params.append('tag', tag);
  }
  if (options.hasFile) params.set('hasFile', '1');
  if (options.q?.trim()) params.set('q', options.q.trim());
  if (options.source) params.set('source', options.source);
  if (options.status) params.set('status', options.status);
  if (options.read) params.set('read', options.read);
  if (options.limit !== undefined) params.set('limit', String(options.limit));
  if (options.offset !== undefined && options.offset > 0) params.set('offset', String(options.offset));
  const query = params.toString();
  const url = query ? `/api/clips?${query}` : '/api/clips';
  return (await (await clipRequest(url, options.signal ? { signal: options.signal } : undefined)).json()) as ClipsResponse;
}

export async function fetchClips(includeArchived = false): Promise<ClipRecord[]> {
  const res = await fetchClipsPage({ archived: includeArchived ? 'all' : 'active' });
  return res.clips;
}

export async function createClip(url: string, tags?: string[]): Promise<{ clip: ClipRecord; created: boolean }> {
  const body = tags && tags.length > 0 ? { url, tags } : { url };
  return (await (
    await clipRequest('/api/clips', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  ).json()) as { clip: ClipRecord; created: boolean };
}

export async function updateClipTags(id: string, tags: string[]): Promise<ClipRecord> {
  return (
    (await (
      await clipRequest(`/api/clips/${id}/tags`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tags }),
      })
    ).json()) as { clip: ClipRecord }
  ).clip;
}

export async function autoTagClip(id: string): Promise<{ clip: ClipRecord; addedTags: string[] }> {
  return (await (await clipRequest(`/api/clips/${id}/auto-tag`, { method: 'POST' })).json()) as {
    clip: ClipRecord;
    addedTags: string[];
  };
}

export async function renameClipTag(from: string, to: string): Promise<{ ok: true; from: string; to: string }> {
  return (await (
    await clipRequest('/api/clip-tags', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to }),
    })
  ).json()) as { ok: true; from: string; to: string };
}

export async function deleteClipTag(tag: string): Promise<void> {
  await clipRequest(`/api/clip-tags?tag=${encodeURIComponent(tag)}`, { method: 'DELETE' });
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
