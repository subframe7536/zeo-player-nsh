import { View, untracked, signal, computed } from 'nsh'
import { t } from 'nsh/i18n'
import { Browse } from 'zeo-core'
import type { GroupJs } from 'zeo-core'

import { Hero } from '../../components/layout/Hero'
import { Avatar } from '../../components/media/Avatar'
import { Cover } from '../../components/media/Cover'
import { GroupGrid, GridCard, CardText } from '../../components/media/GroupGrid'
import { COLUMNS_LIBRARY } from '../../components/tracks/columns'
import { NoLibrary } from '../../components/tracks/NoLibrary'
import { TrackColumns } from '../../components/tracks/TrackColumns'
import { TrackList } from '../../components/tracks/TrackList'
import { useApp } from '../../hooks/useApp'
import { useGroups } from '../../hooks/useBrowseGroups'
import { useWindowUi } from '../../hooks/useWindowUi'
import { formatTotal } from '../../lib/format'
import { sortedIds } from '../../lib/trackSort'
import type { TrackSort } from '../../lib/trackSort'

// --- Artists --------------------------------------------------------------------
function albumsText(g: GroupJs): string {
  return t('browse.artistMeta', { count: g.count, albums: g.albumCount })
}

/** Artists grid; shows artist detail when selected (deep-linked from Home hot artists and artist links). */
export function ArtistsPage() {
  const { libraryEmpty } = useApp().library
  const app = useApp()
  const { artistSel, setArtistSel } = useWindowUi()
  const { coversOn } = app.settings
  const groups = useGroups('artists')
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
  const app = useApp()
  const { setArtistSel } = useWindowUi()
  const { libraryVersion } = app.library
  const { coversOn } = app.settings
  const { playList } = app.player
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
