// 曲目的右键菜单（原 ui-views-base 的 track_menu.rs）：播放、添加到歌单、标签、
// 从歌单移除、编辑元数据、在访达中显示、重命名、删除记录 / 删除文件。
import { Text, untracked, View, type JSX } from "nsh";
import { t } from "nsh/i18n";
import { ContextMenu, MenuItem, MenuSeparator, Submenu } from "nsh/base";
import { Folders, Library, Shell, Tags } from "zeo-native";
import { askDeleteFiles } from "./FileDialogs";
import { Icon, type IconName } from "../../ui/icons/Icon";
import { border, faint, fg, hover, mutedFg, popover } from "../../ui/theme";
import { addToPlaylist, newPlaylist, newTagPaths, openBatchMatch, openEditInfo, playlists, removeFromPlaylist } from "../../store";

/** 菜单弹层的样子（下拉、右键菜单、子菜单共用）。 */
export function popupStyle(min: number, maxH = 420) {
  return {
    minWidth: min,
    maxHeight: maxH,
    padding: 4,
    borderRadius: 10,
    overflow: "hidden" as const,
    borderWidth: 1,
    borderColor: border(),
    backgroundColor: popover(),
  };
}

/** 菜单项的一行：图标（可无）+ 文字。 */
export function RowContent(props: { glyph?: IconName | null; label: string }) {
  return (
    <View
      style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 6 }}
      hoverStyle={{ backgroundColor: hover() }}
      activeStyle={{ backgroundColor: hover() }}
    >
      {props.glyph ? <Icon name={props.glyph} size={15} color={mutedFg()} /> : null}
      <Text style={{ flex: 1, numberOfLines: 1, fontSize: 13, lineHeight: 13, color: fg() }}>{props.label}</Text>
    </View>
  );
}

/** 一个菜单项。 */
export function Item(props: { label: string; glyph?: IconName | null; onSelect: () => void; checked?: boolean }) {
  return (
    <MenuItem accessibilityLabel={props.label} checked={props.checked} onSelect={() => props.onSelect()}>
      <RowContent glyph={props.glyph} label={props.label} />
    </MenuItem>
  );
}

export function Separator() {
  return <MenuSeparator style={{ height: 1, marginVertical: 4, backgroundColor: border() }} />;
}

function SubmenuTrigger(props: { glyph: IconName; label: string }) {
  return (
    <View
      role="menuitem"
      accessibilityLabel={props.label}
      style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 6 }}
      hoverStyle={{ backgroundColor: hover() }}
    >
      <Icon name={props.glyph} size={15} color={mutedFg()} />
      <Text style={{ flex: 1, fontSize: 13, lineHeight: 13, color: fg() }}>{props.label}</Text>
      <Icon name="chevronRight" size={12} color={faint()} />
    </View>
  );
}

/** 「添加到歌单」子菜单：新建歌单…，再列出全部手动歌单。`paths` 在选中时取。 */
export function AddToSubmenu(props: { paths: () => string[] }) {
  return (
    <Submenu trigger={<SubmenuTrigger glyph="plus" label={t("trackMenu.addToPlaylist")} />}>
      <Item label={t("trackMenu.newPlaylist")} glyph="plus" onSelect={() => newPlaylist(false, props.paths())} />
      {(() => {
        const manual = playlists().filter((p) => p.kind === "manual");
        return (
          <>
            {manual.length > 0 ? <Separator /> : null}
            {manual.map((p) => (
              <Item
                label={p.favorite ? t("playlists.favorites") : p.name}
                glyph={p.favorite ? "heart" : "playlist"}
                onSelect={() => addToPlaylist(p.id, props.paths())}
              />
            ))}
          </>
        );
      })()}
    </Submenu>
  );
}

/** 「标签」子菜单：新建标签…，再列出曲库已有的全部标签；选中曲目都有的标签带勾，
 * 点它从这些曲目去掉，否则给没有的曲目加上（写回流派字段）。 */
export function TagSubmenu(props: { paths: () => string[] }) {
  return (
    <Submenu trigger={<SubmenuTrigger glyph="tag" label={t("trackMenu.tags")} />}>
      <Item label={t("trackMenu.newTag")} glyph="plus" onSelect={() => newTagPaths.set(props.paths())} />
      {(() => {
        // 子菜单打开时才挂载（菜单按需挂载），这里扫曲库不进行渲染。
        const tags = Library.knownTags();
        const targets = untracked(props.paths);
        return (
          <>
            {tags.length > 0 ? <Separator /> : null}
            {tags.map((tag) => {
              const on = Library.allHaveTag(targets, tag);
              return (
                <Item
                  label={tag}
                  glyph={on ? "check" : "tag"}
                  checked={on}
                  onSelect={() => void Tags.setTag(props.paths(), tag, !on)}
                />
              );
            })}
          </>
        );
      })()}
    </Submenu>
  );
}

export interface TrackMenuProps {
  /** 被右键的那一行。 */
  children: JSX.Element;
  /** 这一行曲目的路径（`null`：行还没数据）。 */
  path: () => string | null;
  /** 当前所在的手动歌单（可从中移除）。 */
  from?: number | null;
  play: () => void;
  /** 重命名文件…（文件夹页给）。 */
  rename?: ((path: string) => void) | null;
  /** 外部多选的路径集合：右键的行在里面且选了多首时，菜单作用于全部。 */
  selectedPaths?: () => string[];
}

/** 曲目的右键菜单（包着行）。 */
export function TrackMenu(props: TrackMenuProps) {
  const multi = (): string[] => {
    const single = untracked(props.path);
    if (props.selectedPaths) {
      const list = props.selectedPaths();
      if (single != null && list.includes(single) && list.length > 1) return list;
    }
    return single != null ? [single] : [];
  };
  return (
    <ContextMenu popupClass="shadow-lg" popupStyle={popupStyle(220)} trigger={props.children}>
      <Item label={t("common.play")} glyph="play" onSelect={() => props.play()} />
      <Separator />
      <AddToSubmenu paths={multi} />
      <TagSubmenu paths={multi} />
      {props.from != null ? (
        <Item
          label={t("trackMenu.removeFromPlaylist")}
          glyph="close"
          onSelect={() => {
            const id = props.from!;
            const paths = multi();
            // 下一轮再做：移除会拆掉菜单所在的这一行。
            setTimeout(() => paths.forEach((p) => removeFromPlaylist(id, p)), 16);
          }}
        />
      ) : null}
      {(() => {
        const paths = multi();
        if (paths.length > 1) {
          return (
            <>
              <Separator />
              <Item label={t("trackMenu.autoMatch")} glyph="smart" onSelect={() => openBatchMatch(paths)} />
            </>
          );
        }
        return (
          <>
            <Separator />
            <Item
              label={t("trackMenu.editMeta")}
              glyph="edit"
              onSelect={() => {
                const p = untracked(props.path);
                if (p != null) openEditInfo(p);
              }}
            />
            <Item
              label={Shell.revealLabel()}
              glyph="reveal"
              onSelect={() => {
                const p = untracked(props.path);
                if (p != null) Shell.reveal(p);
              }}
            />
            {props.rename ? (
              <Item
                label={t("trackMenu.renameFile")}
                glyph="edit"
                onSelect={() => {
                  const p = untracked(props.path);
                  if (p != null) props.rename!(p);
                }}
              />
            ) : null}
          </>
        );
      })()}
      <Separator />
      <Item
        label={t("trackMenu.removeFromLibrary")}
        glyph="close"
        onSelect={() => {
          const paths = multi();
          setTimeout(() => Folders.removeRecords(paths), 16);
        }}
      />
      <Item
        label={t("trackMenu.deleteFiles")}
        glyph="trash"
        onSelect={() => {
          const paths = multi();
          askDeleteFiles(paths);
        }}
      />
    </ContextMenu>
  );
}
