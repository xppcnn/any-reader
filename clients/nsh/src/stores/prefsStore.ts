import { computed, setColorScheme, signal } from "nsh";
import type { AnnotationColor } from "../../../../src/shared/types";
import {
  loadFontSizePref,
  loadHighlightColorPref,
  loadReadingWidthPref,
  loadThemePref,
  saveFontSizePref,
  saveHighlightColorPref,
  saveReadingWidthPref,
  saveThemePref,
  type FontSizePreset,
  type ReadingWidthPreset,
  type ThemePreference,
} from "../services/storage";

export const themePref = signal<ThemePreference>("system");
export const fontSizePref = signal<FontSizePreset>("md");
export const readingWidthPref = signal<ReadingWidthPreset>("medium");
export const highlightColorPref = signal<AnnotationColor>("yellow");

export const FONT_SIZE_PT: Record<FontSizePreset, number> = {
  sm: 15,
  md: 16,
  lg: 18,
  xl: 20,
};

export const READING_WIDTH_PT: Record<ReadingWidthPreset, number> = {
  narrow: 640,
  medium: 760,
  wide: 920,
};

export const readingFontSize = computed(() => FONT_SIZE_PT[fontSizePref()]);
export const readingMaxWidth = computed(
  () => READING_WIDTH_PT[readingWidthPref()],
);

export async function initPrefs(): Promise<void> {
  const [theme, fontSize, width, hlColor] = await Promise.all([
    loadThemePref(),
    loadFontSizePref(),
    loadReadingWidthPref(),
    loadHighlightColorPref(),
  ]);
  themePref.set(theme);
  if (theme !== "system") {
    setColorScheme(theme);
  }
  fontSizePref.set(fontSize);
  readingWidthPref.set(width);
  highlightColorPref.set(hlColor);
}

export async function updateThemePref(next: ThemePreference): Promise<void> {
  themePref.set(next);
  setColorScheme(next);
  await saveThemePref(next);
}

export async function updateFontSizePref(next: FontSizePreset): Promise<void> {
  fontSizePref.set(next);
  await saveFontSizePref(next);
}

export async function updateReadingWidthPref(
  next: ReadingWidthPreset,
): Promise<void> {
  readingWidthPref.set(next);
  await saveReadingWidthPref(next);
}

export async function updateHighlightColorPref(
  next: AnnotationColor,
): Promise<void> {
  highlightColorPref.set(next);
  await saveHighlightColorPref(next);
}
