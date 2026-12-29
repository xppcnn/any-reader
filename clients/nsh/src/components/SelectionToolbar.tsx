import { Clipboard, Overlay, Text, View } from "nsh";
import { Button } from "nsh/base";
import type { AnnotationColor, ProgressKind } from "../../../../src/shared/types";
import {
  pendingSelection,
  saveTextHighlight,
} from "../stores/annotationsStore";
import { authSession } from "../stores/authStore";
import { updateHighlightColorPref } from "../stores/prefsStore";
import { currentDocPath, currentViewerKind } from "../stores/readerStore";
import type { SelectionTrigger } from "../viewers/MdReader";

const COLORS: readonly { value: AnnotationColor; label: string; hex: string }[] = [
  { value: "yellow", label: "黄", hex: "#e6b84c" },
  { value: "green", label: "绿", hex: "#5ba373" },
  { value: "blue", label: "蓝", hex: "#5c88d6" },
];

export interface SelectionToolbarProps {
  onAskSelection?: (sel: SelectionTrigger) => void;
}

export function SelectionToolbar(props: SelectionToolbarProps) {
  const handleHighlight = async (color: AnnotationColor) => {
    const sel = pendingSelection();
    const docPath = currentDocPath();
    if (!sel || !docPath) return;
    const vk = currentViewerKind();
    const docKind: ProgressKind =
      vk === "pdf" ? "pdf" : vk === "text" ? "text" : "markdown";
    void updateHighlightColorPref(color);
    await saveTextHighlight({
      docPath,
      docKind,
      blockAnchor: sel.blockAnchor,
      fullText: sel.fullText,
      startOffset: sel.startOffset,
      endOffset: sel.endOffset,
      color,
    });
  };

  return (
    <View>
      {pendingSelection() ? (
        <Overlay
          anchor={pendingSelection()!.pageBounds}
          placement="top"
          onPressOutside={() => pendingSelection.set(null)}
          onCancel={() => pendingSelection.set(null)}
        >
          <View
            testID="selection-toolbar"
            class="flex-row items-center rounded-xl bg-popover border border-border px-2.5 py-2"
            style={{
              gap: 6,
              boxShadow: "0 8px 24px rgba(0,0,0,0.18)",
            }}
          >
            <Button
              testID="sel-copy"
              onPress={() => {
                const sel = pendingSelection();
                if (sel) void Clipboard.writeText(sel.text);
                pendingSelection.set(null);
              }}
              class="px-2.5 py-1 rounded-md bg-secondary"
            >
              <Text class="text-foreground" style={{ fontSize: 12 }}>
                复制
              </Text>
            </Button>

            {!authSession()?.readOnly ? (
              <View class="flex-row items-center" style={{ gap: 4 }}>
                {COLORS.map((c) => (
                  <Button
                    testID={`sel-hl-${c.value}`}
                    onPress={() => void handleHighlight(c.value)}
                    class="px-2 py-1 rounded-md bg-secondary flex-row items-center"
                    style={{ gap: 4 }}
                  >
                    <View
                      style={{
                        width: 10,
                        height: 10,
                        borderRadius: 5,
                        backgroundColor: c.hex,
                      }}
                    />
                    <Text class="text-foreground" style={{ fontSize: 11 }}>
                      {c.label}
                    </Text>
                  </Button>
                ))}
              </View>
            ) : null}

            {authSession()?.features.ai &&
            !authSession()?.readOnly &&
            props.onAskSelection ? (
              <Button
                testID="sel-ask-ai"
                onPress={() => {
                  const sel = pendingSelection();
                  pendingSelection.set(null);
                  if (sel) props.onAskSelection?.(sel);
                }}
                class="px-2.5 py-1 rounded-md bg-primary"
              >
                <Text
                  class="text-primary-foreground"
                  style={{ fontSize: 12, fontWeight: 600 }}
                >
                  问 AI
                </Text>
              </Button>
            ) : null}

            <Button
              testID="sel-dismiss"
              onPress={() => pendingSelection.set(null)}
              class="px-2 py-1 rounded-md"
            >
              <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
                ✕
              </Text>
            </Button>
          </View>
        </Overlay>
      ) : null}
    </View>
  );
}
