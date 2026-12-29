import { Storage } from "nsh";

export const STORAGE_KEYS = {
  serverUrl: "any-reader-nsh:server-url",
  authToken: "any-reader-nsh:token",
  themePref: "any-reader-nsh:theme",
} as const;

export type ThemePreference = "system" | "light" | "dark";

/**
 * Abstraction for sensitive token persistence.
 * M0 persists via NSH `Storage`; M3 swaps in OS Keychain / Keystore via Rust nshm
 * without modifying callers in `authStore` or `http`.
 */
export interface SecretStore {
  getToken(): Promise<string | null>;
  setToken(token: string): Promise<void>;
  clearToken(): Promise<void>;
}

export const nshStorageSecretStore: SecretStore = {
  async getToken(): Promise<string | null> {
    const val = await Storage.getItem(STORAGE_KEYS.authToken);
    return val && val.trim() ? val.trim() : null;
  },
  async setToken(token: string): Promise<void> {
    await Storage.setItem(STORAGE_KEYS.authToken, token.trim());
  },
  async clearToken(): Promise<void> {
    await Storage.removeItem(STORAGE_KEYS.authToken);
  },
};

export async function loadServerUrl(): Promise<string | null> {
  const val = await Storage.getItem(STORAGE_KEYS.serverUrl);
  return val && val.trim() ? val.trim() : null;
}

export async function saveServerUrl(url: string): Promise<void> {
  await Storage.setItem(STORAGE_KEYS.serverUrl, url);
}

export async function loadThemePref(): Promise<ThemePreference> {
  const val = await Storage.getItem(STORAGE_KEYS.themePref);
  if (val === "light" || val === "dark" || val === "system") {
    return val;
  }
  return "system";
}

export async function saveThemePref(pref: ThemePreference): Promise<void> {
  await Storage.setItem(STORAGE_KEYS.themePref, pref);
}
