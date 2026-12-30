import { Scroll, signal, Text, View } from "nsh";
import { Badge, Button, Icon, Input, Pressable } from "shadcn-nsh";
import { colors } from "shadcn-nsh/theme";
import {
  expandedFolders,
  progressByPath,
  toggleFolderExpand,
  treeCache,
} from "../stores/libraryStore";
import { currentDocPath, openDocument } from "../stores/readerStore";
import {
  IconArrowUpDown,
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

/**
 * Matches Web baseline `src/client/components/SidebarTree.tsx:bookScopeFor`:
 * sidebar only shows the book that owns the active document
 * (top-level folder = book; root file = single-file book).
 */
export function bookScopeFor(activePath: string | null): {
  prefix: string;
  bookName: string | null;
  singleFile: boolean;
} {
  if (!activePath) return { prefix: "", bookName: null, singleFile: false };
  const slash = activePath.indexOf("/");
  if (slash < 0) return { prefix: "", bookName: null, singleFile: true };
  const bookName = activePath.slice(0, slash);
  return { prefix: `${bookName}/`, bookName, singleFile: false };
}

interface TreeBranchProps {
  prefix: string;
  depth: number;
  singleFile: boolean;
  filterNeedle: () => string;
  sortOrder: () => "asc" | "desc";
  onSelectFile?: () => void;
}

function TreeBranch(props: TreeBranchProps) {
  const tree = () => treeCache()[props.prefix];

  const folders = () => {
    const t = tree();
    if (!t || props.singleFile) return [];
    return props.sortOrder() === "desc" ? [...t.folders].reverse() : t.folders;
  };

  const files = () => {
    const t = tree();
    if (!t) return [];
    const active = currentDocPath();
    const raw = props.singleFile
      ? t.files.filter((f) => f.path === active)
      : t.files;
    const ordered = props.sortOrder() === "desc" ? [...raw].reverse() : raw;
    const needle = props.filterNeedle();
    if (!needle) return ordered;
    return ordered.filter((f) => f.name.toLowerCase().includes(needle));
  };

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
          {folders().map((folder) => {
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
                    style={{
                      fontSize: 13,
                      fontWeight: 500,
                      minWidth: 0,
                      numberOfLines: 1,
                      textOverflow: "ellipsis",
                    }}
                  >
                    {folder.name}
                  </Text>
                </Pressable>
                {isOpen() ? (
                  <TreeBranch
                    prefix={folder.path}
                    depth={props.depth + 1}
                    singleFile={false}
                    filterNeedle={props.filterNeedle}
                    sortOrder={props.sortOrder}
                    onSelectFile={props.onSelectFile}
                  />
                ) : null}
              </View>
            );
          })}

          {files().map((file) => {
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
                style={{ paddingLeft: props.depth * 14 + 10, gap: 6 }}
              >
                <View
                  class="flex-row items-center flex-1"
                  style={{ gap: 6, minWidth: 0 }}
                >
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
                      minWidth: 0,
                      numberOfLines: 1,
                      textOverflow: "ellipsis",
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
  const filterQuery = signal("");
  const sortOverride = signal<"asc" | "desc" | null>(null);

  const scope = () => bookScopeFor(currentDocPath());
  const effectiveSort = (): "asc" | "desc" => {
    const manual = sortOverride();
    if (manual) return manual;
    return scope().bookName === "剪藏" ? "desc" : "asc";
  };
  const filterNeedle = () => filterQuery().trim().toLowerCase();

  return (
    <Scroll class="flex-1" contentStyle={{ padding: 10, gap: 8 }}>
      {scope().bookName ? (
        <View
          testID="sidebar-book-header"
          class="flex-row items-center px-2 py-1"
          style={{ gap: 6 }}
        >
          <Icon icon={IconFolderOpen} size={15} tint={colors.primary} />
          <Text
            class="text-foreground flex-1"
            style={{
              fontSize: 13,
              fontWeight: 600,
              minWidth: 0,
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
          >
            {scope().bookName!}
          </Text>
        </View>
      ) : null}

      {!scope().singleFile ? (
        <View class="flex-row items-center" style={{ gap: 6 }}>
          <Input
            testID="sidebar-filter-input"
            size="sm"
            value={filterQuery()}
            placeholder="筛选文件名…"
            autoCapitalize="none"
            autoCorrect={false}
            onValueChange={(v) => filterQuery.set(v)}
            style={{ flex: 1 }}
          />
          <Button
            testID="sidebar-sort-btn"
            variant="outline"
            size="sm"
            icon={IconArrowUpDown}
            accessibilityLabel={
              effectiveSort() === "desc" ? "倒序（点击切正序）" : "正序（点击切倒序）"
            }
            onPress={() =>
              sortOverride.set(effectiveSort() === "asc" ? "desc" : "asc")
            }
          />
        </View>
      ) : null}

      <TreeBranch
        prefix={scope().prefix}
        depth={0}
        singleFile={scope().singleFile}
        filterNeedle={filterNeedle}
        sortOrder={effectiveSort}
        onSelectFile={props.onSelectFile}
      />
    </Scroll>
  );
}
