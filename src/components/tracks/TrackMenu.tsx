import { View, Text, signal, untracked } from 'nsh'
import type { JSX } from 'nsh'
import { Submenu, ContextMenu } from 'nsh/base'
import { t } from 'nsh/i18n'
import { Library, Tags, Folders } from 'zeo-core'
import { Shell } from 'zeo-desktop'

import { revealLabel } from '../../features/appearance/locale'
import { useMetadataWorkspace } from '../../features/metadata/tableState'
import { usePlaylistEditor } from '../../features/playlists/editorState'
import { useApp } from '../../hooks/useApp'
import { useWindowUi } from '../../hooks/useWindowUi'
import { alpha, hover, mutedFg, fg, faint } from '../../styles/theme'
import { Icon } from '../icons/Icon'
import type { IconName } from '../icons/Icon'
import { Item, menuMotion, Separator, popupStyle } from '../menu/MenuParts'

function TrackSubmenu(props: { glyph: IconName; label: string; children: JSX.Element }) {
  const open = signal(false)
  return (
    <Submenu
      offset={-2}
      onOpenChange={(e) => open.set(e.open)}
      trigger={
        <View
          role="menuitem"
          accessibilityLabel={props.label}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            paddingHorizontal: 10,
            paddingVertical: 6,
            borderRadius: 6,
            backgroundColor: open() ? alpha(hover(), 0.7) : 'transparent',
          }}
          hoverStyle={{ backgroundColor: hover() }}
        >
          <Icon name={props.glyph} size={15} color={mutedFg()} />
          <Text style={{ flex: 1, fontSize: 13, lineHeight: 13, color: fg() }}>{props.label}</Text>
          <Icon name="chevronRight" size={12} color={faint()} />
        </View>
      }
    >
      {props.children}
    </Submenu>
  )
}

/** "Add to Playlist" submenu: "New Playlist..." followed by all manual playlists. `paths` is read on selection. */
export function AddToSubmenu(props: { paths: () => Array<string> }) {
  const { playlists, addToPlaylist } = useApp().playlists
  const { newPlaylist } = usePlaylistEditor()
  return (
    <TrackSubmenu glyph="plus" label={t('trackMenu.addToPlaylist')}>
      <Item
        label={t('trackMenu.newPlaylist')}
        glyph="plus"
        onSelect={() => newPlaylist(false, props.paths())}
      />
      {(() => {
        const manual = playlists().filter((p) => p.kind === 'manual')
        return (
          <>
            <If when={manual.length > 0}>
              <Separator />
            </If>
            <Each of={manual}>
              {(p) => (
                <Item
                  label={p().favorite ? t('playlists.favorites') : p().name}
                  glyph={p().favorite ? 'heart' : 'playlist'}
                  onSelect={() => addToPlaylist(p().id, props.paths())}
                />
              )}
            </Each>
          </>
        )
      })()}
    </TrackSubmenu>
  )
}

/** "Tags" submenu: "New Tag..." followed by all known library tags; checked if all selected tracks have the tag
 * (clicking removes it from them, otherwise adds it to those missing it, writing back to the genre field). */
export function TagSubmenu(props: { paths: () => Array<string> }) {
  const { newTagPaths } = useWindowUi()
  return (
    <TrackSubmenu glyph="tag" label={t('trackMenu.tags')}>
      <Item
        label={t('trackMenu.newTag')}
        glyph="plus"
        onSelect={() => newTagPaths.set(props.paths())}
      />
      {(() => {
        // Submenu mounts lazily on open, so scanning the library here doesn't impact initial render.
        const tags = Library.knownTags()
        const targets = untracked(props.paths)
        return (
          <>
            <If when={tags.length > 0}>
              <Separator />
            </If>
            <Each of={tags}>
              {(tag) => {
                const on = Library.allHaveTag(targets, tag())
                return (
                  <Item
                    label={tag()}
                    glyph={on ? 'check' : 'tag'}
                    checked={on}
                    onSelect={() => void Tags.setTag(props.paths(), tag(), !on)}
                  />
                )
              }}
            </Each>
          </>
        )
      })()}
    </TrackSubmenu>
  )
}

export interface TrackMenuProps {
  /** The right-clicked row. */
  children: JSX.Element
  /** Path of this row's track (`null` when row data isn't loaded yet). */
  path: () => string | null
  /** Current manual playlist ID (can remove from it). */
  from?: number | null
  play: () => void
  /** Rename file... (provided by Folders page). */
  rename?: ((path: string) => void) | null
  /** External multi-selection paths: if the right-clicked row is in it and >1 track is selected, actions apply to all. */
  selectedPaths?: () => Array<string>
}

/** Track context menu wrapping a row. */
export function TrackMenu(props: TrackMenuProps) {
  const app = useApp()
  const { removeFromPlaylist } = app.playlists
  const { openBatchMatch } = useMetadataWorkspace()
  const { openEditInfo, askDeleteFiles } = useWindowUi()
  const multi = (): Array<string> => {
    const single = untracked(props.path)
    if (props.selectedPaths) {
      const list = props.selectedPaths()
      if (single !== null && single !== undefined && list.includes(single) && list.length > 1) {
        return list
      }
    }
    return single !== null && single !== undefined ? [single] : []
  }
  const motion = menuMotion()
  return (
    <ContextMenu
      popupClass={motion.popupClass()}
      popupStartingClass={motion.popupStartingClass()}
      popupEndingClass={motion.popupEndingClass()}
      onPosition={motion.onPosition}
      popupStyle={popupStyle(220)}
      trigger={props.children}
    >
      <Item label={t('common.play')} glyph="play" onSelect={() => props.play()} />
      <Separator />
      <AddToSubmenu paths={multi} />
      <TagSubmenu paths={multi} />
      <If when={props.from !== null && props.from !== undefined}>
        <Item
          label={t('trackMenu.removeFromPlaylist')}
          glyph="close"
          onSelect={() => {
            const id = props.from!
            const paths = multi()
            // Defer to next tick: removing tears down the row hosting this menu.
            setTimeout(() => paths.forEach((p) => removeFromPlaylist(id, p)), 16)
          }}
        />
      </If>
      {(() => {
        const paths = multi()
        if (paths.length > 1) {
          return (
            <>
              <Separator />
              <Item
                label={t('trackMenu.autoMatch')}
                glyph="smart"
                onSelect={() => openBatchMatch(paths)}
              />
            </>
          )
        }
        return (
          <>
            <Separator />
            <Item
              label={t('trackMenu.editMeta')}
              glyph="edit"
              onSelect={() => {
                const p = untracked(props.path)
                if (p !== null && p !== undefined) {
                  openEditInfo(p)
                }
              }}
            />
            <Item
              label={revealLabel()}
              glyph="reveal"
              onSelect={() => {
                const p = untracked(props.path)
                if (p !== null && p !== undefined) {
                  void Shell.reveal(p)
                }
              }}
            />
            <If when={props.rename}>
              <Item
                label={t('trackMenu.renameFile')}
                glyph="edit"
                onSelect={() => {
                  const p = untracked(props.path)
                  if (p !== null && p !== undefined) {
                    props.rename!(p)
                  }
                }}
              />
            </If>
          </>
        )
      })()}
      <Separator />
      <Item
        label={t('trackMenu.removeFromLibrary')}
        glyph="close"
        onSelect={() => {
          const paths = multi()
          setTimeout(() => Folders.removeRecords(paths), 16)
        }}
      />
      <Item
        label={t('trackMenu.deleteFiles')}
        glyph="trash"
        onSelect={() => {
          const paths = multi()
          askDeleteFiles(paths)
        }}
      />
    </ContextMenu>
  )
}
