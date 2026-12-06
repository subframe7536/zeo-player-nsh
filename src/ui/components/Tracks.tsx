// 曲目表套件（原 ui-components 的 tracks.rs）：列定义、定宽单元格、列头与曲目行；
// 文件夹 / 浏览 / 歌单 / 首页共用。行数据按 id 从 Rust 取（`Library.row`）。
import { computed, signal, type Signal, Text, untracked, View, type ViewProps } from "nsh";
import { t, t as tr } from "nsh/i18n";
import { Browse, Library, type TrackRow as Row } from "zeo-native";
import { ArtistLinks } from "./ArtistLinks";
import { CoverInitial, initialLetter } from "./Cover";
import { Icon } from "../icons/Icon";
import {
  alpha,
  border,
  faint,
  fg,
  hover,
  layoutWidth,
  likeRed,
  mutedFg,
  primary,
  qualityColor,
  SIDEBAR,
  STACK_GAP,
} from "../theme";
import {
  coverFor,
  coversOn,
  formatBytes,
  formatTime,
  isLiked,
  libraryVersion,
  openAlbum,
  playback,
  shownPlaying,
  toggle,
  toggleLike,
} from "../../store";

/** 曲目列表显示哪些列。 */
export interface Columns {
  /** 序号列显示标签曲目号（只有专辑详情开）。 */
  number: boolean;
  /** 序号列显示列表位置（1 起）。 */
  index: boolean;
  cover: boolean;
  album: boolean;
  size: boolean;
  /** 音频格式（MP3 / FLAC …）。 */
  format: boolean;
}

export const COLUMNS_ALL: Columns = { number: false, index: false, cover: true, album: true, size: false, format: false };
/** 音乐库：列表位置的序号列 + 大小列。 */
export const COLUMNS_LIBRARY: Columns = { number: false, index: true, cover: true, album: true, size: true, format: false };
/** 专辑详情：头部已有封面与专辑名；序号列显示标签曲目号。 */
export const COLUMNS_ALBUM: Columns = { number: true, index: false, cover: false, album: false, size: true, format: false };

/** 列宽（列头、曲目行、文件夹行共用，保证对齐）。 */
export const W_NUMBER = 32;
export const W_COVER = 40;
export const W_ALBUM = 220;
export const W_SIZE = 72;
export const W_FORMAT = 48;
export const W_TIME = 56;
export const W_LIKE = 32;

/** 曲目行高。 */
export const ROW = 56;
/** 曲名 / 艺术家两行的行高（比字号高，两行之间留出呼吸感）。 */
const TITLE_LINE = 20;
const ARTIST_LINE = 18;
/** 双击窗口（单击只选中，双击才播放）。 */
const DOUBLE_CLICK = 450;

/** 内容区的宽度断点取值：实时窗口宽度减去固定侧栏。 */
export const contentBreak = () => layoutWidth() - SIDEBAR;
/** 窄窗口里依次收起：专辑列（< 760）、大小列（< 600）、序号列（< 420）。 */
export const fitsAlbum = () => contentBreak() >= 760;
export const fitsSize = () => contentBreak() >= 600;
export const fitsNumber = () => contentBreak() >= 420;

/** 文件的音频格式（扩展名大写）；CUE 分轨（`专辑.cue#3`）为 CUE。 */
export function audioFormat(path: string): string {
  const name = path.split(/[\\/]/).pop() ?? "";
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return "";
  return name.slice(dot + 1).split("#")[0].toUpperCase();
}

const HEAD_TEXT = { fontSize: 11, lineHeight: 11, fontWeight: "600", letterSpacing: 0.6 } as const;

/** 格式小标签（定宽列内左对齐）；值为空时不画框。 */
export function FormatCell(props: { value: string }) {
  return (
    <View style={{ width: W_FORMAT, alignItems: "flex-start" }}>
      <If when={props.value !== ""}>
        <View style={{ height: 18, paddingHorizontal: 5, justifyContent: "center", borderRadius: 4, borderWidth: 1, borderColor: border() }}>
          <Text style={{ fontSize: 10, lineHeight: 10, fontWeight: "600", letterSpacing: 0.4, color: mutedFg() }}>{props.value}</Text>
        </View>
      </If>
    </View>
  );
}

function Badge(props: { text: string; color: string }) {
  return (
    <View
      style={{
        height: 14,
        paddingHorizontal: 4,
        flexShrink: 0,
        justifyContent: "center",
        borderRadius: 3,
        borderWidth: 1,
        borderColor: props.color,
      }}
    >
      <Text style={{ fontSize: 9, lineHeight: 9, fontWeight: "600", letterSpacing: 0.3, color: props.color }}>{props.text}</Text>
    </View>
  );
}

/** CUE 分轨小徽章：与音质徽章同款 14pt 描边小标。 */
export function CueBadge() {
  return <Badge text="CUE" color={mutedFg()} />;
}

/** 音质小徽章（HQ 绿 / SQ 蓝 / Hi-Res 黄）。 */
export function QualityBadge(props: { tag: string }) {
  return <Badge text={props.tag} color={qualityColor(props.tag)} />;
}

/** 右对齐的数值列。 */
export function ValueCell(props: { width: number; value: string }) {
  return (
    <View style={{ width: props.width, alignItems: "flex-end" }}>
      <Text class="tabular-nums" style={{ numberOfLines: 1, fontSize: 13, lineHeight: 13, color: mutedFg() }}>
        {props.value}
      </Text>
    </View>
  );
}

// --- 列排序 -------------------------------------------------------------------

export type SortKey = "title" | "album" | "format" | "size" | "duration";
/** 列表的排序状态：按哪列、是否倒序；`null` = 页面原本的顺序。 */
export interface TrackSort {
  key: SortKey;
  desc: boolean;
}

const sortLabel = (k: SortKey) => t(`tracks.${k}`);

/** 点一次列头后的状态：别的列 / 未排序 → 升序 → 降序 → 恢复原顺序。 */
export function cycleSort(current: TrackSort | null, key: SortKey): TrackSort | null {
  if (current && current.key === key) return current.desc ? null : { key, desc: true };
  return { key, desc: false };
}

/** 列表数据套上排序（排序在 Rust 里做，大列表不在 JS 里比较）。 */
export function sortedIds(ids: () => number[], sort: () => TrackSort | null): () => number[] {
  return computed(() => {
    const list = ids();
    const s = sort();
    return s ? Browse.sortIds(list, s.key, s.desc) : list;
  });
}

/** 列头文字；给了 `sort` 时是可按的排序钮（`right` 列的箭头放在文字前，保持右对齐）。 */
function HeadLabel(props: { sortKey: SortKey; sort?: Signal<TrackSort | null>; right?: boolean }) {
  const active = () => {
    const s = props.sort?.();
    return s && s.key === props.sortKey ? s : null;
  };
  const caption = () => (
    <Text style={{ ...HEAD_TEXT, color: active() ? fg() : faint() }}>{sortLabel(props.sortKey)}</Text>
  );
  if (!props.sort) return <View>{caption()}</View>;
  const sort = props.sort;
  const arrow = () => (
    <If when={active() != null}>
      <Icon name={active()?.desc ? "chevronDown" : "chevronUp"} size={12} color={fg()} />
    </If>
  );
  return (
    <View
      role="button"
      accessibilityLabel={t("tracks.sortBy", { column: sortLabel(props.sortKey) })}
      onPress={() => sort.update((s) => cycleSort(s, props.sortKey))}
      activeStyle={{ opacity: 0.6 }}
      style={{ flexDirection: "row", alignItems: "center", gap: 2, height: 20, cursor: "pointer" }}
    >
      {props.right ? arrow() : caption()}
      {props.right ? caption() : arrow()}
    </View>
  );
}

export interface TrackColumnsProps extends Omit<ViewProps, "children"> {
  cols: Columns;
  /** 给了就是可排序列头。 */
  sort?: Signal<TrackSort | null>;
}

/** 曲目列表的列头。 */
export function TrackColumns(props: TrackColumnsProps) {
  const cols = props.cols;
  return (
    <View
      testID="track-head"
      style={[
        {
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          height: 32,
          paddingHorizontal: 12,
          marginHorizontal: 20,
          borderBottomWidth: 1,
          borderBottomColor: border(),
        },
        props.style,
      ]}
    >
      {(cols.number || cols.index) && (
        <If when={fitsNumber()}>
          <View style={{ width: W_NUMBER, alignItems: "center" }}>
            <Text style={{ ...HEAD_TEXT, color: faint() }}>#</Text>
          </View>
        </If>
      )}
      {cols.cover && (
        <If when={coversOn()}>
          <View style={{ width: W_COVER }} />
        </If>
      )}
      <View
        testID="track-head-title"
        style={{ flex: 1, minWidth: 60, alignItems: "flex-start", maxWidth: cols.album && fitsAlbum() ? "50%" : undefined }}
      >
        <HeadLabel sortKey="title" sort={props.sort} />
      </View>
      {cols.album && (
        <If when={fitsAlbum()}>
          <View testID="track-head-album" style={{ flex: 1, minWidth: W_ALBUM, alignItems: "flex-start" }}>
            <HeadLabel sortKey="album" sort={props.sort} />
          </View>
        </If>
      )}
      {cols.format && (
        <If when={fitsSize()}>
          <View style={{ width: W_FORMAT, alignItems: "flex-start" }}>
            <HeadLabel sortKey="format" sort={props.sort} />
          </View>
        </If>
      )}
      {cols.size && (
        <If when={fitsSize()}>
          <View style={{ width: W_SIZE, alignItems: "flex-end" }}>
            <HeadLabel sortKey="size" sort={props.sort} right />
          </View>
        </If>
      )}
      <View style={{ width: W_TIME, alignItems: "flex-end" }}>
        <HeadLabel sortKey="duration" sort={props.sort} right />
      </View>
      {/* 喜欢列（曲目行的爱心按钮）。 */}
      <View style={{ width: W_LIKE }} />
    </View>
  );
}

/** 一首曲目的行数据（曲库版本变了重取）。 */
export function trackRow(id: () => number): () => Row | null {
  return computed(() => {
    libraryVersion();
    return Library.row(id());
  });
}

export interface TrackRowProps extends Omit<ViewProps, "children" | "onPress"> {
  track: () => Row | null;
  /** 序号格显示的文字（序号 / 标签曲目号）。 */
  number: () => string;
  cols: Columns;
  /** 双击（或序号格单击）播放。 */
  onPlay: () => void;
  /** 外部控制的选中态（不给时：当前曲目即选中）。 */
  selected?: () => boolean;
  /** 每次按下（带修饰键）。 */
  onRowPress?: (e: { modifiers: { control: boolean; alt: boolean; shift: boolean; platform: boolean } }) => void;
  /** 挂到行上的其它属性（拖动手势、右键前回调……）。 */
  extra?: Partial<ViewProps>;
}

/** 一行曲目：序号（当前曲目为音波，悬停变播放 / 暂停钮）、封面、曲名 + 艺术家、专辑
 * （可点进专辑页）、时长、喜欢按钮。单击选中，双击播放。 */
export function TrackRowView(props: TrackRowProps) {
  const cols = props.cols;
  const t = props.track;
  const current = computed(() => {
    const row = t();
    return row != null && playback().path === row.path;
  });
  const selected = () => (props.selected ? props.selected() : current());
  const playing = () => current() && shownPlaying();
  const title = () => t()?.title ?? "";
  const liked = computed(() => {
    const row = t();
    return row != null && isLiked(row.path);
  });
  const hovering = signal(false);
  let last: { path: string; at: number } | null = null;
  return (
    <View
      {...(props.extra ?? {})}
      role="button"
      accessibilityLabel={title()}
      accessibilityState={{ selected: selected() }}
      onMouseEnter={() => hovering.set(true)}
      onMouseLeave={() => hovering.set(false)}
      onPress={(e) => {
        const now = Date.now();
        const m = e.modifiers;
        const plain = !m.platform && !m.control && !m.shift && !m.alt;
        const path = untracked(t)?.path ?? null;
        const hit = plain && last != null && path === last.path && now - last.at <= DOUBLE_CLICK;
        props.onRowPress?.(e);
        if (hit) {
          last = null;
          props.onPlay();
        } else if (plain && path != null) {
          last = { path, at: now };
        } else {
          last = null;
        }
      }}
      style={[
        {
          height: ROW,
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          paddingHorizontal: 12,
          borderRadius: 10,
          backgroundColor: selected() ? alpha(primary(), 0.12) : current() ? hover() : undefined,
        },
        props.style,
      ]}
      hoverStyle={{ backgroundColor: selected() ? alpha(primary(), 0.18) : hover() }}
    >
      {(cols.number || cols.index) && (
        // 序号格是可按的播放钮：内层 press 不到行，单击只播一次。
        <If when={fitsNumber()}>
          <View
            role="button"
            accessibilityLabel={playing() ? tr("player.pauseTitle", { title: title() }) : tr("player.playTitle", { title: title() })}
            onPress={() => (untracked(current) ? toggle() : props.onPlay())}
            hoverStyle={{ backgroundColor: hover() }}
            activeStyle={{ opacity: 0.6 }}
            style={{ width: W_NUMBER, height: 28, alignItems: "center", justifyContent: "center", borderRadius: 6 }}
          >
            <If
              when={hovering()}
              else={
                <If
                  when={current()}
                  else={
                    <Text class="tabular-nums" style={{ fontSize: 13, lineHeight: 13, color: faint() }}>
                      {props.number()}
                    </Text>
                  }
                >
                  <Icon name={playing() ? "wave" : "play"} size={14} color={primary()} />
                </If>
              }
            >
              <Icon name={playing() ? "pause" : "play"} size={14} color={fg()} />
            </If>
          </View>
        </If>
      )}
      {cols.cover && (
        <If when={coversOn()}>
          <CoverInitial
            src={t() ? coverFor(t()!.path, 40) : null}
            letter={t() ? initialLetter(t()!.title, t()!.path) : ""}
            size={40}
            radius={6}
          />
        </If>
      )}
      <View style={{ flex: 1, minWidth: 0, gap: STACK_GAP, maxWidth: cols.album && fitsAlbum() ? "50%" : undefined }}>
        <Text
          class="transition-colors duration-300"
          style={{
            numberOfLines: 1,
            fontSize: 14,
            lineHeight: TITLE_LINE,
            fontWeight: "500",
            color: current() ? primary() : fg(),
          }}
        >
          {title()}
        </Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, minWidth: 0 }}>
          <If when={t()?.isCue === true}>
            <CueBadge />
          </If>
          <If when={t()?.quality != null}>
            <QualityBadge tag={t()?.quality ?? ""} />
          </If>
          <ArtistLinks
            artists={t() ? (t()!.artists.length > 0 ? t()!.artists : [t()!.artist]) : []}
            size={12}
            lineHeight={ARTIST_LINE}
          />
        </View>
      </View>
      {cols.album && (
        <If when={fitsAlbum()}>
          <AlbumLink track={t} />
        </If>
      )}
      {cols.format && (
        <If when={fitsSize()}>
          <FormatCell value={t() ? audioFormat(t()!.path) : ""} />
        </If>
      )}
      {cols.size && (
        <If when={fitsSize()}>
          <ValueCell width={W_SIZE} value={t() ? formatBytes(t()!.sizeBytes) : ""} />
        </If>
      )}
      <ValueCell width={W_TIME} value={t() ? formatTime(t()!.duration) : ""} />
      <View style={{ width: W_LIKE, alignItems: "center", justifyContent: "center" }}>
        <View
          role="button"
          accessibilityLabel={liked() ? tr("player.unlike") : tr("player.like")}
          onPress={() => {
            const row = untracked(t);
            if (row) toggleLike(row.path);
          }}
          hoverStyle={{ backgroundColor: hover() }}
          activeStyle={{ opacity: 0.6 }}
          style={{ width: 26, height: 26, alignItems: "center", justifyContent: "center", borderRadius: 6 }}
        >
          <If when={liked() || hovering()}>
            <Icon name={liked() ? "heartFilled" : "heart"} size={15} color={liked() ? likeRed() : faint()} />
          </If>
        </View>
      </View>
    </View>
  );
}

/** 专辑名是进专辑详情的链接，只包住文字本身。 */
function AlbumLink(props: { track: () => Row | null }) {
  const hov = signal(false);
  const name = () => props.track()?.album ?? "";
  return (
    <View style={{ flex: 1, minWidth: W_ALBUM, alignItems: "flex-start" }}>
      <View
        role="button"
        accessibilityLabel={name()}
        onMouseEnter={() => hov.set(true)}
        onMouseLeave={() => hov.set(false)}
        onPress={() => {
          const row = untracked(props.track);
          if (row) {
            const key = Library.albumKey(row.id);
            if (key != null) openAlbum(key);
          }
        }}
        style={{ maxWidth: "100%", cursor: "pointer" }}
      >
        <Text
          class="transition-colors"
          style={{ numberOfLines: 1, fontSize: 13, lineHeight: 13, color: hov() ? fg() : mutedFg() }}
        >
          {name()}
        </Text>
      </View>
    </View>
  );
}
