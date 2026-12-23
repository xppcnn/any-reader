import type { ActiveTranslationMode } from '../../shared/translation';
import type { TranslationStats } from './controller';

const ACTIVE_MODE_KEY = 'any-reader:tr-active-mode';

export function readPreferredTranslationMode(): ActiveTranslationMode {
  try {
    const raw = window.localStorage.getItem(ACTIVE_MODE_KEY);
    if (raw === 'translated' || raw === 'bilingual') return raw;
  } catch {
    // ignore unavailable storage
  }
  return 'bilingual';
}

export function savePreferredTranslationMode(mode: ActiveTranslationMode): void {
  try {
    window.localStorage.setItem(ACTIVE_MODE_KEY, mode);
  } catch {
    // ignore unavailable storage
  }
}

export const EMPTY_TRANSLATION_STATS: TranslationStats = {
  total: 0,
  done: 0,
  loading: 0,
  failed: 0,
  busy: false,
  cacheLoaded: false,
  error: null,
  backgroundJob: null,
  jobSubmitting: false,
  jobNotice: null,
};
