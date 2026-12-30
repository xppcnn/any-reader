import { Scroll, Text, View } from "nsh";
import { Badge, Icon, Pressable } from "shadcn-nsh";
import { colors } from "shadcn-nsh/theme";
import {
  expandedFolders,
  progressByPath,
  toggleFolderExpand,
  treeCache,
} from "../stores/libraryStore";
import { currentDocPath, openDocument } from "../stores/readerStore";
import {
  IconChevronDown,
  IconChevronRight,
  IconFileImage,
  IconFilePdf,
  IconFileText,
  IconFolder,
  IconFolderOpen,
} from "../ui/icons";
import { isProgressStarted, progressPercent } from "../utils/progress";
import { viewerKindFor } from "../utils/viewerKind";

interface TreeBranchProps {
  prefix: string;
  depth: number;
  onSelectFile?: () => void;
}

function TreeBranch(props: TreeBranchProps) {
  const tree = () => treeCache()[props.prefix];

  return (
    <View style={{ gap: 2 }}>
      {!tree() ? (
        <Text
          class="text-muted-foreground"
          style={{
            fontSize: 12,
            paddingLeft: props.depth * 14 + 10,
            paddingVertical: 4,
          }}
        >
          加载中…
        </Text>
      ) : (
        <View style={{ gap: 2 }}>
          {tree()!.folders.map((folder) => {
            const isOpen = () => Boolean(expandedFolders()[folder.path]);
            return (
              <View>
                <Pressable
                  testID={`tree-folder-${folder.path}`}
                  onPress={() => toggleFolderExpand(folder.path)}
                  class="w-full flex-row items-center rounded-md py-1.5 px-2"
                  style={{ paddingLeft: props.depth * 14 + 8, gap: 6 }}
                >
                  <Icon
                    icon={isOpen() ? IconChevronDown : IconChevronRight}
                    size={13}
                    tint={colors.mutedForeground}
                  />
                  <Icon
                    icon={isOpen() ? IconFolderOpen : IconFolder}
                    size={14}
                    tint={colors.primary}
                  />
                  <Text
                    class="text-foreground flex-1"
                    style={{ fontSize: 13, fontWeight: 500 }}
                  >
                    {folder.name}
                  </Text>
                </Pressable>
                {isOpen() ? (
                  <TreeBranch
                    prefix={folder.path}
                    depth={props.depth + 1}
                    onSelectFile={props.onSelectFile}
                  />
                ) : null}
              </View>
            );
          })}

          {tree()!.files.map((file) => {
            const active = () => currentDocPath() === file.path;
            const entry = () => progressByPath()[file.path];
            const kind = viewerKindFor(file.path);
            const fileIcon =
              kind === "pdf"
                ? IconFilePdf
                : kind === "image"
                  ? IconFileImage
                  : IconFileText;

            return (
              <Pressable
                testID={`tree-file-${file.path}`}
                onPress={() => {
                  props.onSelectFile?.();
                  void openDocument(file.path);
                }}
                class={
                  active()
                    ? "w-full flex-row items-center justify-between rounded-md py-1.5 px-2 bg-accent"
                    : "w-full flex-row items-center justify-between rounded-md py-1.5 px-2"
                }
                style={{ paddingLeft: props.depth * 14 + 20, gap: 6 }}
              >
                <View class="flex-row items-center flex-1" style={{ gap: 6 }}>
                  <Icon
                    icon={fileIcon}
                    size={14}
                    tint={active() ? colors.primary : colors.mutedForeground}
                  />
                  <Text
                    class={
                      active()
                        ? "text-primary flex-1"
                        : "text-foreground flex-1"
                    }
                    style={{
                      fontSize: 13,
                      fontWeight: active() ? 600 : 400,
                    }}
                  >
                    {file.name}
                  </Text>
                </View>
                {entry() && isProgressStarted(entry()!) ? (
                  <Badge size="sm" tone={active() ? "info" : "neutral"}>
                    {`${progressPercent(entry()!)}%`}
                  </Badge>
                ) : null}
              </Pressable>
            );
          })}
        </View>
      )}
    </View>
  );
}

export interface SidebarTreeProps {
  onSelectFile?: () => void;
}

export function SidebarTree(props: SidebarTreeProps) {
  return (
    <Scroll class="flex-1" contentStyle={{ padding: 10, gap: 6 }}>
      <Text
        class="text-muted-foreground px-2 pb-1"
        style={{ fontSize: 11, fontWeight: 600 }}
      >
        书库目录
      </Text>
      <TreeBranch prefix="" depth={0} onSelectFile={props.onSelectFile} />
    </Scroll>
  );
}
