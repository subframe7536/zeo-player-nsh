// 「音乐库 / 艺术家 / 专辑 / 标签」页（原 ui-view-browse 与 ui-views 的 library）：
// 曲库曲目按键分组（分组在 Rust 里算），分组网格 + 详情列表。
import { computed, effect, Image, List, type ListRef, signal, Text, untracked, View } from "nsh";
import { t } from "nsh/i18n";
import { Browse, type GroupJs, Library } from "zeo-native";
import { PillButton } from "../../ui/components/Button";
import { CoverInitial } from "../../ui/components/Cover";
import { EmptyState, PageHeader } from "../../ui/components/Page";
import {
  COLUMNS_ALBUM,
  COLUMNS_LIBRARY,
  contentBreak,
  sortedIds,
  TrackColumns,
  type TrackSort,
} from "../../ui/components/Tracks";
import { Button } from "nsh/base";
import {
  BAR_SPACE,
  CARD_ART_GAP,
  CARD_ART_RADIUS,
  CARD_PAD,
  CARD_RADIUS,
  fg,
  hover,
  muted,
  mutedFg,
  PAGE_X,
  STACK_GAP,
} from "../../ui/theme";
import {
  albumSel,
  artistSel,
  coverFor,
  coversOn,
  formatTotal,
  genreSel,
  libraryVersion,
  playList,
  setAlbumSel,
  setArtistSel,
  setGenreSel,
} from "../../store";
import { Hero, NoLibrary, PinnedTrackList, TrackList } from "../base/TrackList";

/** 曲库全部曲目 id（曲库版本变了重取）。 */
export const allIds = computed(() => {
  libraryVersion();
  return Library.allIds();
});
/** 曲库是否为空。 */
export const libraryEmpty = computed(() => allIds().length === 0);

function groupsOf(kind: "artists" | "albums" | "genres") {
  return computed(() => {
    libraryVersion();
    return Browse.groups(kind);
  });
}

/** 艺术家 / 专辑网格共用的列数：卡宽节奏 184、卡间按 `CARD_PAD` 计。 */
function gridColumns(): number {
  const width = contentBreak() - 2 * (PAGE_X - CARD_PAD);
  return Math.min(10, Math.max(2, Math.floor((width + CARD_PAD) / (184 + CARD_PAD))));
}

// --- 音乐库 ---------------------------------------------------------------------

/** 音乐库：全部歌曲（页头与列头固定在顶部）；带序号与大小列。 */
export function LibraryPage() {
  // 列头排序（页内状态，离开页面复位）；播放 / 定位都按显示顺序。
  const sort = signal<TrackSort | null>(null);
  const ids = sortedIds(allIds, sort);
  const totals = computed(() => {
    libraryVersion();
    return Browse.totals(allIds());
  });
  return (
    <View style={{ flex: 1 }}>
      <If when={!libraryEmpty()} else={<NoLibrary />}>
        <PinnedTrackList
          ids={ids}
          cols={COLUMNS_LIBRARY}
          header={
            <View>
              <PageHeader
                title={t("nav.library")}
                subtitle={t("browse.librarySubtitle", { count: totals().count, duration: formatTotal(totals().duration) })}
                actions={<PillButton glyph="play" label={t("common.playAll")} onPress={() => playList(untracked(ids), 0)} />}
              />
              <TrackColumns cols={COLUMNS_LIBRARY} sort={sort} />
            </View>
          }
        />
      </If>
    </View>
  );
}

// --- 头像 / 网格卡 -------------------------------------------------------------

/** 圆形头像：封面或首字。`size` 为空时铺满宽度、正方形。 */
export function Avatar(props: { cover: string | null; name: string; size?: number | null; class?: string }) {
  const glyph = () => (props.size != null ? props.size * 0.4 : 64);
  const src = () => (props.cover != null ? coverFor(props.cover, props.size ?? 168) : null);
  return (
    <View
      class={props.class}
      style={[
        { borderRadius: 9999, overflow: "hidden", backgroundColor: muted(), alignItems: "center", justifyContent: "center" },
        props.size != null ? { width: props.size, height: props.size } : { width: "100%", aspectRatio: 1 },
      ]}
    >
      <Text style={{ fontSize: glyph(), lineHeight: glyph(), fontWeight: "600", color: mutedFg() }}>
        {[...props.name][0] ?? ""}
      </Text>
      <If when={src() != null}>
        <Image
          src={src() ?? ""}
          style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, objectFit: "cover" }}
        />
      </If>
    </View>
  );
}

function GridCard(props: { label: string; onPress: () => void; children: unknown }) {
  return (
    <Button
      accessibilityLabel={props.label}
      onPress={() => props.onPress()}
      hoverStyle={{ backgroundColor: hover() }}
      activeStyle={{ opacity: 0.75 }}
      style={{ padding: CARD_PAD, gap: CARD_ART_GAP, borderRadius: CARD_RADIUS }}
    >
      {props.children as never}
    </Button>
  );
}

function CardText(props: { title: string; subtitle: string; center?: boolean }) {
  return (
    <View style={{ gap: STACK_GAP, paddingHorizontal: 2, alignItems: props.center ? "center" : undefined }}>
      <Text style={{ numberOfLines: 1, fontSize: 14, lineHeight: 14, fontWeight: "600", color: fg() }}>{props.title}</Text>
      <Text style={{ numberOfLines: 1, fontSize: 12, lineHeight: 12, color: mutedFg() }}>{props.subtitle}</Text>
    </View>
  );
}

/** 专辑网格的列表（内存测量脚本滚动用；不在专辑网格时为 `null`）。 */
export let benchGrid: ListRef | null = null;

function GroupGrid(props: {
  groups: () => GroupJs[];
  testID?: string;
  title: string;
  subtitle: string;
  card: (g: () => GroupJs) => unknown;
  gridRef?: boolean;
}) {
  return (
    <View testID={props.testID} style={{ flex: 1 }}>
      <PageHeader title={props.title} subtitle={props.subtitle} />
      <List
        each={props.groups()}
        keyExtractor={(g) => g.key}
        numColumns={gridColumns()}
        estimatedItemSize={240}
        contentStyle={{ paddingHorizontal: PAGE_X - CARD_PAD, paddingBottom: BAR_SPACE }}
        style={{ flex: 1 }}
        ref={(r) => {
          if (props.gridRef) benchGrid = r;
        }}
      >
        {(g) => props.card(g) as never}
      </List>
    </View>
  );
}

// --- 艺术家 ---------------------------------------------------------------------

function albumsText(g: GroupJs): string {
  return t("browse.artistMeta", { count: g.count, albums: g.albumCount });
}

/** 艺术家网格；选中时是艺术家详情（首页热门艺术家、艺术家链接可深链进来）。 */
export function ArtistsPage() {
  const groups = groupsOf("artists");
  return (
    <View style={{ flex: 1 }}>
      <If when={!libraryEmpty()} else={<NoLibrary />}>
        <If
          when={artistSel() != null}
          else={
            <GroupGrid
              testID="artist-grid"
              groups={groups}
              title={t("nav.artists")}
              subtitle={t("browse.artistsCount", { count: groups().length })}
              card={(g) => (
                <GridCard label={g().title} onPress={() => setArtistSel(untracked(g).key)}>
                  <If when={coversOn()}>
                    <Avatar cover={g().cover ?? null} name={g().title} />
                  </If>
                  <CardText title={g().title} subtitle={albumsText(g())} />
                </GridCard>
              )}
            />
          }
        >
          {/* 换了选中项整页重建（按值作键）。 */}
          <Each of={artistSel() != null ? [artistSel()!] : []}>{(key) => <ArtistDetail groupKey={key()} />}</Each>
        </If>
      </If>
    </View>
  );
}

function ArtistDetail(props: { groupKey: string }) {
  const group = untracked(() => Browse.group("artists", props.groupKey));
  if (!group) {
    setArtistSel(null);
    return <View />;
  }
  const sort = signal<TrackSort | null>(null);
  const base = computed(() => {
    libraryVersion();
    return Browse.groupIds("artists", props.groupKey);
  });
  const ids = sortedIds(base, sort);
  return (
    <View style={{ flex: 1 }}>
      <TrackList
        ids={ids}
        cols={COLUMNS_LIBRARY}
        header={
          <Hero
            eyebrow={t("browse.artistEyebrow")}
            art={
              coversOn() ? (
                <Avatar class="shadow-xl" cover={group.cover ?? null} name={group.title} size={200} />
              ) : undefined
            }
            title={group.title}
            subtitle={albumsText(group)}
            meta={formatTotal(group.duration)}
            onBack={() => setArtistSel(null)}
            onPlay={() => playList(untracked(ids), 0)}
          >
            {/* 详情列表与音乐库同列（序号 / 大小）。 */}
            <TrackColumns cols={COLUMNS_LIBRARY} sort={sort} style={{ marginHorizontal: -12 }} />
          </Hero>
        }
      />
    </View>
  );
}

// --- 专辑 ---------------------------------------------------------------------

/** 专辑网格；选中时是专辑详情。 */
export function AlbumsPage() {
  const groups = groupsOf("albums");
  return (
    <View style={{ flex: 1 }}>
      <If when={!libraryEmpty()} else={<NoLibrary />}>
        <If
          when={albumSel() != null}
          else={
            <GroupGrid
              gridRef
              groups={groups}
              title={t("nav.albums")}
              subtitle={t("browse.albumsCount", { count: groups().length })}
              card={(g) => (
                <GridCard label={g().title} onPress={() => setAlbumSel(untracked(g).key)}>
                  <If when={coversOn()}>
                    <CoverInitial
                      class="shadow-md"
                      src={g().cover != null ? coverFor(g().cover!, 184) : null}
                      letter={[...g().title][0] ?? ""}
                      radius={CARD_ART_RADIUS}
                    />
                  </If>
                  <CardText title={g().title} subtitle={g().subtitle} />
                </GridCard>
              )}
            />
          }
        >
          <Each of={albumSel() != null ? [albumSel()!] : []}>{(key) => <AlbumDetail groupKey={key()} />}</Each>
        </If>
      </If>
    </View>
  );
}

function AlbumDetail(props: { groupKey: string }) {
  const group = untracked(() => Browse.group("albums", props.groupKey));
  if (!group) {
    setAlbumSel(null);
    return <View />;
  }
  const sort = signal<TrackSort | null>(null);
  const base = computed(() => {
    libraryVersion();
    return Browse.groupIds("albums", props.groupKey);
  });
  const ids = sortedIds(base, sort);
  const meta = [group.year != null ? String(group.year) : null, t("browse.albumMetaTracks", { count: group.count }), formatTotal(group.duration)]
    .filter((x) => x != null)
    .join(" · ");
  return (
    <View style={{ flex: 1 }}>
      <TrackList
        ids={ids}
        cols={COLUMNS_ALBUM}
        header={
          <Hero
            eyebrow={t("browse.albumEyebrow")}
            art={
              coversOn() ? (
                <CoverInitial
                  class="shadow-xl"
                  src={group.cover != null ? coverFor(group.cover, 200) : null}
                  letter={[...group.title][0] ?? ""}
                  size={200}
                  radius={12}
                />
              ) : undefined
            }
            title={group.title}
            subtitle={group.subtitle}
            meta={meta}
            onBack={() => setAlbumSel(null)}
            onPlay={() => playList(untracked(ids), 0)}
          >
            <TrackColumns cols={COLUMNS_ALBUM} sort={sort} style={{ marginHorizontal: -12 }} />
          </Hero>
        }
      />
    </View>
  );
}

// --- 标签 ---------------------------------------------------------------------

/** 标签页：选中的标签（默认第一个）的曲目，页头与列头固定在顶部。 */
export function GenresPage() {
  const groups = groupsOf("genres");
  const current = computed(() => {
    const list = groups();
    if (list.length === 0) return null;
    const sel = genreSel();
    return list.find((g) => g.key === sel) ?? null;
  });
  // 没选或选中的标签已不在：选第一个。
  effect(() => {
    const list = groups();
    if (list.length > 0 && current() == null) untracked(() => setGenreSel(list[0].key));
  });
  return (
    <View style={{ flex: 1 }}>
      <If when={!libraryEmpty()} else={<NoLibrary />}>
        <If
          when={groups().length > 0}
          else={<EmptyState icon="tag" title={t("browse.noTagsTitle")} body={t("browse.noTagsBody")} />}
        >
          <Each of={current() != null ? [current()!.key] : []}>
            {(key) => <GenreDetail groupKey={key()} group={() => current()} />}
          </Each>
        </If>
      </If>
    </View>
  );
}

function GenreDetail(props: { groupKey: string; group: () => GroupJs | null }) {
  const sort = signal<TrackSort | null>(null);
  const base = computed(() => {
    libraryVersion();
    return Browse.groupIds("genres", props.groupKey);
  });
  const g = () => props.group() ?? { title: props.groupKey, count: 0, duration: 0 };
  const ids = sortedIds(base, sort);
  return (
    <PinnedTrackList
      ids={ids}
      cols={COLUMNS_LIBRARY}
      header={
        <View>
          <PageHeader
            title={`# ${g().title}`}
            subtitle={t("browse.librarySubtitle", { count: g().count, duration: formatTotal(g().duration) })}
            actions={<PillButton glyph="play" label={t("common.play")} onPress={() => playList(untracked(ids), 0)} />}
          />
          <TrackColumns cols={COLUMNS_LIBRARY} sort={sort} />
        </View>
      }
    />
  );
}
