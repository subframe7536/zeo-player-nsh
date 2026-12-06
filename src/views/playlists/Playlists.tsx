// 歌单页、侧栏歌单区与「新建歌单」菜单（原 ui-view-playlists 的 page.rs / menus.rs）。
import { computed, Scroll, signal, Text, untracked, View } from "nsh";
import { ContextMenu, Menu } from "nsh/base";
import { Browse } from "zeo-native";
import { IconButton, OutlineButton, PillButton } from "../../ui/components/Button";
import { NavRow } from "../../ui/components/NavRow";
import { EmptyState, PageHeader } from "../../ui/components/Page";
import { COLUMNS_LIBRARY, sortedIds, TrackColumns, type TrackSort } from "../../ui/components/Tracks";
import { Icon } from "../../ui/icons/Icon";
import { alpha, faint, mutedFg, primary } from "../../ui/theme";
import {
  confirmDelete,
  editPlaylist,
  formatTotal,
  libraryVersion,
  nav,
  navigate,
  newPlaylist,
  playList,
  playlists,
  setSearchOpen,
} from "../../store";
import { PinnedTrackList } from "../base/TrackList";
import { Item, popupStyle, Separator } from "../base/TrackMenu";

/** 「新建歌单」菜单（侧栏歌单区表头「+」的弹层）。 */
export function AddPlaylistButton() {
  return (
    <Menu
      offset={4}
      popupClass="shadow-lg"
      popupStyle={popupStyle(200)}
      trigger={
        <View
          role="button"
          accessibilityLabel="添加歌单"
          desktop={{ windowDrag: false }}
          hoverStyle={{ backgroundColor: alpha(primary(), 0.08) }}
          activeStyle={{ opacity: 0.6 }}
          style={{ width: 22, height: 22, borderRadius: 6, alignItems: "center", justifyContent: "center" }}
        >
          <Icon name="plus" size={14} color={faint()} />
        </View>
      }
    >
      <Item label="新建歌单" glyph="playlist" onSelect={() => newPlaylist(false)} />
      <Item label="新建智能歌单" glyph="smart" onSelect={() => newPlaylist(true)} />
    </Menu>
  );
}

/** 侧栏歌单列表（滚动区）。「我喜欢」固定在最前，其余按创建顺序。 */
export function PlaylistsSidebarList() {
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ paddingHorizontal: 10, paddingBottom: 8, gap: 2 }}>
        <Each of={playlists()} key={(p) => `${p.id}:${p.name}:${p.kind}:${p.favorite ? 1 : 0}`}>
          {(p) => {
            const { id, name, kind, favorite } = untracked(p);
            const glyph = favorite ? "heart" : kind === "smart" ? "smart" : "playlist";
            const row = (
              <View desktop={{ windowDrag: false }}>
                <NavRow
                  glyph={glyph}
                  label={name}
                  selected={nav().page === "playlist" && nav().playlistId === id}
                  onPress={() => {
                    setSearchOpen(false);
                    navigate("playlist", id);
                  }}
                />
              </View>
            );
            // 「我喜欢」不能改名或删除：没有右键菜单。
            if (favorite) return row;
            return (
              <ContextMenu popupClass="shadow-lg" popupStyle={popupStyle(180)} trigger={row}>
                <Item label={kind === "smart" ? "编辑条件…" : "重命名…"} glyph="edit" onSelect={() => editPlaylist(id)} />
                <Separator />
                <Item label="删除歌单" glyph="trash" onSelect={() => confirmDelete(id)} />
              </ContextMenu>
            );
          }}
        </Each>
        <If when={playlists().every((p) => p.favorite)}>
          <Text style={{ fontSize: 12, lineHeight: 18, color: faint(), paddingHorizontal: 10, paddingVertical: 4 }}>
            点 + 新建歌单，或在曲目上点右键添加。
          </Text>
        </If>
      </View>
    </Scroll>
  );
}

/** 歌单页：头部（名称、种类与曲目数、播放 / 编辑 / 删除）+ 曲目列表。 */
export function PlaylistPage(props: { id: number }) {
  const id = props.id;
  const list = computed(() => playlists().find((p) => p.id === id) ?? null);
  const base = computed(() => {
    libraryVersion();
    list();
    return Browse.playlistIds(id);
  });
  // 列头排序：只改显示 / 播放顺序，不动歌单本身的顺序。
  const sort = signal<TrackSort | null>(null);
  const ids = sortedIds(base, sort);
  const smart = () => list()?.kind === "smart";
  const favorite = () => list()?.favorite === true;
  const totals = computed(() => Browse.totals(ids()));
  const subtitle = () => {
    const kind = smart() ? "智能歌单" : "歌单";
    return totals().count === 0 ? kind : `${kind} · ${totals().count} 首 · ${formatTotal(totals().duration)}`;
  };
  const from = untracked(() => (list() && !smart() ? id : null));
  return (
    <View style={{ flex: 1 }}>
      <PinnedTrackList
        ids={ids}
        cols={COLUMNS_LIBRARY}
        from={from}
        empty={
          smart() ? (
            <EmptyState icon="smart" title="没有符合条件的曲目" body="调整条件后，符合的曲目会自动出现在这里。">
              <View style={{ marginTop: 12 }}>
                <OutlineButton glyph="edit" label="编辑条件" onPress={() => editPlaylist(id)} />
              </View>
            </EmptyState>
          ) : favorite() ? (
            <EmptyState icon="heart" title="还没有喜欢的曲目" body="点播放条上的心形按钮，喜欢的曲目会出现在这里。" />
          ) : (
            <EmptyState icon="playlist" title="歌单是空的" body="在任意曲目上点右键，选「添加到歌单」。" />
          )
        }
        header={
          <View>
            <PageHeader
              title={list()?.name ?? ""}
              subtitle={subtitle()}
              actions={
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <If when={ids().length > 0}>
                    <PillButton glyph="play" label="播放" onPress={() => playList(untracked(ids), 0)} />
                  </If>
                  {/* 「我喜欢」只有「播放」，不能改名或删除。 */}
                  <If when={!favorite()}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                      <OutlineButton glyph="edit" label={smart() ? "编辑条件" : "重命名"} onPress={() => editPlaylist(id)} />
                      <IconButton name="trash" size={16} label="删除歌单" tint={mutedFg()} onPress={() => confirmDelete(id)} />
                    </View>
                  </If>
                </View>
              }
            />
            <TrackColumns cols={COLUMNS_LIBRARY} sort={sort} />
          </View>
        }
      />
    </View>
  );
}
