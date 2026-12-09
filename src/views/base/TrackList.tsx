// Virtualized track list, detail page hero header, and empty library state (formerly ui-views-base's lib.rs).
import { computed, List, signal, Text, untracked, View } from 'nsh'
import type { ListRef, JSX } from 'nsh'
import { Button } from 'nsh/base'
import { t } from 'nsh/i18n'
import { Library } from 'zeo-native'

import { currentPath, openSettings, playList } from '../../store'
import { PillButton } from '../../ui/components/Button'
import { EmptyState } from '../../ui/components/Page'
import { ROW, trackRow, TrackRowView } from '../../ui/components/Tracks'
import type { Columns } from '../../ui/components/Tracks'
import { Icon } from '../../ui/icons/Icon'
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
} from '../../ui/theme'

import { TrackMenu } from './TrackMenu'

/** Shown when the library is empty: directs user to Settings to add folders. */
export function NoLibrary() {
  return (
    <EmptyState
      icon="folder"
      title={t('trackList.noLibraryTitle')}
      body={t('trackList.noLibraryBody')}
    >
      <View style={{ marginTop: 12 }}>
        <PillButton
          glyph="plus"
          label={t('trackList.addFolder')}
          onPress={() => openSettings('library')}
        />
      </View>
    </EmptyState>
  )
}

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
  /** Shown when the list is empty. */
  empty?: JSX.Element
}

/** Virtualized track list: double-click to play, context menu; index column shows list position (or track tag number when `cols.number` is set). */
export function TrackList(props: TrackListProps) {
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
          // Same surface style as the floating player bar: translucent + backdrop blur (Windows skips blur).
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

export interface HeroProps {
  eyebrow: string
  /** Cover or avatar (omitted when "Show covers in lists" is off). */
  art?: JSX.Element
  title: string
  subtitle: string
  meta: string
  onBack: () => void
  onPlay: () => void
  /** Below the header (column headers). */
  children?: JSX.Element
}

/** Large detail page header: cover/avatar, eyebrow, title, subtitle, meta, and play button. */
export function Hero(props: HeroProps) {
  return (
    <View
      desktop={{ windowDrag: true }}
      style={{ paddingHorizontal: PAGE_X, paddingBottom: PAGE_HEADER_PB, gap: 16 }}
    >
      <View desktop={{ windowDrag: false }} style={{ alignSelf: 'flex-start', marginLeft: -8 }}>
        <Button
          accessibilityLabel={t('common.back')}
          onPress={() => props.onBack()}
          hoverStyle={{ backgroundColor: hover() }}
          activeStyle={{ opacity: 0.6 }}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 2,
            height: 28,
            paddingLeft: 4,
            paddingRight: 10,
            borderRadius: 8,
          }}
        >
          <Icon name="chevronLeft" size={16} color={mutedFg()} />
          <Text style={{ fontSize: 13, lineHeight: 13, color: mutedFg() }}>{t('common.back')}</Text>
        </Button>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 24 }}>
        {props.art}
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text
            class="transition-colors duration-300"
            style={{
              fontSize: 11,
              lineHeight: 11,
              fontWeight: '600',
              letterSpacing: 0.8,
              color: primary(),
            }}
          >
            {props.eyebrow}
          </Text>
          <Text
            style={{ numberOfLines: 2, fontSize: 32, fontWeight: '700', color: fg(), marginTop: 8 }}
          >
            {props.title}
          </Text>
          <Text
            style={{
              numberOfLines: 1,
              fontSize: 15,
              lineHeight: 15,
              fontWeight: '500',
              color: fg(),
              marginTop: 8,
            }}
          >
            {props.subtitle}
          </Text>
          <Text
            style={{
              numberOfLines: 1,
              fontSize: 13,
              lineHeight: 13,
              color: mutedFg(),
              marginTop: 6,
            }}
          >
            {props.meta}
          </Text>
          <View
            desktop={{ windowDrag: false }}
            style={{ flexDirection: 'row', gap: 10, marginTop: 16 }}
          >
            <PillButton glyph="play" label={t('common.play')} onPress={() => props.onPlay()} />
          </View>
        </View>
      </View>
      {props.children}
    </View>
  )
}
