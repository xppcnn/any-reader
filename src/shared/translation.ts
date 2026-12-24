export type TranslationMode = 'original' | 'bilingual' | 'translated';
export type ActiveTranslationMode = 'bilingual' | 'translated';
export type TranslationTargetLang = 'zh';
export type TranslationSegmentKind = 'heading' | 'paragraph' | 'list' | 'quote' | 'table' | 'caption';

export const TRANSLATION_PROMPT_VERSION = 1;
export const TRANSLATION_TARGET_LANG: TranslationTargetLang = 'zh';
export const MAX_TRANSLATE_BATCH_ITEMS = 10;
export const MAX_TRANSLATE_ITEM_CHARS = 3000;
export const MAX_TRANSLATE_BATCH_CHARS = 6000;
export const CLIENT_BATCH_MAX_ITEMS = 6;
export const CLIENT_BATCH_MAX_CHARS = 2400;
export const MAX_TRANSLATION_JOB_ITEMS = 300;
export const MAX_TRANSLATION_JOB_BODY_BYTES = 512 * 1024;
export const JOB_BATCH_MAX_ITEMS = 6;
export const JOB_BATCH_MAX_CHARS = 2400;
export const BACKGROUND_JOB_ACTIVE_CODE = 'BACKGROUND_JOB_ACTIVE';

export type TranslationJobStatus = 'queued' | 'running' | 'done' | 'partial' | 'failed' | 'cancelled';

export interface TranslationJobSummary {
  id: string;
  docPath: string;
  targetLang: TranslationTargetLang;
  status: TranslationJobStatus;
  totalCount: number;
  doneCount: number;
  failedCount: number;
  error: string;
  createdAt: number;
  updatedAt: number;
}

export interface CreateTranslationJobRequest {
  docPath: string;
  targetLang: TranslationTargetLang;
  items: TranslateBatchItemInput[];
}

export interface CreateTranslationJobResponse {
  job: TranslationJobSummary | null;
  created: boolean;
  alreadyCached: boolean;
}

export interface TranslationJobGetResponse {
  job: TranslationJobSummary | null;
}

export function isActiveTranslationJobStatus(status: TranslationJobStatus | undefined | null): boolean {
  return status === 'queued' || status === 'running';
}

export interface TranslateBatchItemInput {
  hash?: string;
  text: string;
  kind: TranslationSegmentKind;
}

export interface TranslateBatchRequest {
  docPath: string;
  targetLang: TranslationTargetLang;
  items: TranslateBatchItemInput[];
}

export interface TranslateBatchResponse {
  translations: Record<string, string>;
  failed: string[];
  cached: string[];
}

export interface TranslationsGetResponse {
  items: Record<string, string>;
  promptVersion: number;
  serverTime?: number;
}

const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const PLACEHOLDER_RE = /\{\{[CM]\d+\}\}/g;
const URL_RE = /https?:\/\/\S+/gi;
const HAN_RE = /\p{Script=Han}/gu;
const KANA_RE = /[\p{Script=Hiragana}\p{Script=Katakana}]/gu;
const HANGUL_RE = /\p{Script=Hangul}/gu;
const LATIN_RE = /[A-Za-z]/g;
const LATIN_WORD_RE = /[A-Za-z]+/g;

/** Normalizes source text before hashing and translating so trivial whitespace changes keep cache hits. */
export function normalizeTranslationSource(text: string): string {
  return text
    .replace(CONTROL_CHARS, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .trim();
}

/** Stable 16-hex hash shared identically by client and Worker for D1 cache keys. */
export function hashTranslationSource(text: string): string {
  const normalized = normalizeTranslationSource(text).replace(/\s+/g, ' ');
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < normalized.length; i += 1) {
    const code = normalized.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ code, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

/**
 * Returns true when a normalized segment contains enough foreign prose (EN / JP / KR) for translation to ZH.
 * Skips pure Chinese paragraphs, Chinese technical prose with embedded English terms, code-only placeholders, URLs, and numbers.
 */
export function shouldTranslateEnToZh(text: string): boolean {
  const stripped = normalizeTranslationSource(text)
    .replace(PLACEHOLDER_RE, ' ')
    .replace(URL_RE, ' ')
    .trim();
  if (!stripped) return false;

  const kanaCount = stripped.match(KANA_RE)?.length ?? 0;
  const hangulCount = stripped.match(HANGUL_RE)?.length ?? 0;
  if (kanaCount >= 2 || hangulCount >= 2) return true;

  const latinCount = stripped.match(LATIN_RE)?.length ?? 0;
  if (latinCount < 2) return false;
  const hanCount = stripped.match(HAN_RE)?.length ?? 0;
  if (hanCount === 0) return true;

  // Chinese technical prose often embeds long English identifiers/acronyms (e.g. "React Server Components 在 SSR 时的 hydration 机制").
  const latinWords = stripped.match(LATIN_WORD_RE)?.length ?? 0;
  if (hanCount >= 3 && hanCount / (hanCount + latinWords) >= 0.35) return false;

  const hanRatio = (hanCount * 2) / (latinCount + hanCount * 2);
  return hanRatio < 0.4;
}
