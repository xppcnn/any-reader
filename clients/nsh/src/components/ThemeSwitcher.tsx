import { Text, View } from "nsh";
import { Button } from "nsh/base";
import type { ThemePreference } from "../services/storage";
import { themePref, updateThemePref } from "../stores/prefsStore";

const OPTIONS: readonly { value: ThemePreference; label: string; testID: string }[] = [
  { value: "system", label: "跟随系统", testID: "theme-system" },
  { value: "light", label: "暖纸", testID: "theme-light" },
  { value: "dark", label: "墨夜", testID: "theme-dark" },
];

export function ThemeSwitcher() {
  return (
    <View
      class="flex-row items-center rounded-lg bg-secondary border border-border p-1"
      style={{ gap: 4 }}
    >
      {OPTIONS.map((opt) => (
        <Button
          testID={opt.testID}
          selected={themePref() === opt.value}
          onPress={() => {
            void updateThemePref(opt.value);
          }}
          class={
            themePref() === opt.value
              ? "px-2.5 py-1 rounded-md bg-card border border-border"
              : "px-2.5 py-1 rounded-md"
          }
        >
          <Text
            class={
              themePref() === opt.value
                ? "text-foreground"
                : "text-muted-foreground"
            }
            style={{
              fontSize: 12,
              fontWeight: themePref() === opt.value ? 600 : 400,
            }}
          >
            {opt.label}
          </Text>
        </Button>
      ))}
    </View>
  );
}
