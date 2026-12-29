import { Storage } from "nsh";
import type { AnnotationColor } from "../../../../src/shared/types";

export const STORAGE_KEYS = {
  serverUrl: "any-reader-nsh:server-url",
  authToken: "any-reader-nsh:token",
  themePref: "any-reader-nsh:theme",
  fontSize: "any-reader-nsh:font-size",
  readingWidth: "any-reader-nsh:reading-width",
  highlightColor: "any-reader-nsh:highlight-color",
} as const;

export type ThemePreference = "system" | "light" | "dark";
export type FontSizePreset = "sm" | "md" | "lg" | "xl";
export type ReadingWidthPreset = "narrow" | "medium" | "wide";

/**
 * Abstraction for sensitive token persistence.
 * M0–M2 persists via NSH `Storage`; M3 swaps in OS Keychain / Keystore via Rust nshm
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
  if (val === "light" || val === "dark" || val === "system") return val;
  return "system";
}

export async function saveThemePref(pref: ThemePreference): Promise<void> {
  await Storage.setItem(STORAGE_KEYS.themePref, pref);
}

export async function loadFontSizePref(): Promise<FontSizePreset> {
  const val = await Storage.getItem(STORAGE_KEYS.fontSize);
  if (val === "sm" || val === "md" || val === "lg" || val === "xl") return val;
  return "md";
}

export async function saveFontSizePref(size: FontSizePreset): Promise<void> {
  await Storage.setItem(STORAGE_KEYS.fontSize, size);
}

export async function loadReadingWidthPref(): Promise<ReadingWidthPreset> {
  const val = await Storage.getItem(STORAGE_KEYS.readingWidth);
  if (val === "narrow" || val === "medium" || val === "wide") return val;
  return "medium";
}

export async function saveReadingWidthPref(
  width: ReadingWidthPreset,
): Promise<void> {
  await Storage.setItem(STORAGE_KEYS.readingWidth, width);
}

export async function loadHighlightColorPref(): Promise<AnnotationColor> {
  const val = await Storage.getItem(STORAGE_KEYS.highlightColor);
  if (val === "yellow" || val === "green" || val === "blue") return val;
  return "yellow";
}

export async function saveHighlightColorPref(
  color: AnnotationColor,
): Promise<void> {
  await Storage.setItem(STORAGE_KEYS.highlightColor, color);
}
