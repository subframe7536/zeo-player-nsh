import { cleanup, View, untracked, signal, computed, linkedSignal } from 'nsh'
import type { StyleProp, ViewStyle } from 'nsh'
import { t } from 'nsh/i18n'
import { Browse } from 'zeo-core'
import type { AlbumVersionJs, GroupJs } from 'zeo-core'

import { Select } from '../../components/forms/Select'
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
  const { albumSel, setAlbumSel, albumSource } = useWindowUi()
  const groups = useGroups('albums')
  return (
    <AlbumBrowser groups={groups} selected={albumSel} select={setAlbumSel} source={albumSource} />
  )
}

/** Artist albums use a local drill so Back preserves the artist and grid scroll. */
export function AlbumBrowser(props: {
  groups: () => Array<GroupJs>
  selected: () => string | null
  select: (key: string | null) => void
  source?: () => { id: number } | null
  artist?: boolean
}) {
  const app = useApp()
  const { libraryEmpty } = app.library
  const { selected: albumSel, select: setAlbumSel, groups, artist } = props
  const { coversOn } = app.settings
  const { coverForAlways } = app.covers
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
              gridRef={artist ? undefined : setBenchGrid}
              testID={artist ? 'artist-albums' : 'album-grid'}
              hideHeader={artist}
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
                    subtitle={
                      artist
                        ? [
                            g().year,
                            t('browse.albumMetaTracks', { count: g().count }),
                            g().subtitle,
                          ]
                            .filter(Boolean)
                            .join(' · ')
                        : g().subtitle
                    }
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
                  selected={albumSel}
                  source={props.source}
                  back={() => setAlbumSel(null)}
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

function versionLabel(version: AlbumVersionJs): string {
  if (!version.channels) {
    return t('browse.allVersions')
  }
  const channels =
    version.channels === 1
      ? t('browse.mono')
      : version.channels === 2
        ? t('browse.stereo')
        : t('browse.channels', { count: version.channels })
  return version.codec ? `${channels} · ${version.codec}` : channels
}

function AlbumDetail(props: {
  groupKey: string
  selected: () => string | null
  source?: () => { id: number } | null
  back: () => void
  contentStyle?: StyleProp<ViewStyle>
  rowStyle?: StyleProp<ViewStyle>
}) {
  const app = useApp()
  const { libraryVersion } = app.library
  const { coversOn } = app.settings
  const { coverForAlways } = app.covers
  const { playList, shuffleList } = app.player
  const group = untracked(() => Browse.group('albums', props.groupKey))
  if (!group) {
    props.back()
    return <View />
  }
  const sort = signal<TrackSort | null>(null)
  const versions = computed(() => {
    libraryVersion()
    return Browse.albumVersions(props.groupKey, props.source?.()?.id ?? null)
  })
  // Keep manual selection across index refreshes, but not across explicit deep links.
  const manual = linkedSignal<string | null>(() => {
    props.source?.()
    return null
  })
  const selected = computed(
    () => versions().find((v) => v.key === manual()) ?? versions().find((v) => v.preferred),
  )
  const options = computed(() =>
    versions().map((v) => ({ label: versionLabel(v), pick: () => manual.set(v.key) })),
  )
  const ids = sortedIds(() => selected()?.ids ?? [], sort)
  const meta = () =>
    [
      group.year !== null && group.year !== undefined ? String(group.year) : null,
      t('browse.albumMetaTracks', { count: selected()?.ids.length ?? 0 }),
      formatTotal(selected()?.duration ?? 0),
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
                <If when={props.selected() === group.key}>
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
            meta={meta()}
            onBack={props.back}
            onPlay={() => playList(untracked(ids), 0)}
            onShuffle={() => shuffleList(untracked(ids))}
            actions={
              <If when={versions().length > 1}>
                <Select
                  label={t('browse.version')}
                  width={174}
                  options={options()}
                  current={selected() ? versionLabel(selected()!) : ''}
                />
              </If>
            }
          >
            <TrackColumns cols={COLUMNS_ALBUM} sort={sort} style={{ marginHorizontal: -12 }} />
          </Hero>
        }
      />
    </View>
  )
}
