import { defineTheme, selectTheme } from "shadcn-nsh/theme";
import { shadcn } from "shadcn-nsh/themes/shadcn";

/**
 * Any Reader brand theme built on `shadcn-nsh`:
 * preserves the exact Warm Paper (light) & Ink Night (dark) palette from
 * `src/client/index.css` while inheriting shadcn-nsh's polished surfaces,
 * focus rings, hover states, elevation, and component recipes.
 */
export const anyReaderTheme = defineTheme({
  id: "any-reader",
  label: "Any Reader (Warm Paper / Ink Night)",
  extends: shadcn.spec,
  tokens: {
    radius: { modal: 16 },
    fixed: { scrim: "rgba(31, 31, 29, 0.38)" },
    light: {
      background: "#faf9f5",
      card: "#fffdf9",
      popover: "#fffdf9",
      muted: "#f5f3ed",
      foreground: "#1f1f1d",
      "muted-foreground": "#6b6860",
      primary: "#2c5282",
      "primary-foreground": "#ffffff",
      secondary: "#edeae1",
      accent: "#e8eef6",
      border: "#e6e2d8",
      line: "#e6e2d8",
      input: "#e0dcd1",
      ring: "#2c5282",
      info: "#2c5282",
      success: "#3d7355",
      warning: "#9a6b1f",
      destructive: "#a33a32",
    },
    dark: {
      background: "#141517",
      card: "#1d1f23",
      popover: "#1d1f23",
      muted: "#191b1f",
      foreground: "#e4e2dc",
      "muted-foreground": "#96938b",
      primary: "#7aa2f7",
      "primary-foreground": "#0e1218",
      secondary: "#25272d",
      accent: "#1e2a3e",
      border: "#2a2c32",
      line: "#2a2c32",
      input: "#32353d",
      ring: "#7aa2f7",
      info: "#7aa2f7",
      success: "#8fc7a2",
      warning: "#e0b76a",
      destructive: "#ec8f84",
    },
    tintAlpha: { light: 0.12, dark: 0.16 },
  },
  surfaces: {
    chrome: {
      light: { background: "#f3f1ea", border: "#e6e2d8" },
      dark: { background: "#1b1c20", border: "#2a2c32" },
    },
    inset: {
      light: { background: "#f5f3ed" },
      dark: { background: "#191b1f" },
    },
    overlay: { background: "card" },
  },
  controls: {
    button: {
      secondary: {
        face: "secondary",
        hover: { light: "#e5e1d6", dark: "#2d3038" },
        press: { light: "#dcd7ca", dark: "#353942" },
      },
      outline: {
        hover: { light: "#edeae1", dark: "#25272d" },
        press: { light: "#e5e1d6", dark: "#2d3038" },
      },
    },
  },
});

let themeInitialized = false;

export function applyAnyReaderTheme(): void {
  if (themeInitialized) return;
  themeInitialized = true;
  selectTheme(anyReaderTheme);
}
