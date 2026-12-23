import { cleanup, View, untracked, signal, computed } from 'nsh'
import type { StyleProp, ViewStyle } from 'nsh'
import { t } from 'nsh/i18n'
import { Browse } from 'zeo-core'

import { Hero } from '../../components/layout/Hero'
import {
  createDrillState,
  SHARED_IN,
  SHARED_OUT,
  sharedCoverKey,
} from '../../components/layout/PageTransition'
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

/** Albums grid; overlays album detail when selected so shared covers animate both ways. */
export function AlbumsPage() {
  cleanup(() => setBenchGrid(null))
  const { libraryEmpty } = useApp().library
  const app = useApp()
  const { albumSel, setAlbumSel } = useWindowUi()
  const { coversOn } = app.settings
  const { coverForAlways } = app.covers
  const groups = useGroups('albums')
  const drill = createDrillState(albumSel)
  return (
    <View style={{ flex: 1 }}>
      <If when={!libraryEmpty()} else={<NoLibrary />}>
        <View style={{ flex: 1 }}>
          {/* Keep grid mounted as one single animated layer to preserve scroll position and avoid per-card layer churn. */}
          <View
            style={{
              flex: 1,
              visibility: drill.gridHidden() ? 'hidden' : 'visible',
              pointerEvents: (albumSel() ?? null) !== null ? 'none' : 'auto',
            }}
          >
            <GroupGrid
              gridRef={setBenchGrid}
              groups={groups}
              title={t('nav.albums')}
              subtitle={t('browse.albumsCount', { count: groups().length })}
              headerStyle={{ opacity: drill.gridOpacity }}
              card={(g) => (
                <GridCard label={g().title} onPress={() => setAlbumSel(untracked(g).key)}>
                  <View
                    style={{
                      width: '100%',
                      aspectRatio: 1,
                      opacity: drill.activeKey() === g().key ? 1 : drill.gridOpacity,
                    }}
                  >
                    <If when={albumSel() !== g().key}>
                      <If
                        when={coversOn()}
                        else={
                          <Cover
                            class="shadow-md"
                            src={null}
                            radius={CARD_ART_RADIUS}
                            sharedElement={sharedCoverKey(`album-cover:${g().key}`)}
                            sharedTransition={SHARED_OUT}
                          />
                        }
                      >
                        <CoverInitial
                          class="shadow-md"
                          src={
                            g().cover !== null && g().cover !== undefined
                              ? coverForAlways(g().cover!)
                              : null
                          }
                          letter={Array.from(g().title)[0] ?? ''}
                          radius={CARD_ART_RADIUS}
                          sharedElement={sharedCoverKey(`album-cover:${g().key}`)}
                          sharedTransition={SHARED_OUT}
                        />
                      </If>
                    </If>
                  </View>
                  <CardText
                    title={g().title}
                    subtitle={g().subtitle}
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
                  pointerEvents: (albumSel() ?? null) === null ? 'none' : 'auto',
                }}
              >
                <AlbumDetail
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

function AlbumDetail(props: {
  groupKey: string
  contentStyle?: StyleProp<ViewStyle>
  rowStyle?: StyleProp<ViewStyle>
}) {
  const app = useApp()
  const { albumSel, setAlbumSel } = useWindowUi()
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
  const coverKey = sharedCoverKey(`album-cover:${group.key}`)
  return (
    <View style={{ flex: 1 }}>
      <TrackList
        ids={ids}
        cols={COLUMNS_ALBUM}
        rowStyle={props.rowStyle}
        header={
          <Hero
            eyebrow={t('browse.albumEyebrow')}
            contentStyle={props.contentStyle}
            art={
              <View style={{ width: 200, height: 200 }}>
                <If when={albumSel() === group.key}>
                  {coversOn() ? (
                    <CoverInitial
                      class="shadow-xl"
                      src={
                        group.cover !== null && group.cover !== undefined
                          ? coverForAlways(group.cover)
                          : null
                      }
                      letter={Array.from(group.title)[0] ?? ''}
                      size={200}
                      radius={12}
                      sharedElement={coverKey}
                      sharedTransition={SHARED_IN}
                    />
                  ) : (
                    <Cover
                      class="shadow-xl"
                      src={null}
                      size={200}
                      radius={12}
                      sharedElement={coverKey}
                      sharedTransition={SHARED_IN}
                    />
                  )}
                </If>
              </View>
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
