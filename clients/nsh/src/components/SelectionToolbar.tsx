import { Clipboard, Overlay, Text, View } from "nsh";
import { Button, Card, IconButton } from "shadcn-nsh";
import type { AnnotationColor, ProgressKind } from "../../../../src/shared/types";
import {
  pendingSelection,
  saveTextHighlight,
} from "../stores/annotationsStore";
import { authSession } from "../stores/authStore";
import { updateHighlightColorPref } from "../stores/prefsStore";
import { currentDocPath, currentViewerKind } from "../stores/readerStore";
import { IconCopy, IconSparkles, IconX } from "../ui/icons";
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
          <Card
            testID="selection-toolbar"
            style={{
              flexDirection: "row",
              alignItems: "center",
              paddingHorizontal: 8,
              paddingVertical: 6,
              gap: 6,
            }}
          >
            <Button
              testID="sel-copy"
              variant="ghost"
              size="sm"
              icon={IconCopy}
              onPress={() => {
                const sel = pendingSelection();
                if (sel) void Clipboard.writeText(sel.text);
                pendingSelection.set(null);
              }}
            >
              复制
            </Button>

            {!authSession()?.readOnly ? (
              <View class="flex-row items-center" style={{ gap: 4 }}>
                {COLORS.map((c) => (
                  <Button
                    testID={`sel-hl-${c.value}`}
                    variant="secondary"
                    size="sm"
                    onPress={() => void handleHighlight(c.value)}
                  >
                    <View class="flex-row items-center" style={{ gap: 4 }}>
                      <View
                        style={{
                          width: 9,
                          height: 9,
                          borderRadius: 5,
                          backgroundColor: c.hex,
                        }}
                      />
                      <Text class="text-foreground" style={{ fontSize: 12 }}>
                        {c.label}
                      </Text>
                    </View>
                  </Button>
                ))}
              </View>
            ) : null}

            {authSession()?.features.ai &&
            !authSession()?.readOnly &&
            props.onAskSelection ? (
              <Button
                testID="sel-ask-ai"
                size="sm"
                icon={IconSparkles}
                onPress={() => {
                  const sel = pendingSelection();
                  pendingSelection.set(null);
                  if (sel) props.onAskSelection?.(sel);
                }}
              >
                问 AI
              </Button>
            ) : null}

            <IconButton
              testID="sel-dismiss"
              accessibilityLabel="关闭选区工具条"
              variant="ghost"
              size="sm"
              icon={IconX}
              onPress={() => pendingSelection.set(null)}
            />
          </Card>
        </Overlay>
      ) : null}
    </View>
  );
}
