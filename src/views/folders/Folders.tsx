// 「文件夹」页（原 ui-view-folders）：侧栏是曲库根目录的目录树（只列文件夹，可折叠；
// 选中项的祖先总是展开），右侧是所选文件夹（含子文件夹）的全部曲目。外部文件夹 /
// 音频文件拖进来加进曲库；曲目行与树行可以拖到树行上真正移动；树行右键做增删改。
import { computed, effect, List, signal, Text, untracked, View } from "nsh";
import { t } from "nsh/i18n";
import { ContextMenu } from "nsh/base";
import { Browse, Folders, Library, Shell, type TreeRowJs } from "zeo-native";
import { type Condition, defaultCondition, isComplete } from "../../playlists";
import { IconButton, OutlineButton, PillButton, TextButton } from "../../ui/components/Button";
import { DialogContent, DialogFooter, DialogHeader, Modal, TabList, TabTrigger } from "../../ui/components/Form";
import { EmptyState, PageHeader } from "../../ui/components/Page";
import { TextInput } from "../../ui/components/TextInput";
import { type Columns, ROW, TrackColumns, trackRow, TrackRowView } from "../../ui/components/Tracks";
import { Icon } from "../../ui/icons/Icon";
import {
  alpha,
  bar,
  BAR_SPACE,
  bg,
  border,
  destructive,
  faint,
  fg,
  hover,
  mutedFg,
  PAGE_X,
  primary,
  sidebarFg,
} from "../../ui/theme";
import {
  config,
  dropFiles,
  fileDragging,
  folderMessage,
  folderOp,
  folderSort,
  formatBytes,
  here,
  nav,
  pickFolderIntoLibrary,
  picking,
  playList,
  progress,
  removeRootFolder,
  runDelete,
  scan,
  selectFolder,
  submitName,
  toggleFolder,
  treeRows,
} from "../../store";
import { NoLibrary } from "../base/TrackList";
import { Item, popupStyle, Separator, TrackMenu } from "../base/TrackMenu";
import { ConditionEditor } from "../playlists/Editor";
import {
  dragActive,
  dragHandlers,
  dragOver,
  dragPointer,
  INDENT,
  ROW_GAP,
  setTreeList,
  TREE_ROW,
  treeScroll,
} from "./drag";

/** 文件夹：面向文件，带格式与大小列。 */
const FOLDER_COLS: Columns = { number: false, index: false, cover: true, album: true, size: true, format: true };

const MUTED_14 = { fontSize: 14, lineHeight: 14 } as const;

/** 外部文件拖放目标的属性（本页 / 侧栏树共用）。 */
const fileDropProps = {
  onFileDragEnter: () => fileDragging.set(true),
  onFileDragLeave: () => fileDragging.set(false),
  onFileDrop: (e: { uris: string[] }) => {
    fileDragging.set(false);
    dropFiles(e.uris);
  },
};

// --- 侧栏树 ---------------------------------------------------------------------

/** 侧栏文件夹树列表。 */
export function TreeSidebarList() {
  return (
    <View style={{ flex: 1, minHeight: 0 }} {...fileDropProps}>
      <List
        each={treeRows()}
        keyExtractor={(r) => r.path}
        estimatedItemSize={TREE_ROW + ROW_GAP}
        // 左右各 10pt：行高亮胶囊与 NavRow / 歌单行完全同宽对齐。
        contentStyle={{ rowGap: ROW_GAP, paddingHorizontal: 10, paddingBottom: BAR_SPACE }}
        style={{ flex: 1 }}
        ref={(r) => setTreeList(r)}
        onScroll={(e) => treeScroll.set(e.offset.y)}
        empty={<EmptyState icon="folder" title={t("folders.emptyFolders")} body="" />}
      >
        {(row) => <TreeCell row={row} />}
      </List>
    </View>
  );
}

/** 树里的一行：缩进 + 文件夹图标 + 名字 + 曲目数。图标本体就是折叠标识（有子级时
 * 是展开 / 收起钮）；行能拖起这个文件夹，或作为拖动落下的目标；右键是增删改菜单。 */
function TreeCell(props: { row: () => TreeRowJs }) {
  const r = props.row;
  const selected = () => nav().page === "folders" && here().path === r().path;
  const dropTo = () => dragOver() === r().path;
  const iconColor = () => (selected() ? primary() : sidebarFg());
  const cell = (
    <View
      role="link"
      accessibilityLabel={r().name}
      accessibilityState={{ selected: selected() }}
      onPress={() => selectFolder(untracked(r).path)}
      hoverStyle={{ backgroundColor: alpha(primary(), 0.08) }}
      {...dragHandlers(() => {
        const row = untracked(r);
        return { sources: [row.path], dir: true, name: row.name };
      })}
      style={{
        width: "100%",
        height: TREE_ROW,
        // 与 NavRow 同位：图标格中心在 30pt，缩进在 10 之上逐层加。
        paddingLeft: 10 + r().depth * INDENT,
        paddingRight: 10,
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        borderRadius: 8,
        overflow: "hidden",
        cursor: "pointer",
        backgroundColor: dropTo() ? alpha(primary(), 0.24) : selected() ? alpha(primary(), 0.12) : undefined,
      }}
    >
      <If
        when={r().hasChildren}
        else={
          <View style={{ width: 20, height: 20, flexShrink: 0, alignItems: "center", justifyContent: "center" }}>
            <Icon name="folder" size={17} color={iconColor()} />
          </View>
        }
      >
        <View
          role="button"
          accessibilityLabel={t("folders.toggleBranch", {
            action: r().open ? t("folders.collapse") : t("folders.expand"),
            name: r().name,
          })}
          onPress={() => toggleFolder(untracked(r).path, untracked(r).open)}
          hoverStyle={{ backgroundColor: hover() }}
          style={{ width: 20, height: 20, flexShrink: 0, alignItems: "center", justifyContent: "center", borderRadius: 4 }}
        >
          <Icon name={r().open ? "folderOpen" : "folder"} size={17} color={iconColor()} />
        </View>
      </If>
      <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <Text
          style={{ numberOfLines: 1, fontSize: 13, lineHeight: 13, fontWeight: "500", color: selected() ? fg() : mutedFg() }}
        >
          {r().name}
        </Text>
        <If when={r().count > 0}>
          <Text class="tabular-nums" style={{ fontSize: 11, lineHeight: 11, color: faint() }}>
            {String(r().count)}
          </Text>
        </If>
      </View>
    </View>
  );
  // 根目录行是曲库根（设置页管）：不给重命名 / 删除，改成「从曲库移除」。
  const isRoot = untracked(r).depth === 0;
  const path = () => untracked(r).path;
  return (
    <ContextMenu popupClass="shadow-lg" popupStyle={popupStyle(200)} trigger={cell}>
      <Item label={t("folders.newSubfolder")} glyph="plus" onSelect={() => folderOp.set({ kind: "newFolder", parent: path() })} />
      {!isRoot ? (
        <Item label={t("folders.rename")} glyph="edit" onSelect={() => folderOp.set({ kind: "rename", path: path(), dir: true })} />
      ) : null}
      <Item label={Shell.revealLabel()} glyph="reveal" onSelect={() => Shell.reveal(path())} />
      <Separator />
      {isRoot ? (
        <Item label={t("folders.removeFromLibrary")} glyph="close" onSelect={() => removeRootFolder(path())} />
      ) : (
        <Item label={t("folders.deleteFolder")} glyph="trash" onSelect={() => folderOp.set({ kind: "deleteFolder", path: path() })} />
      )}
    </ContextMenu>
  );
}

/** 侧栏「文件夹」小标题行的「+」钮。 */
export function AddFolderButton() {
  return (
    <View
      role="button"
      accessibilityLabel={t("folders.addFolder")}
      desktop={{ windowDrag: false }}
      onPress={pickFolderIntoLibrary}
      hoverStyle={picking() ? undefined : { backgroundColor: alpha(primary(), 0.08) }}
      activeStyle={picking() ? undefined : { opacity: 0.6 }}
      style={{
        width: 22,
        height: 22,
        borderRadius: 6,
        alignItems: "center",
        justifyContent: "center",
        opacity: picking() ? 0.4 : 1,
      }}
    >
      <Icon name="plus" size={14} color={faint()} />
    </View>
  );
}

// --- 文件夹页 -------------------------------------------------------------------

export function FoldersPage() {
  const filterConditions = signal<Condition[]>([defaultCondition()]);
  const matchAll = signal(true);
  const filterOpen = signal(false);
  const selectedPaths = signal<Set<string>>(new Set());
  const anchorPath = signal<string | null>(null);

  // 切换文件夹时清空过滤条件并收起筛选、清空选择：只在所在文件夹换身份时复位。
  const herePath = computed(() => here().path);
  effect(() => {
    herePath();
    untracked(() => {
      filterConditions.set([defaultCondition()]);
      matchAll.set(true);
      filterOpen.set(false);
      selectedPaths.set(new Set());
      anchorPath.set(null);
    });
  });

  const files = computed(() => here().ids);
  const hasActive = () => filterOpen() && filterConditions().some(isComplete);
  const filtered = computed(() =>
    filterOpen() ? Folders.filter(files(), JSON.stringify(filterConditions()), matchAll()) : files(),
  );
  // 列头排序：按显示顺序排（选择区间、播放都跟着显示顺序走）。
  const shown = computed(() => {
    const s = folderSort();
    return s ? Browse.sortIds(filtered(), s.key, s.desc) : filtered();
  });
  const shownPaths = computed(() => Library.pathsOf(shown()));

  // 筛选变化时剔除不再可见的选中曲目与锚点。
  effect(() => {
    const visible = new Set(shownPaths());
    untracked(() => {
      const sel = selectedPaths();
      if (sel.size > 0 && [...sel].some((p) => !visible.has(p))) {
        selectedPaths.set(new Set([...sel].filter((p) => visible.has(p))));
      }
      const a = anchorPath();
      if (a != null && !visible.has(a)) anchorPath.set(null);
    });
  });

  const subtitle = () => {
    const note = folderMessage();
    if (note !== "") return note;
    const sel = selectedPaths().size;
    const total = files().length;
    const count = shown().length;
    if (sel > 0) {
      return hasActive()
        ? t("folders.selFiltered", { sel, count, total })
        : t("folders.selTotal", { sel, total });
    }
    if (hasActive()) return t("folders.filteredTotal", { count, total });
    const p = here();
    const parts: string[] = [];
    if (p.trail !== "" && p.trail !== p.title) parts.push(p.trail);
    if (p.folders > 0) parts.push(t("folders.foldersCount", { count: p.folders }));
    parts.push(t("folders.tracksCount", { count: p.tracks }));
    parts.push(formatBytes(p.bytes));
    return parts.join(" · ");
  };

  const onRowPress = (path: string, m: { control: boolean; platform: boolean; shift: boolean }) => {
    // macOS 按 Cmd、其余按 Ctrl，两个都认。
    const toggle = m.platform || m.control;
    if (m.shift) {
      const list = untracked(shownPaths);
      const cur = list.indexOf(path);
      const a = untracked(anchorPath);
      const ai = a != null ? list.indexOf(a) : -1;
      if (cur >= 0 && ai >= 0) {
        const range = list.slice(Math.min(cur, ai), Math.max(cur, ai) + 1);
        selectedPaths.update((set) => (toggle ? new Set([...set, ...range]) : new Set(range)));
      } else {
        selectedPaths.set(new Set([path]));
        anchorPath.set(path);
      }
    } else if (toggle) {
      selectedPaths.update((set) => {
        const next = new Set(set);
        if (!next.delete(path)) next.add(path);
        return next;
      });
      anchorPath.set(path);
    } else {
      selectedPaths.set(new Set([path]));
      anchorPath.set(path);
    }
  };

  /** 选中的路径（显示顺序）。 */
  const selectedInOrder = () => {
    const set = selectedPaths();
    return untracked(shownPaths).filter((p) => set.has(p));
  };

  return (
    <View style={{ flex: 1 }} {...fileDropProps}>
      <If when={config().roots.length > 0} else={<NoLibrary />}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <PageHeader
            title={here().title}
            subtitle={subtitle()}
            actions={
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <IconButton
                  name="refresh"
                  size={16}
                  label={t("nav.rescan")}
                  tint={mutedFg()}
                  disabled={progress().scanning}
                  onPress={scan}
                />
                <IconButton
                  name="plus"
                  size={16}
                  label={t("folders.addFolder")}
                  tint={mutedFg()}
                  disabled={picking()}
                  onPress={pickFolderIntoLibrary}
                />
                <If when={here().ids.length > 0}>
                  <PillButton
                    glyph="play"
                    label={t("common.playAll")}
                    onPress={() => {
                      const cur = untracked(shown);
                      playList(cur.length > 0 ? cur : untracked(here).ids, 0);
                    }}
                  />
                </If>
                <If when={here().ids.length > 0}>
                  <If
                    when={filterOpen()}
                    else={<OutlineButton glyph="search" label={t("folders.filter")} onPress={() => filterOpen.set(true)} />}
                  >
                    <OutlineButton
                      glyph="close"
                      label={t("folders.clearFilter")}
                      onPress={() => {
                        filterConditions.set([defaultCondition()]);
                        matchAll.set(true);
                        filterOpen.set(false);
                      }}
                    />
                  </If>
                </If>
              </View>
            }
          />
          <If when={filterOpen()}>
            <View
              style={{
                paddingHorizontal: PAGE_X,
                paddingVertical: 12,
                gap: 12,
                borderBottomWidth: 1,
                borderBottomColor: border(),
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Text style={{ ...MUTED_14, color: mutedFg() }}>{t("folders.matchPrefix")}</Text>
                <TabList>
                  <TabTrigger on={matchAll()} label={t("folders.matchAll")} press={() => matchAll.set(true)} />
                  <TabTrigger on={!matchAll()} label={t("folders.matchAny")} press={() => matchAll.set(false)} />
                </TabList>
                <Text style={{ ...MUTED_14, color: mutedFg() }}>{t("folders.matchSuffix")}</Text>
                <TextButton
                  variant="ghost"
                  size="sm"
                  glyph="plus"
                  label={t("folders.addCondition")}
                  onPress={() => filterConditions.update((cs) => [...cs, defaultCondition()])}
                />
                <View style={{ flex: 1 }} />
                <Text
                  class="tabular-nums transition-colors duration-300"
                  style={{ ...MUTED_14, fontWeight: "500", color: primary() }}
                >
                  {t("folders.matchedCount", { count: shown().length })}
                </Text>
              </View>
              <View style={{ gap: 8 }}>
                <Each of={Array.from({ length: filterConditions().length }, (_, i) => i)}>
                  {(i) => (
                    <ConditionEditor
                      get={() => filterConditions()[i()] ?? defaultCondition()}
                      change={(f) =>
                        filterConditions.update((cs) => cs.map((c, j) => (j === untracked(i) ? f(c) : c)))
                      }
                      remove={() =>
                        filterConditions.update((cs) =>
                          cs.length > 1 ? cs.filter((_, j) => j !== untracked(i)) : [defaultCondition()],
                        )
                      }
                    />
                  )}
                </Each>
              </View>
            </View>
          </If>
          <TrackColumns cols={FOLDER_COLS} sort={folderSort} />
          <List
            each={shown()}
            keyExtractor={(id) => String(id)}
            estimatedItemSize={ROW}
            contentStyle={{ paddingBottom: BAR_SPACE, paddingHorizontal: 20 }}
            style={{ flex: 1 }}
            empty={
              hasActive() ? (
                <EmptyState icon="search" title={t("folders.noMatchTitle")} body={t("folders.noMatchBody")} />
              ) : (
                <EmptyState
                  icon="folder"
                  title={t("folders.emptyFolderTitle")}
                  body={t("folders.emptyFolderBody")}
                />
              )
            }
          >
            {(id, index) => {
              const track = trackRow(id);
              const path = () => track()?.path ?? null;
              const isSelected = () => {
                const p = path();
                return p != null && selectedPaths().has(p);
              };
              const play = () => playList(untracked(shown), untracked(index));
              const playAction = () => {
                // 右键「播放」：选了多首且这行在里面时，以选中的曲目为队列。
                const p = untracked(path);
                const sel = selectedInOrder();
                if (p != null && sel.includes(p) && sel.length > 1) {
                  playList(Library.idsOf(sel), Math.max(0, sel.indexOf(p)));
                } else {
                  play();
                }
              };
              return (
                <TrackMenu
                  path={path}
                  play={playAction}
                  rename={(p) => folderOp.set({ kind: "rename", path: p, dir: false })}
                  selectedPaths={selectedInOrder}
                >
                  <TrackRowView
                    track={track}
                    number={() => String(index() + 1)}
                    cols={FOLDER_COLS}
                    selected={isSelected}
                    onRowPress={(e) => {
                      const p = untracked(path);
                      if (p != null) onRowPress(p, e.modifiers);
                    }}
                    onPlay={play}
                    extra={{
                      ...dragHandlers(() => {
                        const row = untracked(track);
                        if (!row) return null;
                        const sel = selectedInOrder();
                        if (!(sel.includes(row.path) && sel.length > 1)) {
                          selectedPaths.set(new Set([row.path]));
                          anchorPath.set(row.path);
                          return { sources: [row.path], dir: false, name: row.title };
                        }
                        return { sources: sel, dir: false, name: t("folders.dragMany", { title: row.title, count: sel.length }) };
                      }),
                      onContextMenu: () => {
                        const p = untracked(path);
                        if (p != null && !untracked(selectedPaths).has(p)) {
                          selectedPaths.set(new Set([p]));
                          anchorPath.set(p);
                        }
                      },
                    }}
                  />
                </TrackMenu>
              );
            }}
          </List>
        </View>
      </If>
    </View>
  );
}

// --- 弹窗与浮层 -------------------------------------------------------------------

/** 文件夹增删改弹窗（新建 / 重命名输入名，删除先确认）。 */
export function FolderOpDialog() {
  return (
    <If when={folderOp()}>
      {(op) => {
        const o = untracked(op);
        return o.kind === "deleteFolder" ? <DeleteFolderDialog path={o.path} /> : <NameDialog />;
      }}
    </If>
  );
}

/** 新建 / 重命名：一个输入框 + 取消 / 确定；回车即确定，名字不合法 / 已存在时错误
 * 文案留在弹窗里。 */
function NameDialog() {
  const op = untracked(folderOp)!;
  const heading =
    op.kind === "newFolder"
      ? t("folders.newFolderTitle")
      : op.kind === "rename" && op.dir
        ? t("folders.renameFolderTitle")
        : t("folders.renameFileTitle");
  const initial = op.kind === "rename" ? Folders.renameDefault(op.path, op.dir) : "";
  const confirm = op.kind === "newFolder" ? t("common.create") : t("common.rename");
  const draft = signal(initial);
  const err = signal("");
  const close = () => folderOp.set(null);
  const submit = () => {
    if (untracked(folderOp) == null) return;
    const e = submitName(untracked(draft));
    if (e != null) err.set(e);
  };
  return (
    <Modal onClose={close}>
      <DialogContent width={425}>
        <DialogHeader title={heading} />
        <TextInput
          accessibilityLabel={t("folders.namePlaceholder")}
          autoFocus
          defaultValue={initial}
          placeholder={t("folders.namePlaceholder")}
          style={{ width: "100%" }}
          onChange={(e) => {
            draft.set(e.value);
            err.set("");
          }}
          onSubmit={submit}
          onBlur={submit}
        />
        <Text style={{ numberOfLines: 1, fontSize: 12, lineHeight: 12, color: destructive() }}>{err()}</Text>
        <DialogFooter>
          <TextButton variant="outline" size="default" label={t("common.cancel")} onPress={close} />
          <TextButton variant="default" size="default" label={confirm} onPress={submit} />
        </DialogFooter>
      </DialogContent>
    </Modal>
  );
}

/** 「删除文件夹」确认（回收站 / 直接删按「删除文件」设置）。 */
function DeleteFolderDialog(props: { path: string }) {
  const permanent = Folders.deletePermanently();
  const close = () => folderOp.set(null);
  return (
    <Modal onClose={close}>
      <DialogContent width={440}>
        <DialogHeader
          title={t("folders.deleteFolderTitle")}
          description={
            permanent
              ? t("folders.deleteFolderPermanent")
              : t("folders.deleteFolderTrash")
          }
        />
        <Text style={{ numberOfLines: 1, fontSize: 13, lineHeight: 13, color: mutedFg() }}>{Folders.nameOf(props.path)}</Text>
        <DialogFooter>
          <TextButton variant="outline" size="default" label={t("common.cancel")} onPress={close} />
          <TextButton
            variant="destructive"
            size="default"
            label={permanent ? t("dialogs.deleteFiles.confirmPermanent") : t("dialogs.deleteFiles.confirmTrash")}
            onPress={() => void runDelete(props.path)}
          />
        </DialogFooter>
      </DialogContent>
    </Modal>
  );
}

/** 全局拖拽浮层：跟着指针的小条。 */
export function DragGhost() {
  return (
    <If when={dragActive() != null && dragPointer() != null}>
      <View
        class="shadow-lg"
        style={{
          position: "absolute",
          left: (dragPointer()?.x ?? 0) + 10,
          top: (dragPointer()?.y ?? 0) + 12,
          pointerEvents: "none",
          height: 28,
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          paddingLeft: 8,
          paddingRight: 12,
          borderRadius: 8,
          backgroundColor: bar(),
        }}
      >
        <Icon name={dragActive()?.dir ? "folder" : "note"} size={13} color={primary()} />
        <Text style={{ numberOfLines: 1, fontSize: 13, lineHeight: 13, color: fg() }}>{dragActive()?.name ?? ""}</Text>
      </View>
    </If>
  );
}

/** 拖入装饰：外部文件拖到任一文件夹拖放目标期间盖住整窗的虚线遮罩（不接收事件）。 */
export function DropOverlay() {
  return (
    <If when={fileDragging()}>
      <View
        style={{
          position: "absolute",
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
          pointerEvents: "none",
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: alpha(bg(), 0.72),
        }}
      >
        <View
          style={{
            position: "absolute",
            top: 12,
            right: 12,
            bottom: 12,
            left: 12,
            borderRadius: 16,
            borderWidth: 2,
            borderStyle: "dashed",
            borderColor: primary(),
          }}
        />
        <View style={{ alignItems: "center", gap: 10 }}>
          <Icon name="folderOpen" size={40} color={primary()} />
          <Text style={{ fontSize: 17, lineHeight: 17, fontWeight: "600", color: fg() }}>{t("folders.dropTitle")}</Text>
          <Text style={{ fontSize: 13, lineHeight: 13, color: mutedFg() }}>{t("folders.dropHint")}</Text>
        </View>
      </View>
    </If>
  );
}

