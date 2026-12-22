import {
  TRANSLATION_TARGET_LANG,
  type TranslateBatchRequest,
  type TranslateBatchResponse,
  type TranslationsGetResponse,
} from '../shared/translation';
import { ApiRequestError } from './api';

async function readError(res: Response): Promise<string> {
  try {
    const data = (await res.json()) as { error?: unknown };
    if (typeof data.error === 'string' && data.error) return data.error;
  } catch {
    // ignore malformed error body
  }
  return `翻译请求失败（${res.status}）`;
}

export async function fetchDocTranslations(docPath: string, signal?: AbortSignal): Promise<TranslationsGetResponse> {
  const url = `/api/translations?path=${encodeURIComponent(docPath)}&lang=${TRANSLATION_TARGET_LANG}`;
  const res = await fetch(url, { credentials: 'same-origin', signal });
  if (!res.ok) throw new ApiRequestError(await readError(res), res.status);
  return (await res.json()) as TranslationsGetResponse;
}

export async function translateDocBatch(
  body: TranslateBatchRequest,
  signal?: AbortSignal,
): Promise<TranslateBatchResponse> {
  const res = await fetch('/api/translations/batch', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) throw new ApiRequestError(await readError(res), res.status);
  return (await res.json()) as TranslateBatchResponse;
}

export async function deleteDocTranslations(docPath: string, signal?: AbortSignal): Promise<void> {
  const url = `/api/translations?path=${encodeURIComponent(docPath)}&lang=${TRANSLATION_TARGET_LANG}`;
  const res = await fetch(url, {
    method: 'DELETE',
    credentials: 'same-origin',
    signal,
  });
  if (!res.ok) throw new ApiRequestError(await readError(res), res.status);
}
