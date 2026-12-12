// Playlist page, sidebar playlists section, and "New Playlist" menu (formerly ui-view-playlists's page.rs / menus.rs).
import { computed, Scroll, signal, Text, untracked, View } from 'nsh'
import { ContextMenu, Menu } from 'nsh/base'
import { t } from 'nsh/i18n'
import { Browse } from 'zeo-core'

import {
  confirmDelete,
  editPlaylist,
  formatTotal,
  libraryVersion,
  nav,
  navigate,
  newPlaylist,
  playList,
  playlistTrackIds,
  playlists,
  setSearchOpen,
} from '../../store'
import { IconButton, OutlineButton, PillButton } from '../../ui/components/Button'
import { NavRow } from '../../ui/components/NavRow'
import { EmptyState, PageHeader } from '../../ui/components/Page'
import { COLUMNS_LIBRARY, sortedIds, TrackColumns } from '../../ui/components/Tracks'
import type { TrackSort } from '../../ui/components/Tracks'
import { Icon } from '../../ui/icons/Icon'
import { alpha, faint, mutedFg, primary } from '../../ui/theme'
import { PinnedTrackList } from '../base/TrackList'
import { Item, popupStyle, Separator } from '../base/TrackMenu'

/** "New Playlist" menu (popover for "+" in the sidebar playlists header). */
export function AddPlaylistButton() {
  return (
    <Menu
      offset={4}
      popupClass="shadow-lg"
      popupStyle={popupStyle(200)}
      trigger={
        <View
          role="button"
          accessibilityLabel={t('playlistsView.addPlaylist')}
          desktop={{ windowDrag: false }}
          hoverStyle={{ backgroundColor: alpha(primary(), 0.08) }}
          activeStyle={{ opacity: 0.6 }}
          style={{
            width: 22,
            height: 22,
            borderRadius: 6,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Icon name="plus" size={14} color={faint()} />
        </View>
      }
    >
      <Item
        label={t('playlistsView.newManual')}
        glyph="playlist"
        onSelect={() => newPlaylist(false)}
      />
      <Item label={t('playlistsView.newSmart')} glyph="smart" onSelect={() => newPlaylist(true)} />
    </Menu>
  )
}

/** Sidebar playlists list (scrollable). "Favorites" is pinned first; others follow creation order. */
export function PlaylistsSidebarList() {
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ paddingHorizontal: 10, paddingBottom: 8, gap: 2 }}>
        <Each of={playlists()} key={(p) => `${p.id}:${p.name}:${p.kind}:${p.favorite ? 1 : 0}`}>
          {(p) => {
            const { id, name, kind, favorite } = untracked(p)
            const glyph = favorite ? 'heart' : kind === 'smart' ? 'smart' : 'playlist'
            const row = (
              <View desktop={{ windowDrag: false }}>
                <NavRow
                  glyph={glyph}
                  label={favorite ? t('playlists.favorites') : name}
                  selected={nav().page === 'playlist' && nav().playlistId === id}
                  onPress={() => {
                    setSearchOpen(false)
                    navigate('playlist', id)
                  }}
                />
              </View>
            )
            // "Favorites" cannot be renamed or deleted: no context menu.
            if (favorite) {
              return row
            }
            return (
              <ContextMenu popupClass="shadow-lg" popupStyle={popupStyle(180)} trigger={row}>
                <Item
                  label={
                    kind === 'smart'
                      ? t('playlistsView.editRuleEllipsis')
                      : t('playlistsView.renameEllipsis')
                  }
                  glyph="edit"
                  onSelect={() => editPlaylist(id)}
                />
                <Separator />
                <Item
                  label={t('playlistsView.deletePlaylist')}
                  glyph="trash"
                  onSelect={() => confirmDelete(id)}
                />
              </ContextMenu>
            )
          }}
        </Each>
        <If when={playlists().every((p) => p.favorite)}>
          <Text
            style={{
              fontSize: 12,
              lineHeight: 18,
              color: faint(),
              paddingHorizontal: 10,
              paddingVertical: 4,
            }}
          >
            {t('playlistsView.sidebarHint')}
          </Text>
        </If>
      </View>
    </Scroll>
  )
}

/** Playlist page: header (name, kind & track count, play / edit / delete) + track list. */
export function PlaylistPage(props: { id: number }) {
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
