import { View, untracked, signal, computed, reduceMotion } from 'nsh'
import type { StyleProp, ViewStyle } from 'nsh'
import { t } from 'nsh/i18n'
import { Browse } from 'zeo-core'
import type { GroupJs } from 'zeo-core'

import { Hero } from '../../components/layout/Hero'
import {
  createDrillState,
  PageTransition,
  SHARED_IN,
  SHARED_OUT,
  sharedCoverKey,
} from '../../components/layout/PageTransition'
import { Avatar } from '../../components/media/Avatar'
import { Cover } from '../../components/media/Cover'
import { GroupGrid, GridCard, CardText } from '../../components/media/GroupGrid'
import { COLUMNS_LIBRARY } from '../../components/tracks/columns'
import { NoLibrary } from '../../components/tracks/NoLibrary'
import { TrackColumns } from '../../components/tracks/TrackColumns'
import { TrackList } from '../../components/tracks/TrackList'
import { TabList, TabTrigger } from '../../components/ui/Tabs'
import { useApp } from '../../hooks/useApp'
import { useGroups } from '../../hooks/useBrowseGroups'
import { useWindowUi } from '../../hooks/useWindowUi'
import { formatTotal } from '../../lib/format'
import { sortedIds } from '../../lib/trackSort'
import type { TrackSort } from '../../lib/trackSort'
import { alpha, primary } from '../../styles/theme'
import { AlbumBrowser } from '../albums/AlbumsPage'

// --- Artists --------------------------------------------------------------------
function albumsText(g: GroupJs): string {
  return t('browse.artistMeta', { count: g.count, albums: g.albumCount })
}

/** Artists grid; overlays artist detail when selected so shared covers animate both ways. */
export function ArtistsPage() {
  const { libraryEmpty } = useApp().library
  const app = useApp()
  const { artistSel, setArtistSel } = useWindowUi()
  const { coversOn } = app.settings
  const groups = useGroups('artists')
  const drill = createDrillState(artistSel)
  return (
    <View style={{ flex: 1 }}>
      <If when={!libraryEmpty()} else={<NoLibrary />}>
        <View style={{ flex: 1 }}>
          {/* Keep grid mounted as one single animated layer to preserve scroll position and avoid per-card layer churn. */}
          <View
            style={{
              flex: 1,
              visibility: drill.gridHidden() ? 'hidden' : 'visible',
              pointerEvents: (artistSel() ?? null) !== null ? 'none' : 'auto',
            }}
          >
            <GroupGrid
              testID="artist-grid"
              groups={groups}
              title={t('nav.artists')}
              subtitle={t('browse.artistsCount', { count: groups().length })}
              headerStyle={{ opacity: drill.gridOpacity }}
              card={(g) => (
                <GridCard label={g().title} onPress={() => setArtistSel(untracked(g).key)}>
                  <View
                    style={{
                      width: '100%',
                      aspectRatio: 1,
                      opacity: drill.activeKey() === g().key ? 1 : drill.gridOpacity,
                    }}
                  >
                    <If when={artistSel() !== g().key}>
                      <If
                        when={coversOn()}
                        else={
                          <Cover
                            src={null}
                            radius={9999}
                            sharedElement={sharedCoverKey(`artist-cover:${g().key}`)}
                            sharedTransition={SHARED_OUT}
                          />
                        }
                      >
                        <Avatar
                          cover={g().cover ?? null}
                          name={g().title}
                          sharedElement={sharedCoverKey(`artist-cover:${g().key}`)}
                          sharedTransition={SHARED_OUT}
                        />
                      </If>
                    </If>
                  </View>
                  <CardText
                    title={g().title}
                    subtitle={albumsText(g())}
                    style={{ opacity: drill.gridOpacity }}
                  />
                </GridCard>
              )}
            />
          </View>
          <Each of={drill.renderedKey() !== null ? [drill.renderedKey()!] : []}>
            {(key) => (
              <View
                style={{
                  position: 'absolute',
                  top: 0,
                  right: 0,
                  bottom: 0,
                  left: 0,
                  pointerEvents: (artistSel() ?? null) === null ? 'none' : 'auto',
                }}
              >
                <ArtistDetail
                  groupKey={key()}
                  contentStyle={{
                    opacity: drill.detailOpacity,
                    transform: [{ translateY: drill.detailShift }],
                  }}
                  rowStyle={{ opacity: drill.detailOpacity }}
                />
              </View>
            )}
          </Each>
        </View>
      </If>
    </View>
  )
}

function ArtistDetail(props: {
  groupKey: string
  contentStyle?: StyleProp<ViewStyle>
  rowStyle?: StyleProp<ViewStyle>
}) {
  const app = useApp()
  const { artistSel, setArtistSel } = useWindowUi()
  const { libraryVersion } = app.library
  const { coversOn } = app.settings
  const { playList, shuffleList } = app.player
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
  const albums = computed(() => {
    libraryVersion()
    return Browse.artistAlbums(group.key)
  })
  const showAlbums = signal(false)
  const album = signal<string | null>(null)
  const coverKey = sharedCoverKey(`artist-cover:${group.key}`)
  let mounted = false
  return (
    <View style={{ flex: 1 }}>
      <If when={!album()}>
        <Hero
          eyebrow={t('browse.artistEyebrow')}
          contentStyle={props.contentStyle}
          art={
            <View style={{ width: 200, height: 200 }}>
              <If when={artistSel() === group.key}>
                {coversOn() ? (
                  <Avatar
                    class="shadow-xl"
                    cover={group.cover ?? null}
                    name={group.title}
                    size={200}
                    sharedElement={coverKey}
                    sharedTransition={SHARED_IN}
                  />
                ) : (
                  <Cover
                    class="shadow-xl"
                    src={null}
                    size={200}
                    radius={9999}
                    sharedElement={coverKey}
                    sharedTransition={SHARED_IN}
                  />
                )}
              </If>
            </View>
          }
          title={group.title}
          subtitle={albumsText(group)}
          meta={formatTotal(group.duration)}
          onBack={() => setArtistSel(null)}
          onPlay={() => playList(untracked(ids), 0)}
          onShuffle={() => shuffleList(untracked(ids))}
        >
          <View desktop={{ windowDrag: false }} style={{ alignSelf: 'flex-start' }}>
            <TabList
              style={{ backgroundColor: alpha(primary(), 0.05) }}
              indicatorStyle={{
                borderColor: alpha(primary(), 0.24),
                backgroundColor: alpha(primary(), 0.12),
              }}
            >
              <TabTrigger
                label={t('browse.allTracks')}
                on={!showAlbums()}
                press={() => showAlbums.set(false)}
              />
              <TabTrigger
                label={t('nav.albums')}
                on={showAlbums()}
                press={() => showAlbums.set(true)}
              />
            </TabList>
          </View>
        </Hero>
      </If>
      <Each of={[showAlbums() ? 'albums' : 'tracks']}>
        {(tab) => {
          const animate = mounted && !untracked(reduceMotion)
          mounted = true
          return (
            <PageTransition animate={animate}>
              {tab() === 'tracks' ? (
                <TrackList
                  ids={ids}
                  cols={COLUMNS_LIBRARY}
                  rowStyle={props.rowStyle}
                  header={
                    <TrackColumns cols={COLUMNS_LIBRARY} sort={sort} style={props.rowStyle} />
                  }
                />
              ) : (
                <AlbumBrowser
                  groups={albums}
                  selected={album}
                  select={(key) => album.set(key)}
                  artist
                />
              )}
            </PageTransition>
          )
        }}
      </Each>
    </View>
  )
}
