import { Scroll, Text, View } from "nsh";
import { Button } from "nsh/base";
import {
  expandedFolders,
  progressByPath,
  toggleFolderExpand,
  treeCache,
} from "../stores/libraryStore";
import { currentDocPath, openDocument } from "../stores/readerStore";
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
                <Button
                  testID={`tree-folder-${folder.path}`}
                  onPress={() => toggleFolderExpand(folder.path)}
                  class="w-full flex-row items-center rounded-md py-1.5 px-2 hover:bg-secondary"
                  style={{ paddingLeft: props.depth * 14 + 8, gap: 6 }}
                >
                  <Text
                    class="text-muted-foreground"
                    style={{ fontSize: 11, width: 12 }}
                  >
                    {isOpen() ? "▾" : "▸"}
                  </Text>
                  <Text
                    class="text-foreground flex-1"
                    style={{ fontSize: 13, fontWeight: 500 }}
                  >
                    {folder.name}
                  </Text>
                </Button>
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
            const icon =
              kind === "pdf"
                ? "📕"
                : kind === "image"
                  ? "🖼"
                  : kind === "markdown"
                    ? "📄"
                    : "📝";

            return (
              <Button
                testID={`tree-file-${file.path}`}
                selected={active()}
                onPress={() => {
                  props.onSelectFile?.();
                  void openDocument(file.path);
                }}
                class={
                  active()
                    ? "w-full flex-row items-center justify-between rounded-md py-1.5 px-2 bg-accent"
                    : "w-full flex-row items-center justify-between rounded-md py-1.5 px-2 hover:bg-secondary"
                }
                style={{ paddingLeft: props.depth * 14 + 14, gap: 6 }}
              >
                <Text
                  class={
                    active()
                      ? "text-accent-foreground flex-1"
                      : "text-foreground flex-1"
                  }
                  style={{
                    fontSize: 13,
                    fontWeight: active() ? 600 : 400,
                  }}
                >
                  {`${icon} ${file.name}`}
                </Text>
                {entry() && isProgressStarted(entry()!) ? (
                  <Text
                    class="text-muted-foreground"
                    style={{ fontSize: 11 }}
                  >
                    {`${progressPercent(entry()!)}%`}
                  </Text>
                ) : null}
              </Button>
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
    <Scroll
      class="flex-1"
      contentStyle={{ padding: 10, gap: 4 }}
    >
      <Text
        class="text-muted-foreground px-2 pb-1"
        style={{ fontSize: 11, fontWeight: 600 }}
      >
        目录树
      </Text>
      <TreeBranch prefix="" depth={0} onSelectFile={props.onSelectFile} />
    </Scroll>
  );
}
