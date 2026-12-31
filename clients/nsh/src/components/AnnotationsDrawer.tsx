import { Clipboard, signal, Text, View } from "nsh";
import {
  Button,
  Card,
  CardContent,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Input,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "shadcn-nsh";
import type { Annotation } from "../../../../src/shared/types";
import {
  docAnnotations,
  patchAnnotationItem,
  removeAnnotationItem,
} from "../stores/annotationsStore";
import { authSession } from "../stores/authStore";
import { annotationsDrawerOpen, isDesktop } from "../stores/navStore";
import { requestDocJump } from "../stores/readerStore";
import {
  IconCopy,
  IconEdit,
  IconHighlighter,
  IconTrash,
} from "../ui/icons";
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
    <Card testID={`ann-card-${props.annotation.id}`}>
      <CardContent style={{ gap: 8, paddingVertical: 12 }}>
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
          <View class="flex-row items-center" style={{ gap: 4 }}>
            {props.annotation.blockAnchor ||
            props.annotation.quote ||
            props.annotation.assetKey ? (
              <Button
                variant="ghost"
                size="sm"
                onPress={() => {
                  requestDocJump({
                    anchor: props.annotation.blockAnchor || undefined,
                    quote: props.annotation.quote || undefined,
                    assetKey: props.annotation.assetKey || undefined,
                    startOffset:
                      props.annotation.targetType === "text"
                        ? props.annotation.startOffset
                        : undefined,
                  });
                  annotationsDrawerOpen.set(false);
                }}
              >
                定位
              </Button>
            ) : null}
            {!authSession()?.readOnly ? (
              <Button
                variant="ghost"
                size="sm"
                icon={IconEdit}
                onPress={() => {
                  draft.set(props.annotation.note);
                  editing.update((v) => !v);
                }}
              >
                笔记
              </Button>
            ) : null}
            {!authSession()?.readOnly ? (
              <Button
                testID={`btn-del-ann-${props.annotation.id}`}
                variant="ghost"
                size="sm"
                icon={IconTrash}
                onPress={() => void removeAnnotationItem(props.annotation.id)}
              >
                删除
              </Button>
            ) : null}
          </View>
        </View>

        <View class="flex-row items-stretch" style={{ gap: 8 }}>
          <View
            style={{
              width: 2.5,
              borderRadius: 2,
              marginVertical: 2,
              backgroundColor:
                COLOR_DOT[props.annotation.color] ?? "#e6b84c",
            }}
          />
          <Text
            class="text-foreground flex-1"
            style={{ fontSize: 13, lineHeight: 20 }}
          >
            {props.annotation.quote || props.annotation.assetKey}
          </Text>
        </View>

        {props.annotation.note && !editing() ? (
          <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
            {`笔记：${props.annotation.note}`}
          </Text>
        ) : null}

        {editing() ? (
          <View style={{ gap: 8 }}>
            <Input
              size="sm"
              value={draft()}
              placeholder="记录思考或批注…"
              onValueChange={(v) => draft.set(v)}
            />
            <View class="flex-row" style={{ gap: 6 }}>
              <Button
                size="sm"
                onPress={async () => {
                  await patchAnnotationItem(props.annotation.id, {
                    note: draft(),
                  });
                  editing.set(false);
                }}
              >
                保存
              </Button>
              <Button
                variant="outline"
                size="sm"
                onPress={() => editing.set(false)}
              >
                取消
              </Button>
            </View>
          </View>
        ) : null}
      </CardContent>
    </Card>
  );
}

export function AnnotationsDrawer() {
  const exported = signal(false);

  return (
    <Sheet
      open={annotationsDrawerOpen()}
      onOpenChange={(open) => annotationsDrawerOpen.set(open)}
    >
      <SheetContent
        side={isDesktop() ? "right" : "bottom"}
        accessibilityLabel="本文摘录与高亮"
        style={isDesktop() ? { width: 380, maxWidth: "92%" } : { maxHeight: "78%" }}
      >
        <SheetHeader
          action={
            docAnnotations().length > 0 ? (
              <Button
                testID="btn-export-doc-anns"
                variant="outline"
                size="sm"
                icon={IconCopy}
                onPress={() => {
                  const md = buildAnnotationsMarkdown(docAnnotations());
                  void Clipboard.writeText(md).then(() => {
                    exported.set(true);
                    setTimeout(() => exported.set(false), 1800);
                  });
                }}
              >
                {exported() ? "已复制" : "导出 MD"}
              </Button>
            ) : undefined
          }
        >
          <SheetTitle>{`本文摘录（${docAnnotations().length}）`}</SheetTitle>
          <SheetDescription>
            划选正文即可添加三色高亮与批注
          </SheetDescription>
        </SheetHeader>

        <View style={{ gap: 10 }}>
          {docAnnotations().length === 0 ? (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon" icon={IconHighlighter} />
                <EmptyTitle>暂无摘录</EmptyTitle>
                <EmptyDescription>
                  在正文中划选任意段落即可保存三色高亮与笔记。
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            docAnnotations().map((ann) => (
              <AnnotationItemCard annotation={ann} />
            ))
          )}
        </View>
      </SheetContent>
    </Sheet>
  );
}
