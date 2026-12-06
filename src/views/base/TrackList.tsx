// 曲目列表（虚拟化）与详情页头、空曲库态（原 ui-views-base 的 lib.rs）。
import { computed, List, type ListRef, signal, Text, untracked, View, type JSX } from "nsh";
import { t } from "nsh/i18n";
import { Button } from "nsh/base";
import { Library } from "zeo-native";
import { PillButton } from "../../ui/components/Button";
import { EmptyState } from "../../ui/components/Page";
import {
  type Columns,
  ROW,
  trackRow,
  TrackRowView,
} from "../../ui/components/Tracks";
import { Icon } from "../../ui/icons/Icon";
import {
  BAR_SPACE,
  bar,
  border,
  fg,
  hover,
  mutedFg,
  PAGE_HEADER_PB,
  PAGE_X,
  primary,
} from "../../ui/theme";
import { openSettings, playback, playList } from "../../store";
import { TrackMenu } from "./TrackMenu";

/** 曲库为空时：去设置添加文件夹。 */
export function NoLibrary() {
  return (
    <EmptyState
      icon="folder"
      title={t("trackList.noLibraryTitle")}
      body={t("trackList.noLibraryBody")}
    >
      <View style={{ marginTop: 12 }}>
        <PillButton glyph="plus" label={t("trackList.addFolder")} onPress={() => openSettings("library")} />
      </View>
    </EmptyState>
  );
}

export interface TrackListProps {
  ids: () => number[];
  cols: Columns;
  /** 随内容滚动的页头（不给：页头在列表外，固定在顶部）。 */
  header?: JSX.Element;
  /** 当前所在的手动歌单（右键菜单可从中移除）。 */
  from?: number | null;
  /** 列表的 ref（定位到当前播放用）。 */
  listRef?: (ref: ListRef) => void;
  /** 视口里可见的行区间。 */
  onViewable?: (first: number, last: number) => void;
  /** 列表为空时显示。 */
  empty?: JSX.Element;
}

/** 曲目列表（虚拟化）：行双击播放、右键菜单；序号列显示列表位置（`cols.number`
 * 时显示标签曲目号）。 */
export function TrackList(props: TrackListProps) {
  return (
    <List
      each={props.ids()}
      keyExtractor={(id) => String(id)}
      estimatedItemSize={ROW}
      contentStyle={{ paddingBottom: BAR_SPACE }}
      style={{ flex: 1 }}
      header={props.header}
      empty={props.empty}
      ref={props.listRef}
      onViewableItemsChange={
        props.onViewable
          ? (info) => {
              const idx = info.viewableItems.map((v) => v.index ?? 0);
              if (idx.length > 0) props.onViewable!(Math.min(...idx), Math.max(...idx));
            }
          : undefined
      }
    >
      {(id, index) => {
        const track = trackRow(id);
        const play = () => playList(untracked(props.ids), untracked(index));
        return (
          <TrackMenu path={() => track()?.path ?? null} from={props.from} play={play}>
            <TrackRowView
              track={track}
              number={() => (props.cols.number ? String(track()?.track ?? "") : String(index() + 1))}
              cols={props.cols}
              onPlay={play}
              style={{ marginHorizontal: 20 }}
            />
          </TrackMenu>
        );
      }}
    </List>
  );
}

/** 整页曲目列表（音乐库、标签页共用）：`header`（页头 + 列头）固定在顶部，下面
 * 是虚拟化列表；正在播放的曲目滚出视野时右下角浮出「定位到当前播放」。 */
export function PinnedTrackList(props: {
  header: JSX.Element;
  ids: () => number[];
  cols: Columns;
  from?: number | null;
  empty?: JSX.Element;
}) {
  let list: ListRef | undefined;
  const viewable = signal<[number, number] | null>(null);
  const currentIndex = computed(() => {
    const path = playback().path;
    if (path == null) return -1;
    const [id] = Library.idsOf([path]);
    return props.ids().indexOf(id);
  });
  const showLocate = () => {
    const i = currentIndex();
    if (i < 0) return false;
    const v = viewable();
    return v == null || i < v[0] || i > v[1];
  };
  return (
    <View style={{ flex: 1, minWidth: 0 }}>
      {props.header}
      <TrackList
        ids={props.ids}
        cols={props.cols}
        from={props.from}
        empty={props.empty}
        listRef={(r) => (list = r)}
        onViewable={(first, last) => viewable.set([first, last])}
      />
      <If when={showLocate()}>
        <View
          role="button"
          accessibilityLabel={t("trackList.locatePlaying")}
          // 与浮动播放条同款底色：半透明 + 背景模糊（Windows 不画模糊）。
          class="shadow-md transition-colors backdrop-blur-[24px]"
          onPress={() => {
            const i = untracked(currentIndex);
            // 0.5 把当前行放到视口中央。
            if (i >= 0) list?.scrollToIndex({ index: i, viewPosition: 0.5, animated: true });
          }}
          hoverStyle={{ backgroundColor: hover() }}
          activeStyle={{ opacity: 0.7 }}
          style={{
            position: "absolute",
            right: 32,
            bottom: BAR_SPACE,
            width: 40,
            height: 40,
            borderRadius: 999,
            alignItems: "center",
            justifyContent: "center",
            borderWidth: 1,
            borderColor: border(),
            backgroundColor: bar(),
          }}
        >
          <Icon name="locate" size={18} color={fg()} />
        </View>
      </If>
    </View>
  );
}

export interface HeroProps {
  eyebrow: string;
  /** 封面或头像（「在列表中显示封面」关掉时不给）。 */
  art?: JSX.Element;
  title: string;
  subtitle: string;
  meta: string;
  onBack: () => void;
  onPlay: () => void;
  /** 页头下面（列头）。 */
  children?: JSX.Element;
}

/** 详情页的大头部：封面（或头像）、类别、标题、说明、播放按钮。 */
export function Hero(props: HeroProps) {
  return (
    <View desktop={{ windowDrag: true }} style={{ paddingHorizontal: PAGE_X, paddingBottom: PAGE_HEADER_PB, gap: 16 }}>
      <View desktop={{ windowDrag: false }} style={{ alignSelf: "flex-start", marginLeft: -8 }}>
        <Button
          accessibilityLabel={t("common.back")}
          onPress={() => props.onBack()}
          hoverStyle={{ backgroundColor: hover() }}
          activeStyle={{ opacity: 0.6 }}
          style={{ flexDirection: "row", alignItems: "center", gap: 2, height: 28, paddingLeft: 4, paddingRight: 10, borderRadius: 8 }}
        >
          <Icon name="chevronLeft" size={16} color={mutedFg()} />
          <Text style={{ fontSize: 13, lineHeight: 13, color: mutedFg() }}>{t("common.back")}</Text>
        </Button>
      </View>
      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 24 }}>
        {props.art}
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text
            class="transition-colors duration-300"
            style={{ fontSize: 11, lineHeight: 11, fontWeight: "600", letterSpacing: 0.8, color: primary() }}
          >
            {props.eyebrow}
          </Text>
          <Text style={{ numberOfLines: 2, fontSize: 32, fontWeight: "700", color: fg(), marginTop: 8 }}>{props.title}</Text>
          <Text style={{ numberOfLines: 1, fontSize: 15, lineHeight: 15, fontWeight: "500", color: fg(), marginTop: 8 }}>
            {props.subtitle}
          </Text>
          <Text style={{ numberOfLines: 1, fontSize: 13, lineHeight: 13, color: mutedFg(), marginTop: 6 }}>{props.meta}</Text>
          <View desktop={{ windowDrag: false }} style={{ flexDirection: "row", gap: 10, marginTop: 16 }}>
            <PillButton glyph="play" label={t("common.play")} onPress={() => props.onPlay()} />
          </View>
        </View>
      </View>
      {props.children}
    </View>
  );
}
