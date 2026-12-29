import { Clipboard, Scroll, signal, Text, View } from "nsh";
import { Button, Input, Sheet } from "nsh/base";
import type { Annotation } from "../../../../src/shared/types";
import {
  docAnnotations,
  patchAnnotationItem,
  removeAnnotationItem,
} from "../stores/annotationsStore";
import { authSession } from "../stores/authStore";
import { annotationsDrawerOpen, isDesktop } from "../stores/navStore";
import { docJumpTargetAnchor } from "../stores/readerStore";
import { buildAnnotationsMarkdown } from "../utils/annotations";
import { formatRelativeTime } from "../utils/progress";

const COLOR_DOT: Record<string, string> = {
  yellow: "#e6b84c",
  green: "#5ba373",
  blue: "#5c88d6",
};

function AnnotationItemCard(props: { annotation: Annotation }) {
  const editing = signal(false);
  const draft = signal(props.annotation.note);

  return (
    <View
      testID={`ann-card-${props.annotation.id}`}
      class="rounded-xl bg-muted border border-border p-3"
      style={{ gap: 8 }}
    >
      <View class="flex-row items-center justify-between" style={{ gap: 6 }}>
        <View class="flex-row items-center" style={{ gap: 6 }}>
          <View
            style={{
              width: 8,
              height: 8,
              borderRadius: 4,
              backgroundColor: COLOR_DOT[props.annotation.color] ?? "#e6b84c",
            }}
          />
          <Text class="text-muted-foreground" style={{ fontSize: 11 }}>
            {formatRelativeTime(props.annotation.updatedAt)}
          </Text>
        </View>
        <View class="flex-row items-center" style={{ gap: 6 }}>
          {props.annotation.blockAnchor ? (
            <Button
              onPress={() => {
                docJumpTargetAnchor.set(props.annotation.blockAnchor);
                annotationsDrawerOpen.set(false);
              }}
              class="px-2 py-0.5 rounded bg-card border border-border"
            >
              <Text class="text-primary" style={{ fontSize: 11 }}>
                定位
              </Text>
            </Button>
          ) : null}
          {!authSession()?.readOnly ? (
            <Button
              onPress={() => {
                draft.set(props.annotation.note);
                editing.update((v) => !v);
              }}
              class="px-2 py-0.5 rounded bg-card border border-border"
            >
              <Text class="text-foreground" style={{ fontSize: 11 }}>
                笔记
              </Text>
            </Button>
          ) : null}
          {!authSession()?.readOnly ? (
            <Button
              testID={`btn-del-ann-${props.annotation.id}`}
              onPress={() => void removeAnnotationItem(props.annotation.id)}
              class="px-2 py-0.5 rounded bg-danger-soft"
            >
              <Text class="text-destructive" style={{ fontSize: 11 }}>
                删除
              </Text>
            </Button>
          ) : null}
        </View>
      </View>

      <Text
        class="text-foreground border-l-2 border-primary pl-2.5"
        style={{ fontSize: 13, lineHeight: 20 }}
      >
        {props.annotation.quote || props.annotation.assetKey}
      </Text>

      {props.annotation.note && !editing() ? (
        <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
          {`笔记：${props.annotation.note}`}
        </Text>
      ) : null}

      {editing() ? (
        <View style={{ gap: 6 }}>
          <Input
            value={draft()}
            placeholder="记录思考或批注…"
            onChange={(e) => draft.set(e.value)}
            class="w-full px-2.5 py-1.5 rounded-lg bg-card border border-border text-foreground"
            style={{ fontSize: 12 }}
          />
          <View class="flex-row" style={{ gap: 6 }}>
            <Button
              onPress={async () => {
                await patchAnnotationItem(props.annotation.id, {
                  note: draft(),
                });
                editing.set(false);
              }}
              class="px-3 py-1 rounded-md bg-primary"
            >
              <Text class="text-primary-foreground" style={{ fontSize: 11 }}>
                保存
              </Text>
            </Button>
            <Button
              onPress={() => editing.set(false)}
              class="px-3 py-1 rounded-md bg-card border border-border"
            >
              <Text class="text-foreground" style={{ fontSize: 11 }}>
                取消
              </Text>
            </Button>
          </View>
        </View>
      ) : null}
    </View>
  );
}

export function AnnotationsDrawer() {
  const exported = signal(false);

  return (
    <Sheet
      open={annotationsDrawerOpen()}
      side={isDesktop() ? "right" : "bottom"}
      accessibilityLabel="本文摘录与高亮"
      onOpenChange={(e) => annotationsDrawerOpen.set(e.open)}
      backdropStyle={{ backgroundColor: "rgba(0,0,0,0.36)" }}
      popupClass="bg-card border-l border-border"
      popupStyle={
        isDesktop()
          ? { width: 360, maxWidth: "90%", height: "100%" }
          : { maxHeight: "75%", borderTopLeftRadius: 16, borderTopRightRadius: 16 }
      }
    >
      <View class="flex-1">
        <View class="flex-row items-center justify-between px-4 py-3 border-b border-border">
          <Text
            class="text-foreground"
            style={{ fontSize: 15, fontWeight: 700 }}
          >
            {`本文摘录（${docAnnotations().length}）`}
          </Text>
          <View class="flex-row items-center" style={{ gap: 6 }}>
            {docAnnotations().length > 0 ? (
              <Button
                testID="btn-export-doc-anns"
                onPress={() => {
                  const md = buildAnnotationsMarkdown(docAnnotations());
                  void Clipboard.writeText(md).then(() => {
                    exported.set(true);
                    setTimeout(() => exported.set(false), 1800);
                  });
                }}
                class="px-2.5 py-1 rounded-md bg-secondary border border-border"
              >
                <Text class="text-foreground" style={{ fontSize: 11 }}>
                  {exported() ? "已复制 MD" : "导出 MD"}
                </Text>
              </Button>
            ) : null}
            <Button
              onPress={() => annotationsDrawerOpen.set(false)}
              class="px-2.5 py-1 rounded-md bg-secondary border border-border"
            >
              <Text class="text-foreground" style={{ fontSize: 11 }}>
                关闭
              </Text>
            </Button>
          </View>
        </View>

        <Scroll class="flex-1" contentStyle={{ padding: 14, gap: 10 }}>
          {docAnnotations().length === 0 ? (
            <View class="py-10 items-center" style={{ gap: 4 }}>
              <Text class="text-muted-foreground" style={{ fontSize: 13 }}>
                暂无摘录
              </Text>
              <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
                在正文中划选文字即可添加三色高亮与笔记。
              </Text>
            </View>
          ) : (
            docAnnotations().map((ann) => (
              <AnnotationItemCard annotation={ann} />
            ))
          )}
        </Scroll>
      </View>
    </Sheet>
  );
}
