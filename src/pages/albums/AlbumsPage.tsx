import { cleanup, View, untracked, signal, computed } from 'nsh'
import { t } from 'nsh/i18n'
import { Browse } from 'zeo-core'

import { Hero } from '../../components/layout/Hero'
import { Cover, CoverInitial } from '../../components/media/Cover'
import { GroupGrid, GridCard, CardText } from '../../components/media/GroupGrid'
import { COLUMNS_ALBUM } from '../../components/tracks/columns'
import { NoLibrary } from '../../components/tracks/NoLibrary'
import { TrackColumns } from '../../components/tracks/TrackColumns'
import { TrackList } from '../../components/tracks/TrackList'
import { setBenchGrid } from '../../dev/albumGrid'
import { useApp } from '../../hooks/useApp'
import { useGroups } from '../../hooks/useBrowseGroups'
import { useWindowUi } from '../../hooks/useWindowUi'
import { formatTotal } from '../../lib/format'
import { sortedIds } from '../../lib/trackSort'
import type { TrackSort } from '../../lib/trackSort'
import { CARD_ART_RADIUS } from '../../styles/theme'

// --- Albums ---------------------------------------------------------------------

/** Albums grid; shows album detail when selected. */
export function AlbumsPage() {
  cleanup(() => setBenchGrid(null))
  const { libraryEmpty } = useApp().library
  const app = useApp()
  const { albumSel, setAlbumSel } = useWindowUi()
  const { coversOn } = app.settings
  const { coverForAlways } = app.covers
  const groups = useGroups('albums')
  return (
    <View style={{ flex: 1 }}>
      <If when={!libraryEmpty()} else={<NoLibrary />}>
        <If
          when={albumSel() !== null && albumSel() !== undefined}
          else={
            <GroupGrid
              gridRef={setBenchGrid}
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
  const app = useApp()
  const { setAlbumSel } = useWindowUi()
  const { libraryVersion } = app.library
  const { coversOn } = app.settings
  const { coverForAlways } = app.covers
  const { playList } = app.player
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
