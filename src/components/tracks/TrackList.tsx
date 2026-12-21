// Virtualized track list, detail page hero header, and empty library state (formerly ui-views-base's lib.rs).

import { List, untracked, signal, computed, View } from 'nsh'
import type { JSX, ListRef, StyleProp, ViewStyle } from 'nsh'
import { t } from 'nsh/i18n'
import { Library } from 'zeo-core'

import { useApp } from '../../hooks/useApp'
import { BAR_SPACE, hover, border, bar, fg } from '../../styles/theme'
import { Icon } from '../icons/Icon'

import { ROW } from './columns'
import type { Columns } from './columns'
import { TrackMenu } from './TrackMenu'
import { trackRow, TrackRowView } from './TrackRow'

export interface TrackListProps {
  ids: () => Array<number>
  cols: Columns
  /** Scrollable header inside the list (omit for a fixed header outside the list). */
  header?: JSX.Element
  /** Current manual playlist ID (context menu can remove tracks from it). */
  from?: number | null
  /** List ref (used to scroll to the currently playing track). */
  listRef?: (ref: ListRef) => void
  /** Visible row index range in the viewport. */
  onViewable?: (first: number, last: number) => void
  /** Optional style applied to each track row (e.g. detail transition opacity/offset). */
  rowStyle?: StyleProp<ViewStyle>
  /** Shown when the list is empty. */
  empty?: JSX.Element
}

/** Virtualized track list: double-click to play, context menu; index column shows list position (or track tag number when `cols.number` is set). */
export function TrackList(props: TrackListProps) {
  const { playList } = useApp().player
  return (
    <List
      each={props.ids()}
      keyExtractor={String}
      estimatedItemSize={ROW}
      contentStyle={{ paddingBottom: BAR_SPACE }}
      style={{ flex: 1 }}
      header={props.header}
      empty={props.empty}
      ref={props.listRef}
      onViewableItemsChange={
        props.onViewable
          ? (info) => {
              const idx = info.viewableItems.map((v) => v.index ?? 0)
              if (idx.length > 0) {
                props.onViewable!(Math.min(...idx), Math.max(...idx))
              }
            }
          : undefined
      }
    >
      {(id, index) => {
        const track = trackRow(id)
        const play = () => playList(untracked(props.ids), untracked(index))
        return (
          <View style={props.rowStyle}>
            <TrackMenu path={() => track()?.path ?? null} from={props.from} play={play}>
              <TrackRowView
                track={track}
                number={() =>
                  props.cols.number ? String(track()?.track ?? '') : String(index() + 1)
                }
                cols={props.cols}
                onPlay={play}
                style={{ marginHorizontal: 20 }}
              />
            </TrackMenu>
          </View>
        )
      }}
    </List>
  )
}

/** Full-page track list (shared by Library and Tags): `header` (page header + column headers) is pinned at the top above
 * the virtualized list; shows a floating "Locate playing" button at bottom-right when the active track scrolls out of view. */
export function PinnedTrackList(props: {
  header: JSX.Element
  ids: () => Array<number>
  cols: Columns
  from?: number | null
  empty?: JSX.Element
}) {
  const { currentPath } = useApp().player
  let list: ListRef | undefined
  const viewable = signal<[number, number] | null>(null)
  const currentIndex = computed(() => {
    const path = currentPath()
    if (path === null || path === undefined) {
      return -1
    }
    const id = Library.idsOf([path])[0]!
    return props.ids().indexOf(id)
  })
  const showLocate = () => {
    const i = currentIndex()
    if (i < 0) {
      return false
    }
    const v = viewable()
    return v === null || v === undefined || i < v[0] || i > v[1]
  }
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
          accessibilityLabel={t('trackList.locatePlaying')}
          // Same surface style as the floating player bar: translucent + backdrop blur.
          class="shadow-md transition-colors backdrop-blur-[24px]"
          onPress={() => {
            const i = untracked(currentIndex)
            // 0.5 centers the current row in the viewport.
            if (i >= 0) {
              list?.scrollToIndex({ index: i, viewPosition: 0.5, animated: true })
            }
          }}
          hoverStyle={{ backgroundColor: hover() }}
          activeStyle={{ opacity: 0.7 }}
          style={{
            position: 'absolute',
            right: 32,
            bottom: BAR_SPACE,
            width: 40,
            height: 40,
            borderRadius: 999,
            alignItems: 'center',
            justifyContent: 'center',
            borderWidth: 1,
            borderColor: border(),
            backgroundColor: bar(),
          }}
        >
          <Icon name="locate" size={18} color={fg()} />
        </View>
      </If>
    </View>
  )
}
