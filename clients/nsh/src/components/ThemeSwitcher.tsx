import {
  SegmentedControl,
  SegmentedControlItem,
} from "shadcn-nsh/segmented-control";
import type { ThemePreference } from "../services/storage";
import { themePref, updateThemePref } from "../stores/prefsStore";
import { IconMonitor, IconMoon, IconSun } from "../ui/icons";

export function ThemeSwitcher() {
  return (
    <SegmentedControl
      size="sm"
      value={themePref()}
      onValueChange={(next) => {
        if (next === "system" || next === "light" || next === "dark") {
          void updateThemePref(next as ThemePreference);
        }
      }}
    >
      <SegmentedControlItem
        testID="theme-system"
        value="system"
        icon={IconMonitor}
      >
        系统
      </SegmentedControlItem>
      <SegmentedControlItem
        testID="theme-light"
        value="light"
        icon={IconSun}
      >
        暖纸
      </SegmentedControlItem>
      <SegmentedControlItem
        testID="theme-dark"
        value="dark"
        icon={IconMoon}
      >
        墨夜
      </SegmentedControlItem>
    </SegmentedControl>
  );
}
