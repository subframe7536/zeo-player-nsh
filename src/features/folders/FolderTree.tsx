import { cleanup, View, List, untracked, Text } from 'nsh'
import { ContextMenu } from 'nsh/base'
import { t } from 'nsh/i18n'
import type { TreeRowJs } from 'zeo-core'
import { Shell } from 'zeo-desktop'

import { Icon } from '../../components/icons/Icon'
import { EmptyState } from '../../components/layout/Page'
import { menuMotion, popupStyle, Item, Separator } from '../../components/menu/MenuParts'
import { useWindowUi } from '../../hooks/useWindowUi'
import { BAR_SPACE, primary, sidebarFg, alpha, hover, fg, mutedFg, faint } from '../../styles/theme'
import { revealLabel } from '../appearance/locale'

import { useFolderDrag, TREE_ROW, ROW_GAP, INDENT } from './drag'
import { useFolders } from './model'
import { useFileDropProps } from './useFileDrop'

export const MUTED_14 = { fontSize: 14, lineHeight: 14 } as const

// --- Sidebar Tree ---------------------------------------------------------------

/** Sidebar folder tree list. */
export function TreeSidebarList() {
  const fileDropProps = useFileDropProps()
  const { treeRows } = useFolders()
  const { setTreeList, treeScroll, cancelDrag } = useFolderDrag()
  cleanup(() => {
    cancelDrag()
    setTreeList(null)
    treeScroll.set(0)
  })
  return (
    <View style={{ flex: 1, minHeight: 0 }} {...fileDropProps}>
      <List
        each={treeRows()}
        keyExtractor={(r) => r.path}
        estimatedItemSize={TREE_ROW + ROW_GAP}
        // 10pt horizontal padding: row highlight pill aligns with NavRow and playlist rows.
        contentStyle={{ rowGap: ROW_GAP, paddingHorizontal: 10, paddingBottom: BAR_SPACE }}
        style={{ flex: 1 }}
        ref={(r) => setTreeList(r)}
        onScroll={(e) => treeScroll.set(e.offset.y)}
        empty={<EmptyState icon="folder" title={t('folders.emptyFolders')} body="" />}
      >
        {(row) => <TreeCell row={row} />}
      </List>
    </View>
  )
}

/** Tree row: indent + folder icon + name + track count. Icon doubles as collapse toggle when it has children;
 * row can be dragged or act as a drop target; right-click opens create/rename/delete menu. */
function TreeCell(props: { row: () => TreeRowJs }) {
  const { nav } = useWindowUi()
  const { here, selectFolder, toggleFolder, folderOp, removeRootFolder } = useFolders()
  const { dragOver, dragHandlers } = useFolderDrag()
  const r = props.row
  const selected = () => nav().page === 'folders' && here().path === r().path
  const dropTo = () => dragOver() === r().path
  const iconColor = () => (selected() ? primary() : sidebarFg())
  const cell = (
    <View
      role="link"
      accessibilityLabel={r().name}
      accessibilityState={{ selected: selected() }}
      onPress={() => selectFolder(untracked(r).path)}
      hoverStyle={{ backgroundColor: alpha(primary(), 0.08) }}
      {...dragHandlers(() => {
        const row = untracked(r)
        return { sources: [row.path], dir: true, name: row.name }
      })}
      style={{
        width: '100%',
        height: TREE_ROW,
        // Align with NavRow: icon cell centered at 30pt, adding indent per depth beyond 10pt.
        paddingLeft: 10 + r().depth * INDENT,
        paddingRight: 10,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        borderRadius: 8,
        overflow: 'hidden',
        cursor: 'pointer',
        backgroundColor: dropTo()
          ? alpha(primary(), 0.24)
          : selected()
            ? alpha(primary(), 0.12)
            : undefined,
      }}
    >
      <If
        when={r().hasChildren}
        else={
          <View
            style={{
              width: 20,
              height: 20,
              flexShrink: 0,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Icon name="folder" size={17} color={iconColor()} />
          </View>
        }
      >
        <View
          role="button"
          accessibilityLabel={t('folders.toggleBranch', {
            action: r().open ? t('folders.collapse') : t('folders.expand'),
            name: r().name,
          })}
          onPress={() => toggleFolder(untracked(r).path, untracked(r).open)}
          hoverStyle={{ backgroundColor: hover() }}
          style={{
            width: 20,
            height: 20,
            flexShrink: 0,
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: 4,
          }}
        >
          <Icon name={r().open ? 'folderOpen' : 'folder'} size={17} color={iconColor()} />
        </View>
      </If>
      <View
        style={{
          flex: 1,
          minWidth: 0,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <Text
          style={{
            numberOfLines: 1,
            fontSize: 13,
            lineHeight: 13,
            fontWeight: '500',
            color: selected() ? fg() : mutedFg(),
          }}
        >
          {r().name}
        </Text>
        <If when={r().count > 0}>
          <Text class="tabular-nums" style={{ fontSize: 11, lineHeight: 11, color: faint() }}>
            {String(r().count)}
          </Text>
        </If>
      </View>
    </View>
  )
  // Root rows are library roots (managed in Settings): disallow rename/delete, offer "Remove from library" instead.
  const isRoot = untracked(r).depth === 0
  const path = () => untracked(r).path
  const motion = menuMotion()
  return (
    <ContextMenu
      popupClass={motion.popupClass()}
      popupStartingClass={motion.popupStartingClass()}
      popupEndingClass={motion.popupEndingClass()}
      onPosition={motion.onPosition}
      popupStyle={popupStyle(200)}
      trigger={cell}
    >
      <Item
        label={t('folders.newSubfolder')}
        glyph="plus"
        onSelect={() => folderOp.set({ kind: 'newFolder', parent: path() })}
      />
      <If when={!isRoot}>
        <Item
          label={t('folders.rename')}
          glyph="edit"
          onSelect={() => folderOp.set({ kind: 'rename', path: path(), dir: true })}
        />
      </If>
      <Item label={revealLabel()} glyph="reveal" onSelect={() => Shell.reveal(path())} />
      <Separator />
      <If
        when={isRoot}
        else={
          <Item
            label={t('folders.deleteFolder')}
            glyph="trash"
            onSelect={() => folderOp.set({ kind: 'deleteFolder', path: path() })}
          />
        }
      >
        <Item
          label={t('folders.removeFromLibrary')}
          glyph="close"
          onSelect={() => removeRootFolder(path())}
        />
      </If>
    </ContextMenu>
  )
}

/** "+" button in the sidebar "Folders" subheader row. */
export function AddFolderButton() {
  const { pickFolderIntoLibrary, picking } = useFolders()
  return (
    <View
      role="button"
      accessibilityLabel={t('folders.addFolder')}
      desktop={{ windowDrag: false }}
      onPress={pickFolderIntoLibrary}
      hoverStyle={picking() ? undefined : { backgroundColor: alpha(primary(), 0.08) }}
      activeStyle={picking() ? undefined : { opacity: 0.6 }}
      style={{
        width: 22,
        height: 22,
        borderRadius: 6,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: picking() ? 0.4 : 1,
      }}
    >
      <Icon name="plus" size={14} color={faint()} />
    </View>
  )
}
