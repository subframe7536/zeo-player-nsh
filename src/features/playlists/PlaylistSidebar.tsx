import { View, Scroll, untracked, Text } from 'nsh'
import { Menu, ContextMenu } from 'nsh/base'
import { t } from 'nsh/i18n'

import { Icon } from '../../components/icons/Icon'
import { NavRow } from '../../components/layout/NavRow'
import { menuMotion, popupStyle, Item, Separator } from '../../components/menu/MenuParts'
import { useApp } from '../../hooks/useApp'
import { useWindowUi } from '../../hooks/useWindowUi'
import { alpha, primary, faint } from '../../styles/theme'

import { usePlaylistEditor } from './editorState'

export function AddPlaylistButton() {
  const { newPlaylist } = usePlaylistEditor()
  return (
    <Menu
      placement="bottom"
      align="start"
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
      <Item
        label={t('playlistsView.newSmart')}
        glyph="smart"
        onSelect={() => newPlaylist(true)}
      />
    </Menu>
  )
}

/** Sidebar playlists list (scrollable). "Favorites" is pinned first; others follow creation order. */
export function PlaylistsSidebarList() {
  const app = useApp()
  const { playlists } = app.playlists
  const { editPlaylist, confirmDelete } = usePlaylistEditor()
  const { nav, setSearchOpen, navigate } = useWindowUi()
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
            const motion = menuMotion()
            return (
              <ContextMenu
                popupClass={motion.popupClass()}
                popupStartingClass={motion.popupStartingClass()}
                popupEndingClass={motion.popupEndingClass()}
                onPosition={motion.onPosition}
                popupStyle={popupStyle(180)}
                trigger={row}
              >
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
