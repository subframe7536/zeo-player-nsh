import { computed, signal, untracked, View } from 'nsh'
import { t } from 'nsh/i18n'
import { Browse } from 'zeo-core'

import { EmptyState, PageHeader } from '../../components/layout/Page'
import { COLUMNS_LIBRARY } from '../../components/tracks/columns'
import { TrackColumns } from '../../components/tracks/TrackColumns'
import { PinnedTrackList } from '../../components/tracks/TrackList'
import { OutlineButton, PillButton, IconButton } from '../../components/ui/Button'
import { usePlaylistEditor } from '../../features/playlists/editorState'
import { useApp } from '../../hooks/useApp'
import { formatTotal } from '../../lib/format'
import { sortedIds } from '../../lib/trackSort'
import type { TrackSort } from '../../lib/trackSort'
import { mutedFg } from '../../styles/theme'

/** Playlist page: header (name, kind & track count, play / edit / delete) + track list. */
export function PlaylistPage(props: { id: number }) {
  const app = useApp()
  const { playlists, playlistTrackIds } = app.playlists
  const { editPlaylist, confirmDelete } = usePlaylistEditor()
  const { libraryVersion } = app.library
  const { playList } = app.player
  const id = props.id
  const list = computed(() => playlists().find((p) => p.id === id) ?? null)
  const base = computed(() => {
    libraryVersion()
    const playlist = list()
    return playlist ? playlistTrackIds(playlist) : []
  })
  // Column sort: changes display/playback order only, without mutating playlist order.
  const sort = signal<TrackSort | null>(null)
  const ids = sortedIds(base, sort)
  const smart = () => list()?.kind === 'smart'
  const favorite = () => list()?.favorite === true
  const totals = computed(() => Browse.totals(ids()))
  const subtitle = () => {
    const kind = smart() ? t('playlistsView.kindSmart') : t('playlistsView.kindManual')
    return totals().count === 0
      ? kind
      : t('playlistsView.subtitleWithStats', {
          kind,
          count: totals().count,
          duration: formatTotal(totals().duration),
        })
  }
  const from = untracked(() => (list() && !smart() ? id : null))
  return (
    <View style={{ flex: 1 }}>
      <PinnedTrackList
        ids={ids}
        cols={COLUMNS_LIBRARY}
        from={from}
        empty={
          smart() ? (
            <EmptyState
              icon="smart"
              title={t('playlistsView.emptySmartTitle')}
              body={t('playlistsView.emptySmartBody')}
            >
              <View style={{ marginTop: 12 }}>
                <OutlineButton
                  glyph="edit"
                  label={t('playlistsView.editRule')}
                  onPress={() => editPlaylist(id)}
                />
              </View>
            </EmptyState>
          ) : favorite() ? (
            <EmptyState
              icon="heart"
              title={t('playlistsView.emptyFavTitle')}
              body={t('playlistsView.emptyFavBody')}
            />
          ) : (
            <EmptyState
              icon="playlist"
              title={t('playlistsView.emptyManualTitle')}
              body={t('playlistsView.emptyManualBody')}
            />
          )
        }
        header={
          <View>
            <PageHeader
              title={favorite() ? t('playlists.favorites') : (list()?.name ?? '')}
              subtitle={subtitle()}
              actions={
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <If when={ids().length > 0}>
                    <PillButton
                      glyph="play"
                      label={t('common.play')}
                      onPress={() => playList(untracked(ids), 0)}
                    />
                  </If>
                  {/* "Favorites" only has "Play", cannot be renamed or deleted. */}
                  <If when={!favorite()}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <OutlineButton
                        glyph="edit"
                        label={smart() ? t('playlistsView.editRule') : t('common.rename')}
                        onPress={() => editPlaylist(id)}
                      />
                      <IconButton
                        name="trash"
                        size={16}
                        label={t('playlistsView.deletePlaylist')}
                        tint={mutedFg()}
                        onPress={() => confirmDelete(id)}
                      />
                    </View>
                  </If>
                </View>
              }
            />
            <TrackColumns cols={COLUMNS_LIBRARY} sort={sort} />
          </View>
        }
      />
    </View>
  )
}
