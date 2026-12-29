import { setColorScheme, signal } from "nsh";
import {
  loadThemePref,
  saveThemePref,
  type ThemePreference,
} from "../services/storage";

export const themePref = signal<ThemePreference>("system");

export async function initPrefs(): Promise<void> {
  const saved = await loadThemePref();
  themePref.set(saved);
  setColorScheme(saved);
}

export async function updateThemePref(next: ThemePreference): Promise<void> {
  themePref.set(next);
  setColorScheme(next);
  await saveThemePref(next);
}
