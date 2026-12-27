import { computed, signal, View, untracked, Text } from 'nsh'
// Track table kit (formerly ui-components tracks.rs): column definitions, fixed-width
// cells, column headers, and track rows; shared by folders / browse / playlists / home.
// Row data is fetched per ID from Rust (`Library.row`).
import type { ViewProps } from 'nsh'
import { t as tr } from 'nsh/i18n'
import { Library } from 'zeo-core'
import type { TrackRow as Row } from 'zeo-core'

import { useApp } from '../../hooks/useApp'
import { useWindowUi } from '../../hooks/useWindowUi'
import { audioFormat, audioSpec } from '../../lib/audio'
import { formatBytes, formatTime } from '../../lib/format'
import { alpha, primary, hover, faint, fg, STACK_GAP, likeRed, mutedFg } from '../../styles/theme'
import { Icon } from '../icons/Icon'
import { ArtistLinks } from '../media/ArtistLinks'
import { CueBadge, QualityBadge, FormatCell } from '../media/Badges'
import { Cover, CoverInitial, initialLetter } from '../media/Cover'

import {
  ROW,
  fitsNumber,
  W_NUMBER,
  fitsAlbum,
  fitsSize,
  fitsQuality,
  W_QUALITY,
  W_AUDIO_QUALITY,
  W_CODEC,
  W_CHANNELS,
  W_SIZE,
  W_TIME,
  W_LIKE,
  W_ALBUM_ARTIST,
  TITLE_CELL,
  W_ALBUM,
} from './columns'
import type { Columns } from './columns'
import { ValueCell } from './ValueCell'

/** Line heights for title / artist rows (taller than font size for breathing room). */
const TITLE_LINE = 20

const ARTIST_LINE = 18

/** Double-click window (single click selects, double click plays). */
const DOUBLE_CLICK = 450

/** Reactive row data for one track (refetches on library version change). */
export function trackRow(id: () => number): () => Row | null {
  const { libraryVersion } = useApp().library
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
  const app = useApp()
  const { currentPath, shownPlaying, toggle } = app.player
  const { isLiked, toggleLike } = app.playlists
  const { coversOn } = app.settings
  const { coverFor } = app.covers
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
            src={t() ? coverFor(t()!.path) : null}
            letter={t() ? initialLetter(t()!.title, t()!.path) : ''}
            size={40}
            radius={6}
          />
        </If>
      </If>
      <View
        style={{
          ...TITLE_CELL,
          gap: STACK_GAP,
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
      <If when={cols.albumArtist}>
        <If when={fitsAlbum()}>
          <View
            style={{
              flex: 1,
              minWidth: W_ALBUM_ARTIST,
              alignItems: 'flex-start',
              overflow: 'hidden',
            }}
          >
            <If when={(t()?.albumArtist ?? '') !== ''}>
              <Text
                style={{
                  numberOfLines: 1,
                  fontSize: 13,
                  lineHeight: 13,
                  color: mutedFg(),
                }}
              >
                {t()?.albumArtist ?? ''}
              </Text>
            </If>
          </View>
        </If>
      </If>
      <If when={cols.album}>
        <If when={fitsAlbum()}>
          <AlbumLink track={t} />
        </If>
      </If>
      <If when={cols.audioDetails && fitsQuality()}>
        <View style={{ width: W_CODEC, overflow: 'hidden' }}>
          <Text style={{ numberOfLines: 1, fontSize: 12, lineHeight: 12, color: mutedFg() }}>
            {t()?.codec || '—'}
          </Text>
        </View>
        <ValueCell width={W_CHANNELS} value={t()?.channels ? String(t()?.channels) : '—'} />
      </If>
      <If when={cols.quality}>
        <If when={fitsQuality()}>
          <View
            style={{
              width: cols.audioDetails ? W_AUDIO_QUALITY : W_QUALITY,
              alignItems: 'flex-start',
              overflow: 'hidden',
            }}
          >
            <Text
              class="tabular-nums"
              style={{
                numberOfLines: 1,
                fontSize: 12,
                lineHeight: 12,
                color: mutedFg(),
              }}
            >
              {t() ? audioSpec(t()!, !cols.audioDetails) : ''}
            </Text>
          </View>
        </If>
      </If>
      <If when={cols.format}>
        <If when={fitsQuality()}>
          <FormatCell value={t() ? audioFormat(t()!.path) : ''} />
        </If>
      </If>
      <If when={cols.size}>
        <If when={fitsSize(cols)}>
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
  const { openAlbum } = useWindowUi()
  const hov = signal(false)
  const name = () => props.track()?.album ?? ''
  return (
    <View style={{ flex: 1, minWidth: W_ALBUM, alignItems: 'flex-start', overflow: 'hidden' }}>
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
              openAlbum(key, row.id)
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
