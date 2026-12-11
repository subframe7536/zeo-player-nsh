// Track table kit (formerly ui-components tracks.rs): column definitions, fixed-width
// cells, column headers, and track rows; shared by folders / browse / playlists / home.
// Row data is fetched per ID from Rust (`Library.row`).
import { computed, signal, Text, untracked, View } from 'nsh'
import type { Signal, ViewProps } from 'nsh'
import { t, t as tr } from 'nsh/i18n'
import { Browse, Library } from 'zeo-native'
import type { TrackRow as Row } from 'zeo-native'

import {
  coverFor,
  coversOn,
  currentPath,
  formatBytes,
  formatTime,
  isLiked,
  libraryVersion,
  openAlbum,
  shownPlaying,
  toggle,
  toggleLike,
} from '../../store'
import { Icon } from '../icons/Icon'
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
} from '../theme'

import { ArtistLinks } from './ArtistLinks'
import { Cover, CoverInitial, initialLetter } from './Cover'

/** Columns shown in a track list. */
export interface Columns {
  /** Number column shows tag track number (enabled only in album detail). */
  number: boolean
  /** Number column shows 1-based list index. */
  index: boolean
  cover: boolean
  album: boolean
  size: boolean
  /** Audio format (MP3 / FLAC / ...). */
  format: boolean
}

export const COLUMNS_ALL: Columns = {
  number: false,
  index: false,
  cover: true,
  album: true,
  size: false,
  format: false,
}
/** Library: 1-based list index + size column. */
export const COLUMNS_LIBRARY: Columns = {
  number: false,
  index: true,
  cover: true,
  album: true,
  size: true,
  format: false,
}
/** Album detail: header already has cover & album name; number column shows tag track number. */
export const COLUMNS_ALBUM: Columns = {
  number: true,
  index: false,
  cover: false,
  album: false,
  size: true,
  format: false,
}

/** Column widths (shared by headers, track rows, and folder rows for alignment). */
export const W_NUMBER = 32
export const W_COVER = 40
export const W_ALBUM = 220
export const W_SIZE = 72
export const W_FORMAT = 48
export const W_TIME = 56
export const W_LIKE = 32

/** Track row height. */
export const ROW = 56
/** Line heights for title / artist rows (taller than font size for breathing room). */
const TITLE_LINE = 20
const ARTIST_LINE = 18
/** Double-click window (single click selects, double click plays). */
const DOUBLE_CLICK = 450

/** Content-area width for breakpoints: live window width minus fixed sidebar. */
export const contentBreak = () => layoutWidth() - SIDEBAR
/** Collapse progressively on narrow windows: album (< 760), size (< 600), number (< 420). */
export const fitsAlbum = () => contentBreak() >= 760
export const fitsSize = () => contentBreak() >= 600
export const fitsNumber = () => contentBreak() >= 420

/** Audio format of a file (uppercase extension); CUE tracks (`album.cue#3`) return `CUE`. */
export function audioFormat(path: string): string {
  const name = path.split(/[\\/]/).pop() ?? ''
  const dot = name.lastIndexOf('.')
  if (dot <= 0) {
    return ''
  }
  return name
    .slice(dot + 1)
    .replace(/#.*/s, '')
    .toUpperCase()
}

const HEAD_TEXT = { fontSize: 11, lineHeight: 11, fontWeight: '600', letterSpacing: 0.6 } as const

/** Format pill (left-aligned in fixed column); renders nothing if empty. */
export function FormatCell(props: { value: string }) {
  return (
    <View style={{ width: W_FORMAT, alignItems: 'flex-start' }}>
      <If when={props.value !== ''}>
        <View
          style={{
            height: 18,
            paddingHorizontal: 5,
            justifyContent: 'center',
            borderRadius: 4,
            borderWidth: 1,
            borderColor: border(),
          }}
        >
          <Text
            style={{
              fontSize: 10,
              lineHeight: 10,
              fontWeight: '600',
              letterSpacing: 0.4,
              color: mutedFg(),
            }}
          >
            {props.value}
          </Text>
        </View>
      </If>
    </View>
  )
}

function Badge(props: { text: string; color: string }) {
  return (
    <View
      style={{
        height: 14,
        paddingHorizontal: 4,
        flexShrink: 0,
        justifyContent: 'center',
        borderRadius: 3,
        borderWidth: 1,
        borderColor: props.color,
      }}
    >
      <Text
        style={{
          fontSize: 9,
          lineHeight: 9,
          fontWeight: '600',
          letterSpacing: 0.3,
          color: props.color,
        }}
      >
        {props.text}
      </Text>
    </View>
  )
}

/** CUE track badge: 14 pt outlined pill matching quality badges. */
export function CueBadge() {
  return <Badge text="CUE" color={mutedFg()} />
}

/** Audio quality badge (HQ green / SQ blue / Hi-Res amber). */
export function QualityBadge(props: { tag: string }) {
  return <Badge text={props.tag} color={qualityColor(props.tag)} />
}

/** Right-aligned numeric value cell. */
export function ValueCell(props: { width: number; value: string }) {
  return (
    <View style={{ width: props.width, alignItems: 'flex-end' }}>
      <Text
        class="tabular-nums"
        style={{ numberOfLines: 1, fontSize: 13, lineHeight: 13, color: mutedFg() }}
      >
        {props.value}
      </Text>
    </View>
  )
}

// --- Column sorting -----------------------------------------------------------

export type SortKey = 'title' | 'album' | 'format' | 'size' | 'duration'
/** List sort state: column key and direction; `null` = page's default order. */
export interface TrackSort {
  key: SortKey
  desc: boolean
}

const sortLabel = (k: SortKey) => t(`tracks.${k}`)

/** Cycle sort state on header click: other/unsorted -> asc -> desc -> unsorted. */
export function cycleSort(current: TrackSort | null, key: SortKey): TrackSort | null {
  if (current && current.key === key) {
    return current.desc ? null : { key, desc: true }
  }
  return { key, desc: false }
}

/** Apply sort to track IDs (sorting runs in Rust, avoiding JS comparisons on large lists). */
export function sortedIds(
  ids: () => Array<number>,
  sort: () => TrackSort | null,
): () => Array<number> {
  return computed(() => {
    const list = ids()
    const s = sort()
    return s ? Browse.sortIds(list, s.key, s.desc) : list
  })
}

/** Column header label; interactive sort button when `sort` is provided
 * (`right` places the arrow before the label to preserve right alignment). */
function HeadLabel(props: { sortKey: SortKey; sort?: Signal<TrackSort | null>; right?: boolean }) {
  const active = () => {
    const s = props.sort?.()
    return s && s.key === props.sortKey ? s : null
  }
  const caption = () => (
    <Text style={{ ...HEAD_TEXT, color: active() ? fg() : faint() }}>
      {sortLabel(props.sortKey)}
    </Text>
  )
  if (!props.sort) {
    return <View>{caption()}</View>
  }
  const sort = props.sort
  const arrow = () => (
    <If when={active() !== null && active() !== undefined}>
      <Icon name={active()?.desc ? 'chevronDown' : 'chevronUp'} size={12} color={fg()} />
    </If>
  )
  return (
    <View
      role="button"
      accessibilityLabel={t('tracks.sortBy', { column: sortLabel(props.sortKey) })}
      onPress={() => sort.update((s) => cycleSort(s, props.sortKey))}
      activeStyle={{ opacity: 0.6 }}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 2, height: 20, cursor: 'pointer' }}
    >
      <If when={props.right} else={caption()}>
        {arrow()}
      </If>
      <If when={props.right} else={arrow()}>
        {caption()}
      </If>
    </View>
  )
}

export interface TrackColumnsProps extends Omit<ViewProps, 'children'> {
  cols: Columns
  /** Enables sortable column headers when provided. */
  sort?: Signal<TrackSort | null>
}

/** Track list column headers. */
export function TrackColumns(props: TrackColumnsProps) {
  const cols = props.cols
  return (
    <View
      testID="track-head"
      style={[
        {
          flexDirection: 'row',
          alignItems: 'center',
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
      <If when={cols.number || cols.index}>
        <If when={fitsNumber()}>
          <View style={{ width: W_NUMBER, alignItems: 'center' }}>
            <Text style={{ ...HEAD_TEXT, color: faint() }}>#</Text>
          </View>
        </If>
      </If>
      <If when={cols.cover}>
        <View style={{ width: W_COVER }} />
      </If>
      <View
        testID="track-head-title"
        style={{
          flex: 1,
          minWidth: 60,
          alignItems: 'flex-start',
          maxWidth: cols.album && fitsAlbum() ? '50%' : undefined,
        }}
      >
        <HeadLabel sortKey="title" sort={props.sort} />
      </View>
      <If when={cols.album}>
        <If when={fitsAlbum()}>
          <View
            testID="track-head-album"
            style={{ flex: 1, minWidth: W_ALBUM, alignItems: 'flex-start' }}
          >
            <HeadLabel sortKey="album" sort={props.sort} />
          </View>
        </If>
      </If>
      <If when={cols.format}>
        <If when={fitsSize()}>
          <View style={{ width: W_FORMAT, alignItems: 'flex-start' }}>
            <HeadLabel sortKey="format" sort={props.sort} />
          </View>
        </If>
      </If>
      <If when={cols.size}>
        <If when={fitsSize()}>
          <View style={{ width: W_SIZE, alignItems: 'flex-end' }}>
            <HeadLabel sortKey="size" sort={props.sort} right />
          </View>
        </If>
      </If>
      <View style={{ width: W_TIME, alignItems: 'flex-end' }}>
        <HeadLabel sortKey="duration" sort={props.sort} right />
      </View>
      {/* Like column (heart button on track rows). */}
      <View style={{ width: W_LIKE }} />
    </View>
  )
}

/** Reactive row data for one track (refetches on library version change). */
export function trackRow(id: () => number): () => Row | null {
  return computed(() => {
    libraryVersion()
    return Library.row(id())
  })
}

export interface TrackRowProps extends Omit<ViewProps, 'children' | 'onPress'> {
  track: () => Row | null
  /** Text shown in the number cell (list index / tag track number). */
  number: () => string
  cols: Columns
  /** Play on double-click (or single-click on number cell). */
  onPlay: () => void
  /** Externally controlled selection (defaults to current playing track). */
  selected?: () => boolean
  /** Fired on every press (with modifier keys). */
  onRowPress?: (e: {
    modifiers: { control: boolean; alt: boolean; shift: boolean; platform: boolean }
  }) => void
  /** Extra props attached to the row (drag gestures, context menu callback, etc.). */
  extra?: Partial<ViewProps>
}

/** Track row: number (waveform for current track, play/pause on hover), cover,
 * title + artist, album (links to album detail), duration, like button.
 * Single-click selects; double-click plays. */
export function TrackRowView(props: TrackRowProps) {
  const cols = props.cols
  const t = props.track
  const current = computed(() => {
    const row = t()
    return row !== null && row !== undefined && currentPath() === row.path
  })
  const selected = props.selected ? computed(props.selected) : current
  const playing = computed(() => current() && shownPlaying())
  const title = () => t()?.title ?? ''
  const liked = computed(() => {
    const row = t()
    return row !== null && row !== undefined && isLiked(row.path)
  })
  const hovering = signal(false)
  let last: { path: string; at: number } | null = null
  return (
    <View
      {...(props.extra ?? {})}
      role="button"
      accessibilityLabel={title()}
      accessibilityState={{ selected: selected() }}
      onMouseEnter={() => hovering.set(true)}
      onMouseLeave={() => hovering.set(false)}
      onPress={(e) => {
        const now = Date.now()
        const m = e.modifiers
        const plain = !m.platform && !m.control && !m.shift && !m.alt
        const path = untracked(t)?.path ?? null
        const hit =
          plain &&
          last !== null &&
          last !== undefined &&
          path === last.path &&
          now - last.at <= DOUBLE_CLICK
        props.onRowPress?.(e)
        if (hit) {
          last = null
          props.onPlay()
        } else if (plain && path !== null && path !== undefined) {
          last = { path, at: now }
        } else {
          last = null
        }
      }}
      style={[
        {
          height: ROW,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
          paddingHorizontal: 12,
          borderRadius: 10,
          backgroundColor: selected() ? alpha(primary(), 0.12) : current() ? hover() : undefined,
        },
        props.style,
      ]}
      hoverStyle={{ backgroundColor: selected() ? alpha(primary(), 0.18) : hover() }}
    >
      {/* Number cell is a clickable play button: inner press doesn't bubble to row, so single-click plays once. */}
      <If when={cols.number || cols.index}>
        <If when={fitsNumber()}>
          <View
            role="button"
            accessibilityLabel={
              playing()
                ? tr('player.pauseTitle', { title: title() })
                : tr('player.playTitle', { title: title() })
            }
            onPress={() => (untracked(current) ? toggle() : props.onPlay())}
            hoverStyle={{ backgroundColor: hover() }}
            activeStyle={{ opacity: 0.6 }}
            style={{
              width: W_NUMBER,
              height: 28,
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: 6,
            }}
          >
            <If
              when={hovering()}
              else={
                <If
                  when={current()}
                  else={
                    <Text
                      class="tabular-nums"
                      style={{ fontSize: 13, lineHeight: 13, color: faint() }}
                    >
                      {props.number()}
                    </Text>
                  }
                >
                  <Icon name={playing() ? 'wave' : 'play'} size={14} color={primary()} />
                </If>
              }
            >
              <Icon name={playing() ? 'pause' : 'play'} size={14} color={fg()} />
            </If>
          </View>
        </If>
      </If>
      <If when={cols.cover}>
        <If when={coversOn()} else={<Cover src={null} size={40} radius={6} />}>
          <CoverInitial
            src={t() ? coverFor(t()!.path, 40) : null}
            letter={t() ? initialLetter(t()!.title, t()!.path) : ''}
            size={40}
            radius={6}
          />
        </If>
      </If>
      <View
        style={{
          flex: 1,
          minWidth: 0,
          gap: STACK_GAP,
          maxWidth: cols.album && fitsAlbum() ? '50%' : undefined,
        }}
      >
        <Text
          class="transition-colors duration-300"
          style={{
            numberOfLines: 1,
            fontSize: 14,
            lineHeight: TITLE_LINE,
            fontWeight: '500',
            color: current() ? primary() : fg(),
          }}
        >
          {title()}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 }}>
          <If when={t()?.isCue === true}>
            <CueBadge />
          </If>
          <If when={t()?.quality !== null && t()?.quality !== undefined}>
            <QualityBadge tag={t()?.quality ?? ''} />
          </If>
          <ArtistLinks
            artists={t() ? (t()!.artists.length > 0 ? t()!.artists : [t()!.artist]) : []}
            size={12}
            lineHeight={ARTIST_LINE}
          />
        </View>
      </View>
      <If when={cols.album}>
        <If when={fitsAlbum()}>
          <AlbumLink track={t} />
        </If>
      </If>
      <If when={cols.format}>
        <If when={fitsSize()}>
          <FormatCell value={t() ? audioFormat(t()!.path) : ''} />
        </If>
      </If>
      <If when={cols.size}>
        <If when={fitsSize()}>
          <ValueCell width={W_SIZE} value={t() ? formatBytes(t()!.sizeBytes) : ''} />
        </If>
      </If>
      <ValueCell width={W_TIME} value={t() ? formatTime(t()!.duration) : ''} />
      <View style={{ width: W_LIKE, alignItems: 'center', justifyContent: 'center' }}>
        <View
          role="button"
          accessibilityLabel={liked() ? tr('player.unlike') : tr('player.like')}
          onPress={() => {
            const row = untracked(t)
            if (row) {
              toggleLike(row.path)
            }
          }}
          hoverStyle={{ backgroundColor: hover() }}
          activeStyle={{ opacity: 0.6 }}
          style={{
            width: 26,
            height: 26,
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: 6,
          }}
        >
          <If when={liked() || hovering()}>
            <Icon
              name={liked() ? 'heartFilled' : 'heart'}
              size={15}
              color={liked() ? likeRed() : faint()}
            />
          </If>
        </View>
      </View>
    </View>
  )
}

/** Album name link to album detail, sized tightly around the text itself. */
function AlbumLink(props: { track: () => Row | null }) {
  const hov = signal(false)
  const name = () => props.track()?.album ?? ''
  return (
    <View style={{ flex: 1, minWidth: W_ALBUM, alignItems: 'flex-start' }}>
      <View
        role="button"
        accessibilityLabel={name()}
        onMouseEnter={() => hov.set(true)}
        onMouseLeave={() => hov.set(false)}
        onPress={() => {
          const row = untracked(props.track)
          if (row) {
            const key = Library.albumKey(row.id)
            if (key !== null && key !== undefined) {
              openAlbum(key)
            }
          }
        }}
        style={{ maxWidth: '100%', cursor: 'pointer' }}
      >
        <Text
          class="transition-colors"
          style={{
            numberOfLines: 1,
            fontSize: 13,
            lineHeight: 13,
            color: hov() ? fg() : mutedFg(),
          }}
        >
          {name()}
        </Text>
      </View>
    </View>
  )
}
