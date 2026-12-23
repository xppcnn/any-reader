declare global {
  interface Env {
    AUTH_USERNAME?: string;
    AUTH_PASSWORD?: string;
    SESSION_SECRET?: string;
    AI_BASE_URL?: string;
    AI_MODEL?: string;
    AI_API_KEY?: string;
    DB: D1Database;
    CLIPS_QUEUE?: Queue<import('./clips').ClipJob>;
    TRANSLATIONS_QUEUE?: Queue<import('./translation-jobs').TranslationQueueMessage>;
    CLIP_ALLOWED_HOSTS?: string;
  }
}

export {};
