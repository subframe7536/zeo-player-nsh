import { Text, View } from 'nsh'
import type { Signal, ViewProps } from 'nsh'
import { t } from 'nsh/i18n'

import { cycleSort } from '../../lib/trackSort'
import type { SortKey, TrackSort } from '../../lib/trackSort'
import { fg, faint, border } from '../../styles/theme'
import { Icon } from '../icons/Icon'

import {
  fitsNumber,
  W_NUMBER,
  W_COVER,
  fitsAlbum,
  W_ALBUM_ARTIST,
  TITLE_CELL,
  W_ALBUM,
  fitsSize,
  fitsQuality,
  W_QUALITY,
  W_AUDIO_QUALITY,
  W_CODEC,
  W_CHANNELS,
  W_FORMAT,
  W_SIZE,
  W_TIME,
  W_LIKE,
} from './columns'
import type { Columns } from './columns'

const HEAD_TEXT = { fontSize: 11, lineHeight: 11, fontWeight: '600', letterSpacing: 0.6 } as const

const sortLabel = (k: SortKey) => t(`tracks.${k}`)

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
          ...TITLE_CELL,
          alignItems: 'flex-start',
        }}
      >
        <HeadLabel sortKey="title" sort={props.sort} />
      </View>
      <If when={cols.albumArtist}>
        <If when={fitsAlbum()}>
          <View
            testID="track-head-album-artist"
            style={{ flex: 1, minWidth: W_ALBUM_ARTIST, alignItems: 'flex-start' }}
          >
            <HeadLabel sortKey="albumArtist" sort={props.sort} />
          </View>
        </If>
      </If>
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
      <If when={cols.audioDetails && fitsQuality()}>
        <View testID="track-head-codec" style={{ width: W_CODEC, alignItems: 'flex-start' }}>
          <HeadLabel sortKey="codec" sort={props.sort} />
        </View>
        <View testID="track-head-channels" style={{ width: W_CHANNELS, alignItems: 'flex-end' }}>
          <HeadLabel sortKey="channels" sort={props.sort} right />
        </View>
      </If>
      <If when={cols.quality}>
        <If when={fitsQuality()}>
          <View
            testID="track-head-quality"
            style={{
              width: cols.audioDetails ? W_AUDIO_QUALITY : W_QUALITY,
              alignItems: 'flex-start',
            }}
          >
            <HeadLabel sortKey="quality" sort={props.sort} />
          </View>
        </If>
      </If>
      <If when={cols.format}>
        <If when={fitsQuality()}>
          <View style={{ width: W_FORMAT, alignItems: 'flex-start' }}>
            <HeadLabel sortKey="format" sort={props.sort} />
          </View>
        </If>
      </If>
      <If when={cols.size}>
        <If when={fitsSize(cols)}>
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
