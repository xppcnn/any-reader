import type { ClipRecord, ClipsResponse } from '../shared/clips';
import { ApiRequestError } from './api';
async function clipRequest(input: string, init?: RequestInit): Promise<Response> {
  let res: Response;
  try { res = await fetch(input, { credentials: 'same-origin', ...init }); }
  catch { throw new ApiRequestError('网络错误，收藏内容尚未提交，请重试', 0); }
  if (!res.ok) {
    let message = `请求失败（${res.status}）`;
    try { const body = await res.json() as { error?: string }; if (body.error) message = body.error; } catch { /* ignore */ }
    throw new ApiRequestError(message, res.status);
  }
  return res;
}
export async function fetchClips(includeArchived = false): Promise<ClipRecord[]> {
  const url = includeArchived ? '/api/clips?archived=1' : '/api/clips';
  return ((await (await clipRequest(url)).json()) as ClipsResponse).clips;
}
export async function createClip(url: string): Promise<{ clip: ClipRecord; created: boolean }> {
  return await (await clipRequest('/api/clips', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) })).json();
}
export async function retryClip(id: string): Promise<ClipRecord> {
  return ((await (await clipRequest(`/api/clips/${id}/retry`, { method: 'POST' })).json()) as { clip: ClipRecord }).clip;
}
export async function archiveClipImages(id: string): Promise<ClipRecord> {
  return ((await (await clipRequest(`/api/clips/${id}/archive-images`, { method: 'POST' })).json()) as { clip: ClipRecord }).clip;
}
export async function saveClipContent(id: string, markdown: string): Promise<ClipRecord> {
  return ((await (await clipRequest(`/api/clips/${id}/content`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ markdown }) })).json()) as { clip: ClipRecord }).clip;
}
export async function archiveClip(id: string, archived: boolean): Promise<ClipRecord> {
  return ((await (await clipRequest(`/api/clips/${id}/archive`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ archived }) })).json()) as { clip: ClipRecord }).clip;
}
export async function deleteClip(id: string): Promise<void> {
  await clipRequest(`/api/clips/${id}`, { method: 'DELETE' });
}
