declare global {
  interface Env {
    AUTH_USERNAME?: string;
    AUTH_PASSWORD?: string;
    SESSION_SECRET?: string;
    DB: D1Database;
  }
}

export {};
