import {
  BACKGROUND_JOB_ACTIVE_CODE,
  TRANSLATION_TARGET_LANG,
  type CreateTranslationJobRequest,
  type CreateTranslationJobResponse,
  type TranslateBatchRequest,
  type TranslateBatchResponse,
  type TranslationJobGetResponse,
  type TranslationJobSummary,
  type TranslationsGetResponse,
} from '../shared/translation';
import { ApiRequestError } from './api';

export class BackgroundJobActiveError extends ApiRequestError {
  readonly code = BACKGROUND_JOB_ACTIVE_CODE;
  readonly job: TranslationJobSummary;

  constructor(message: string, job: TranslationJobSummary) {
    super(message, 409);
    this.name = 'BackgroundJobActiveError';
    this.job = job;
  }
}

async function readErrorPayload(res: Response): Promise<{ error?: string; code?: string; job?: TranslationJobSummary }> {
  try {
    const data = (await res.json()) as {
      error?: unknown;
      code?: unknown;
      job?: unknown;
    };
    return {
      error: typeof data.error === 'string' && data.error ? data.error : undefined,
      code: typeof data.code === 'string' ? data.code : undefined,
      job: data.job && typeof data.job === 'object' ? (data.job as TranslationJobSummary) : undefined,
    };
  } catch {
    return {};
  }
}

async function readError(res: Response): Promise<string> {
  const payload = await readErrorPayload(res);
  return payload.error ?? `翻译请求失败（${res.status}）`;
}

export async function fetchDocTranslations(
  docPath: string,
  signal?: AbortSignal,
  since?: number,
): Promise<TranslationsGetResponse> {
  const sincePart = typeof since === 'number' && Number.isFinite(since) && since > 0 ? `&since=${Math.floor(since)}` : '';
  const url = `/api/translations?path=${encodeURIComponent(docPath)}&lang=${TRANSLATION_TARGET_LANG}${sincePart}`;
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
  if (!res.ok) {
    const payload = await readErrorPayload(res);
    if (res.status === 409 && payload.code === BACKGROUND_JOB_ACTIVE_CODE && payload.job) {
      throw new BackgroundJobActiveError(payload.error ?? '后台全篇翻译正在进行中', payload.job);
    }
    throw new ApiRequestError(payload.error ?? `翻译请求失败（${res.status}）`, res.status);
  }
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

export async function fetchTranslationJob(docPath: string, signal?: AbortSignal): Promise<TranslationJobGetResponse> {
  const url = `/api/translations/job?path=${encodeURIComponent(docPath)}&lang=${TRANSLATION_TARGET_LANG}`;
  const res = await fetch(url, { credentials: 'same-origin', signal });
  if (!res.ok) throw new ApiRequestError(await readError(res), res.status);
  return (await res.json()) as TranslationJobGetResponse;
}

export async function startBackgroundTranslation(
  body: CreateTranslationJobRequest,
  signal?: AbortSignal,
): Promise<CreateTranslationJobResponse> {
  const res = await fetch('/api/translations/jobs', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) throw new ApiRequestError(await readError(res), res.status);
  return (await res.json()) as CreateTranslationJobResponse;
}

export async function cancelBackgroundTranslation(
  jobId: string,
  signal?: AbortSignal,
): Promise<TranslationJobGetResponse> {
  const url = `/api/translations/jobs/${encodeURIComponent(jobId)}`;
  const res = await fetch(url, {
    method: 'DELETE',
    credentials: 'same-origin',
    signal,
  });
  if (!res.ok) throw new ApiRequestError(await readError(res), res.status);
  return (await res.json()) as TranslationJobGetResponse;
}
