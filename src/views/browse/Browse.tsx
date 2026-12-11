// Library / Artists / Albums / Tags pages (formerly ui-view-browse and ui-views/library):
// library tracks grouped by key (grouping runs in Rust), group grid + detail list.
import { computed, effect, Image, List, signal, Text, untracked, View } from 'nsh'
import type { ListRef } from 'nsh'
import { Button } from 'nsh/base'
import { t } from 'nsh/i18n'
import { Browse, Library } from 'zeo-native'
import type { GroupJs } from 'zeo-native'

import {
  albumSel,
  artistSel,
  coverForAlways,
  coversOn,
  formatTotal,
  genreSel,
  libraryVersion,
  playList,
  setAlbumSel,
  setArtistSel,
  setGenreSel,
} from '../../store'
import { PillButton } from '../../ui/components/Button'
import { Cover, CoverInitial } from '../../ui/components/Cover'
import { EmptyState, PageHeader } from '../../ui/components/Page'
import {
  COLUMNS_ALBUM,
  COLUMNS_LIBRARY,
  contentBreak,
  sortedIds,
  TrackColumns,
} from '../../ui/components/Tracks'
import type { TrackSort } from '../../ui/components/Tracks'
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
} from '../../ui/theme'
import { Hero, NoLibrary, PinnedTrackList, TrackList } from '../base/TrackList'

/** Whether the library is empty. */
export const libraryEmpty = computed(() => {
  libraryVersion()
  return Library.count() === 0
})

function groupsOf(kind: 'artists' | 'albums' | 'genres') {
  return computed(() => {
    libraryVersion()
    return Browse.groups(kind)
  })
}

/** Shared column count for Artists / Albums grids: 184px card cadence with `CARD_PAD` spacing. */
function gridColumns(): number {
  const width = contentBreak() - 2 * (PAGE_X - CARD_PAD)
  return Math.min(10, Math.max(2, Math.floor((width + CARD_PAD) / (184 + CARD_PAD))))
}

// --- Library --------------------------------------------------------------------

/** Library: all tracks (page header and column headers pinned at top); includes track number and size columns. */
export function LibraryPage() {
  // Column sort (page-local state, resets on leave); playback and locate follow display order.
  const sort = signal<TrackSort | null>(null)
  const allIds = computed(() => {
    libraryVersion()
    return Library.allIds()
  })
  const ids = sortedIds(allIds, sort)
  const totals = computed(() => Browse.totals(allIds()))
  return (
    <View style={{ flex: 1 }}>
      <If when={!libraryEmpty()} else={<NoLibrary />}>
        <PinnedTrackList
          ids={ids}
          cols={COLUMNS_LIBRARY}
          header={
            <View>
              <PageHeader
                title={t('nav.library')}
                subtitle={t('browse.librarySubtitle', {
                  count: totals().count,
                  duration: formatTotal(totals().duration),
                })}
                actions={
                  <PillButton
                    glyph="play"
                    label={t('common.playAll')}
                    onPress={() => playList(untracked(ids), 0)}
                  />
                }
              />
              <TrackColumns cols={COLUMNS_LIBRARY} sort={sort} />
            </View>
          }
        />
      </If>
    </View>
  )
}

// --- Avatar / Grid Card -------------------------------------------------------

/** Circular avatar: cover or initial letter. Fills width as a square when `size` is omitted. */
export function Avatar(props: {
  cover: string | null
  name: string
  size?: number | null
  class?: string
}) {
  const glyph = () => (props.size !== null && props.size !== undefined ? props.size * 0.4 : 64)
  const src = () =>
    props.cover !== null && props.cover !== undefined
      ? coverForAlways(props.cover, props.size ?? 168)
      : null
  return (
    <View
      class={props.class}
      style={[
        {
          borderRadius: 9999,
          overflow: 'hidden',
          backgroundColor: muted(),
          alignItems: 'center',
          justifyContent: 'center',
        },
        props.size !== null && props.size !== undefined
          ? { width: props.size, height: props.size }
          : { width: '100%', aspectRatio: 1 },
      ]}
    >
      <Text style={{ fontSize: glyph(), lineHeight: glyph(), fontWeight: '600', color: mutedFg() }}>
        {Array.from(props.name)[0] ?? ''}
      </Text>
      <If when={src() !== null && src() !== undefined}>
        <Image
          src={src() ?? ''}
          style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, objectFit: 'cover' }}
        />
      </If>
    </View>
  )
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
  )
}

function CardText(props: { title: string; subtitle: string; center?: boolean }) {
  return (
    <View
      style={{
        gap: STACK_GAP,
        paddingHorizontal: 2,
        alignItems: props.center ? 'center' : undefined,
      }}
    >
      <Text
        style={{ numberOfLines: 1, fontSize: 14, lineHeight: 14, fontWeight: '600', color: fg() }}
      >
        {props.title}
      </Text>
      <Text style={{ numberOfLines: 1, fontSize: 12, lineHeight: 12, color: mutedFg() }}>
        {props.subtitle}
      </Text>
    </View>
  )
}

/** Albums grid list ref (used by memory bench scroll script; `null` when not on Albums grid). */
export let benchGrid: ListRef | null = null

function GroupGrid(props: {
  groups: () => Array<GroupJs>
  testID?: string
  title: string
  subtitle: string
  card: (g: () => GroupJs) => unknown
  gridRef?: boolean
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
          if (props.gridRef) {
            benchGrid = r
          }
        }}
      >
        {(g) => props.card(g) as never}
      </List>
    </View>
  )
}

// --- Artists --------------------------------------------------------------------

function albumsText(g: GroupJs): string {
  return t('browse.artistMeta', { count: g.count, albums: g.albumCount })
}

/** Artists grid; shows artist detail when selected (deep-linked from Home hot artists and artist links). */
export function ArtistsPage() {
  const groups = groupsOf('artists')
  return (
    <View style={{ flex: 1 }}>
      <If when={!libraryEmpty()} else={<NoLibrary />}>
        <If
          when={artistSel() !== null && artistSel() !== undefined}
          else={
            <GroupGrid
              testID="artist-grid"
              groups={groups}
              title={t('nav.artists')}
              subtitle={t('browse.artistsCount', { count: groups().length })}
              card={(g) => (
                <GridCard label={g().title} onPress={() => setArtistSel(untracked(g).key)}>
                  <If when={coversOn()} else={<Cover src={null} radius={9999} />}>
                    <Avatar cover={g().cover ?? null} name={g().title} />
                  </If>
                  <CardText title={g().title} subtitle={albumsText(g())} />
                </GridCard>
              )}
            />
          }
        >
          {/* Rebuild page when selection changes (keyed by value). */}
          <Each of={artistSel() !== null && artistSel() !== undefined ? [artistSel()!] : []}>
            {(key) => <ArtistDetail groupKey={key()} />}
          </Each>
        </If>
      </If>
    </View>
  )
}

function ArtistDetail(props: { groupKey: string }) {
  const group = untracked(() => Browse.group('artists', props.groupKey))
  if (!group) {
    setArtistSel(null)
    return <View />
  }
  const sort = signal<TrackSort | null>(null)
  const base = computed(() => {
    libraryVersion()
    return Browse.groupIds('artists', props.groupKey)
  })
  const ids = sortedIds(base, sort)
  return (
    <View style={{ flex: 1 }}>
      <TrackList
        ids={ids}
        cols={COLUMNS_LIBRARY}
        header={
          <Hero
            eyebrow={t('browse.artistEyebrow')}
            art={
              coversOn() ? (
                <Avatar
                  class="shadow-xl"
                  cover={group.cover ?? null}
                  name={group.title}
                  size={200}
                />
              ) : (
                <Cover class="shadow-xl" src={null} size={200} radius={9999} />
              )
            }
            title={group.title}
            subtitle={albumsText(group)}
            meta={formatTotal(group.duration)}
            onBack={() => setArtistSel(null)}
            onPlay={() => playList(untracked(ids), 0)}
          >
            {/* Detail list shares Library columns (index / size). */}
            <TrackColumns cols={COLUMNS_LIBRARY} sort={sort} style={{ marginHorizontal: -12 }} />
          </Hero>
        }
      />
    </View>
  )
}

// --- Albums ---------------------------------------------------------------------

/** Albums grid; shows album detail when selected. */
export function AlbumsPage() {
  const groups = groupsOf('albums')
  return (
    <View style={{ flex: 1 }}>
      <If when={!libraryEmpty()} else={<NoLibrary />}>
        <If
          when={albumSel() !== null && albumSel() !== undefined}
          else={
            <GroupGrid
              gridRef
              groups={groups}
              title={t('nav.albums')}
              subtitle={t('browse.albumsCount', { count: groups().length })}
              card={(g) => (
                <GridCard label={g().title} onPress={() => setAlbumSel(untracked(g).key)}>
                  <If
                    when={coversOn()}
                    else={<Cover class="shadow-md" src={null} radius={CARD_ART_RADIUS} />}
                  >
                    <CoverInitial
                      class="shadow-md"
                      src={
                        g().cover !== null && g().cover !== undefined
                          ? coverForAlways(g().cover!, 184)
                          : null
                      }
                      letter={Array.from(g().title)[0] ?? ''}
                      radius={CARD_ART_RADIUS}
                    />
                  </If>
                  <CardText title={g().title} subtitle={g().subtitle} />
                </GridCard>
              )}
            />
          }
        >
          <Each of={albumSel() !== null && albumSel() !== undefined ? [albumSel()!] : []}>
            {(key) => <AlbumDetail groupKey={key()} />}
          </Each>
        </If>
      </If>
    </View>
  )
}

function AlbumDetail(props: { groupKey: string }) {
  const group = untracked(() => Browse.group('albums', props.groupKey))
  if (!group) {
    setAlbumSel(null)
    return <View />
  }
  const sort = signal<TrackSort | null>(null)
  const base = computed(() => {
    libraryVersion()
    return Browse.groupIds('albums', props.groupKey)
  })
  const ids = sortedIds(base, sort)
  const meta = [
    group.year !== null && group.year !== undefined ? String(group.year) : null,
    t('browse.albumMetaTracks', { count: group.count }),
    formatTotal(group.duration),
  ]
    .filter((x) => x !== null && x !== undefined)
    .join(' · ')
  return (
    <View style={{ flex: 1 }}>
      <TrackList
        ids={ids}
        cols={COLUMNS_ALBUM}
        header={
          <Hero
            eyebrow={t('browse.albumEyebrow')}
            art={
              coversOn() ? (
                <CoverInitial
                  class="shadow-xl"
                  src={
                    group.cover !== null && group.cover !== undefined
                      ? coverForAlways(group.cover, 200)
                      : null
                  }
                  letter={Array.from(group.title)[0] ?? ''}
                  size={200}
                  radius={12}
                />
              ) : (
                <Cover class="shadow-xl" src={null} size={200} radius={12} />
              )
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
  )
}

// --- Tags -----------------------------------------------------------------------

/** Tags page: tracks for the selected tag (defaults to first), with pinned page and column headers. */
export function GenresPage() {
  const groups = groupsOf('genres')
  const current = computed(() => {
    const list = groups()
    if (list.length === 0) {
      return null
    }
    const sel = genreSel()
    return list.find((g) => g.key === sel) ?? null
  })
  // Select the first tag if none is selected or the selected tag no longer exists.
  effect(() => {
    const list = groups()
    if (list.length > 0 && (current() === null || current() === undefined)) {
      untracked(() => setGenreSel(list[0]!.key))
    }
  })
  return (
    <View style={{ flex: 1 }}>
      <If when={!libraryEmpty()} else={<NoLibrary />}>
        <If
          when={groups().length > 0}
          else={
            <EmptyState icon="tag" title={t('browse.noTagsTitle')} body={t('browse.noTagsBody')} />
          }
        >
          <Each of={current() !== null && current() !== undefined ? [current()!.key] : []}>
            {(key) => <GenreDetail groupKey={key()} group={() => current()} />}
          </Each>
        </If>
      </If>
    </View>
  )
}

function GenreDetail(props: { groupKey: string; group: () => GroupJs | null }) {
  const sort = signal<TrackSort | null>(null)
  const base = computed(() => {
    libraryVersion()
    return Browse.groupIds('genres', props.groupKey)
  })
  const g = () => props.group() ?? { title: props.groupKey, count: 0, duration: 0 }
  const ids = sortedIds(base, sort)
  return (
    <PinnedTrackList
      ids={ids}
      cols={COLUMNS_LIBRARY}
      header={
        <View>
          <PageHeader
            title={`# ${g().title}`}
            subtitle={t('browse.librarySubtitle', {
              count: g().count,
              duration: formatTotal(g().duration),
            })}
            actions={
              <PillButton
                glyph="play"
                label={t('common.play')}
                onPress={() => playList(untracked(ids), 0)}
              />
            }
          />
          <TrackColumns cols={COLUMNS_LIBRARY} sort={sort} />
        </View>
      }
    />
  )
}
