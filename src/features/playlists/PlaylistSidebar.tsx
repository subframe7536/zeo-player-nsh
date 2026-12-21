import { View, Scroll, untracked, Text, signal, keymap, inputModality } from 'nsh'
import type { ViewRef } from 'nsh'
import { Popover, ContextMenu, MenuItem } from 'nsh/base'
import { t } from 'nsh/i18n'

import { Icon } from '../../components/icons/Icon'
import { NavRow } from '../../components/layout/NavRow'
import {
  menuMotion,
  popupStyle,
  Item,
  RowContent,
  Separator,
} from '../../components/menu/MenuParts'
import { useApp } from '../../hooks/useApp'
import { useWindowUi } from '../../hooks/useWindowUi'
import { alpha, primary, faint } from '../../styles/theme'

import { usePlaylistEditor } from './editorState'

/** Use a popover to avoid Menu's close-time signal write (see upstream.md). */
export function AddPlaylistButton() {
  const { newPlaylist } = usePlaylistEditor()
  const open = signal(false)
  let first: ViewRef | undefined
  const choose = (smart: boolean) => {
    open.set(false)
    newPlaylist(smart)
  }
  return (
    <Popover
      open={open()}
      onOpenChange={(e) => open.set(e.open)}
      onOpen={() => {
        if (inputModality() === 'keyboard') {
          first?.focus()
        }
      }}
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
      <PlaylistChoices choose={choose} first={(ref) => (first = ref)} />
    </Popover>
  )
}

/** Arrow bindings live only as long as the popup. */
function PlaylistChoices(props: {
  choose: (smart: boolean) => void
  first: (ref: ViewRef) => void
}) {
  const refs: Array<ViewRef> = []
  let focused = -1
  const move = (step: number) => refs[focused < 0 ? (step > 0 ? 0 : 1) : 1 - focused]?.focus()
  keymap.bind(
    {
      up: () => move(-1),
      down: () => move(1),
      home: () => refs[0]?.focus(),
      end: () => refs[1]?.focus(),
    },
    { forFocus: true, repeat: true },
  )
  const choice = (index: number, label: string) => (
    <MenuItem
      ref={(ref) => {
        refs[index] = ref
        if (index === 0) {
          props.first(ref)
        }
      }}
      accessibilityLabel={label}
      class="focus-visible:bg-hover rounded-md"
      onFocusIn={() => (focused = index)}
      onSelect={() => props.choose(index === 1)}
    >
      <RowContent glyph={index === 1 ? 'smart' : 'playlist'} label={label} />
    </MenuItem>
  )
  return (
    <View role="menu">
      {choice(0, t('playlistsView.newManual'))}
      {choice(1, t('playlistsView.newSmart'))}
    </View>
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
