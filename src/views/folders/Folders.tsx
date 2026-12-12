// Folders page (formerly ui-view-folders): sidebar shows a collapsible directory tree of library roots
// (ancestors of selection stay expanded); right side shows all tracks under the selected folder (including subfolders).
// Supports dropping external folders/audio files to add to library, dragging rows onto tree rows to move, and tree context menus.
import { computed, effect, List, signal, Text, untracked, View } from 'nsh'
import { ContextMenu } from 'nsh/base'
import { t } from 'nsh/i18n'
import { Browse, Folders, Library } from 'zeo-core'
import { Shell } from 'zeo-desktop'
import type { TreeRowJs } from 'zeo-core'

import { defaultCondition, isComplete } from '../../playlists'
import type { Condition } from '../../playlists'
import {
  dropFiles,
  fileDragging,
  folderMessage,
  folderOp,
  folderSort,
  formatBytes,
  hasRoots,
  here,
  lastSegment,
  nav,
  pickFolderIntoLibrary,
  picking,
  playList,
  progress,
  removeRootFolder,
  renameDefault,
  runDelete,
  scan,
  selectFolder,
  submitName,
  toggleFolder,
  treeRows,
} from '../../store'
import { revealLabel } from '../../store/i18n'
import { IconButton, OutlineButton, PillButton, TextButton } from '../../ui/components/Button'
import {
  DialogContent,
  DialogFooter,
  DialogHeader,
  Modal,
  TabList,
  TabTrigger,
} from '../../ui/components/Form'
import { EmptyState, PageHeader } from '../../ui/components/Page'
import { TextInput } from '../../ui/components/TextInput'
import { ROW, TrackColumns, trackRow, TrackRowView } from '../../ui/components/Tracks'
import type { Columns } from '../../ui/components/Tracks'
import { Icon } from '../../ui/icons/Icon'
import {
  alpha,
  bar,
  BAR_SPACE,
  bg,
  border,
  destructive,
  faint,
  fg,
  hover,
  mutedFg,
  PAGE_X,
  primary,
  sidebarFg,
} from '../../ui/theme'
import { NoLibrary } from '../base/TrackList'
import { Item, popupStyle, Separator, TrackMenu } from '../base/TrackMenu'
import { ConditionEditor } from '../playlists/Editor'

import {
  dragActive,
  dragHandlers,
  dragOver,
  dragPointer,
  INDENT,
  ROW_GAP,
  setTreeList,
  TREE_ROW,
  treeScroll,
} from './drag'

/** Folders view: file-oriented, includes format and size columns. */
const FOLDER_COLS: Columns = {
  number: false,
  index: false,
  cover: true,
  album: true,
  size: true,
  format: true,
}

const MUTED_14 = { fontSize: 14, lineHeight: 14 } as const

/** External file drop target props (shared by this page and sidebar tree). */
const fileDropProps = {
  onFileDragEnter: () => fileDragging.set(true),
  onFileDragLeave: () => fileDragging.set(false),
  onFileDrop: (e: { uris: Array<string> }) => {
    fileDragging.set(false)
    dropFiles(e.uris)
  },
}

// --- Sidebar Tree ---------------------------------------------------------------

/** Sidebar folder tree list. */
export function TreeSidebarList() {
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
  return (
    <ContextMenu popupClass="shadow-lg" popupStyle={popupStyle(200)} trigger={cell}>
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

// --- Folders Page ---------------------------------------------------------------

export function FoldersPage() {
  const filterConditions = signal<Array<Condition>>([defaultCondition()])
  const matchAll = signal(true)
  const filterOpen = signal(false)
  const selectedPaths = signal<Set<string>>(new Set())
  const anchorPath = signal<string | null>(null)

  // Reset filter conditions, collapse filter panel, and clear selection when switching to a different folder.
  const herePath = computed(() => here().path)
  effect(() => {
    herePath()
    untracked(() => {
      filterConditions.set([defaultCondition()])
      matchAll.set(true)
      filterOpen.set(false)
      selectedPaths.set(new Set())
      anchorPath.set(null)
    })
  })

  const files = computed(() => here().ids)
  const hasActive = () => filterOpen() && filterConditions().some(isComplete)
  const filtered = computed(() =>
    filterOpen()
      ? Folders.filter(files(), JSON.stringify(filterConditions()), matchAll())
      : files(),
  )
  // Column sort: follows display order (selection range and playback use display order).
  const shown = computed(() => {
    const s = folderSort()
    return s ? Browse.sortIds(filtered(), s.key, s.desc) : filtered()
  })
  const shownPaths = computed(() => Library.pathsOf(shown()))

  // Prune hidden tracks from selection and anchor when filter changes.
  effect(() => {
    const visible = new Set(shownPaths())
    untracked(() => {
      const sel = selectedPaths()
      if (sel.size > 0 && [...sel].some((p) => !visible.has(p))) {
        selectedPaths.set(new Set([...sel].filter((p) => visible.has(p))))
      }
      const a = anchorPath()
      if (a !== null && a !== undefined && !visible.has(a)) {
        anchorPath.set(null)
      }
    })
  })

  const subtitle = () => {
    const note = folderMessage()
    if (note !== '') {
      return note
    }
    const sel = selectedPaths().size
    const total = files().length
    const count = shown().length
    if (sel > 0) {
      return hasActive()
        ? t('folders.selFiltered', { sel, count, total })
        : t('folders.selTotal', { sel, total })
    }
    if (hasActive()) {
      return t('folders.filteredTotal', { count, total })
    }
    const p = here()
    const parts: Array<string> = []
    const title = p.path === null || p.path === undefined ? t('folders.rootTitle') : p.title
    if (p.trail !== '' && p.trail !== title) {
      parts.push(p.trail)
    }
    if (p.folders > 0) {
      parts.push(t('folders.foldersCount', { count: p.folders }))
    }
    parts.push(t('folders.tracksCount', { count: p.tracks }), formatBytes(p.bytes))
    return parts.join(' · ')
  }

  const onRowPress = (path: string, m: { control: boolean; platform: boolean; shift: boolean }) => {
    // Support both Cmd on macOS and Ctrl on other platforms.
    const toggle = m.platform || m.control
    if (m.shift) {
      const list = untracked(shownPaths)
      const cur = list.indexOf(path)
      const a = untracked(anchorPath)
      const ai = a !== null && a !== undefined ? list.indexOf(a) : -1
      if (cur >= 0 && ai >= 0) {
        const range = list.slice(Math.min(cur, ai), Math.max(cur, ai) + 1)
        selectedPaths.update((set) => (toggle ? new Set([...set, ...range]) : new Set(range)))
      } else {
        selectedPaths.set(new Set([path]))
        anchorPath.set(path)
      }
    } else if (toggle) {
      selectedPaths.update((set) => {
        const next = new Set(set)
        if (!next.delete(path)) {
          next.add(path)
        }
        return next
      })
      anchorPath.set(path)
    } else {
      selectedPaths.set(new Set([path]))
      anchorPath.set(path)
    }
  }

  /** Selected paths in display order. */
  const selectedInOrder = () => {
    const set = selectedPaths()
    return untracked(shownPaths).filter((p) => set.has(p))
  }

  return (
    <View style={{ flex: 1 }} {...fileDropProps}>
      <If when={hasRoots()} else={<NoLibrary />}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <PageHeader
            title={here().title}
            subtitle={subtitle()}
            actions={
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <IconButton
                  name="refresh"
                  size={16}
                  label={t('nav.rescan')}
                  tint={mutedFg()}
                  disabled={progress().scanning}
                  onPress={scan}
                />
                <IconButton
                  name="plus"
                  size={16}
                  label={t('folders.addFolder')}
                  tint={mutedFg()}
                  disabled={picking()}
                  onPress={pickFolderIntoLibrary}
                />
                <If when={here().ids.length > 0}>
                  <PillButton
                    glyph="play"
                    label={t('common.playAll')}
                    onPress={() => {
                      const cur = untracked(shown)
                      playList(cur.length > 0 ? cur : untracked(here).ids, 0)
                    }}
                  />
                </If>
                <If when={here().ids.length > 0}>
                  <If
                    when={filterOpen()}
                    else={
                      <OutlineButton
                        glyph="search"
                        label={t('folders.filter')}
                        onPress={() => filterOpen.set(true)}
                      />
                    }
                  >
                    <OutlineButton
                      glyph="close"
                      label={t('folders.clearFilter')}
                      onPress={() => {
                        filterConditions.set([defaultCondition()])
                        matchAll.set(true)
                        filterOpen.set(false)
                      }}
                    />
                  </If>
                </If>
              </View>
            }
          />
          <If when={filterOpen()}>
            <View
              style={{
                paddingHorizontal: PAGE_X,
                paddingVertical: 12,
                gap: 12,
                borderBottomWidth: 1,
                borderBottomColor: border(),
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text style={{ ...MUTED_14, color: mutedFg() }}>{t('folders.matchPrefix')}</Text>
                <TabList>
                  <TabTrigger
                    on={matchAll()}
                    label={t('folders.matchAll')}
                    press={() => matchAll.set(true)}
                  />
                  <TabTrigger
                    on={!matchAll()}
                    label={t('folders.matchAny')}
                    press={() => matchAll.set(false)}
                  />
                </TabList>
                <Text style={{ ...MUTED_14, color: mutedFg() }}>{t('folders.matchSuffix')}</Text>
                <TextButton
                  variant="ghost"
                  size="sm"
                  glyph="plus"
                  label={t('folders.addCondition')}
                  onPress={() => filterConditions.update((cs) => [...cs, defaultCondition()])}
                />
                <View style={{ flex: 1 }} />
                <Text
                  class="tabular-nums transition-colors duration-300"
                  style={{ ...MUTED_14, fontWeight: '500', color: primary() }}
                >
                  {t('folders.matchedCount', { count: shown().length })}
                </Text>
              </View>
              <View style={{ gap: 8 }}>
                <Each of={Array.from({ length: filterConditions().length }, (_, i) => i)}>
                  {(i) => (
                    <ConditionEditor
                      get={() => filterConditions()[i()] ?? defaultCondition()}
                      change={(f) =>
                        filterConditions.update((cs) =>
                          cs.map((c, j) => (j === untracked(i) ? f(c) : c)),
                        )
                      }
                      remove={() =>
                        filterConditions.update((cs) =>
                          cs.length > 1
                            ? cs.filter((_, j) => j !== untracked(i))
                            : [defaultCondition()],
                        )
                      }
                    />
                  )}
                </Each>
              </View>
            </View>
          </If>
          <TrackColumns cols={FOLDER_COLS} sort={folderSort} />
          <List
            each={shown()}
            keyExtractor={String}
            estimatedItemSize={ROW}
            contentStyle={{ paddingBottom: BAR_SPACE, paddingHorizontal: 20 }}
            style={{ flex: 1 }}
            empty={
              hasActive() ? (
                <EmptyState
                  icon="search"
                  title={t('folders.noMatchTitle')}
                  body={t('folders.noMatchBody')}
                />
              ) : (
                <EmptyState
                  icon="folder"
                  title={t('folders.emptyFolderTitle')}
                  body={t('folders.emptyFolderBody')}
                />
              )
            }
          >
            {(id, index) => {
              const track = trackRow(id)
              const path = () => track()?.path ?? null
              const isSelected = () => {
                const p = path()
                return p !== null && p !== undefined && selectedPaths().has(p)
              }
              const play = () => playList(untracked(shown), untracked(index))
              const playAction = () => {
                // Context menu "Play": if multiple tracks are selected including this row, play the selection as the queue.
                const p = untracked(path)
                const sel = selectedInOrder()
                if (p !== null && p !== undefined && sel.includes(p) && sel.length > 1) {
                  playList(Library.idsOf(sel), Math.max(0, sel.indexOf(p)))
                } else {
                  play()
                }
              }
              return (
                <TrackMenu
                  path={path}
                  play={playAction}
                  rename={(p) => folderOp.set({ kind: 'rename', path: p, dir: false })}
                  selectedPaths={selectedInOrder}
                >
                  <TrackRowView
                    track={track}
                    number={() => String(index() + 1)}
                    cols={FOLDER_COLS}
                    selected={isSelected}
                    onRowPress={(e) => {
                      const p = untracked(path)
                      if (p !== null && p !== undefined) {
                        onRowPress(p, e.modifiers)
                      }
                    }}
                    onPlay={play}
                    extra={{
                      ...dragHandlers(() => {
                        const row = untracked(track)
                        if (!row) {
                          return null
                        }
                        const sel = selectedInOrder()
                        if (!sel.includes(row.path) || !(sel.length > 1)) {
                          selectedPaths.set(new Set([row.path]))
                          anchorPath.set(row.path)
                          return { sources: [row.path], dir: false, name: row.title }
                        }
                        return {
                          sources: sel,
                          dir: false,
                          name: t('folders.dragMany', { title: row.title, count: sel.length }),
                        }
                      }),
                      onContextMenu: () => {
                        const p = untracked(path)
                        if (p !== null && p !== undefined && !untracked(selectedPaths).has(p)) {
                          selectedPaths.set(new Set([p]))
                          anchorPath.set(p)
                        }
                      },
                    }}
                  />
                </TrackMenu>
              )
            }}
          </List>
        </View>
      </If>
    </View>
  )
}

// --- Dialogs & Overlays ---------------------------------------------------------

/** Folder create/rename/delete dialog (name input for create/rename, confirmation for delete). */
export function FolderOpDialog() {
  return (
    <If when={folderOp()}>
      {(op) => {
        const o = untracked(op)
        return o.kind === 'deleteFolder' ? <DeleteFolderDialog path={o.path} /> : <NameDialog />
      }}
    </If>
  )
}

/** Create / rename dialog: single input + Cancel / Confirm; Enter submits, invalid/duplicate errors stay in dialog. */
function NameDialog() {
  const op = untracked(folderOp)!
  const heading =
    op.kind === 'newFolder'
      ? t('folders.newFolderTitle')
      : op.kind === 'rename' && op.dir
        ? t('folders.renameFolderTitle')
        : t('folders.renameFileTitle')
  const initial = op.kind === 'rename' ? renameDefault(op.path, op.dir) : ''
  const confirm = op.kind === 'newFolder' ? t('common.create') : t('common.rename')
  const draft = signal(initial)
  const err = signal('')
  const close = () => folderOp.set(null)
  const submit = () => {
    if (untracked(folderOp) === null || untracked(folderOp) === undefined) {
      return
    }
    const e = submitName(untracked(draft))
    if (e !== null && e !== undefined) {
      err.set(e)
    }
  }
  return (
    <Modal onClose={close}>
      <DialogContent width={425}>
        <DialogHeader title={heading} />
        <TextInput
          accessibilityLabel={t('folders.namePlaceholder')}
          autoFocus
          defaultValue={initial}
          placeholder={t('folders.namePlaceholder')}
          style={{ width: '100%' }}
          onChange={(e) => {
            draft.set(e.value)
            err.set('')
          }}
          onSubmit={submit}
          onBlur={submit}
        />
        <Text style={{ numberOfLines: 1, fontSize: 12, lineHeight: 12, color: destructive() }}>
          {err()}
        </Text>
        <DialogFooter>
          <TextButton variant="outline" size="default" label={t('common.cancel')} onPress={close} />
          <TextButton variant="default" size="default" label={confirm} onPress={submit} />
        </DialogFooter>
      </DialogContent>
    </Modal>
  )
}

/** "Delete Folder" confirmation (trash vs. permanent follows "Delete files" setting). */
function DeleteFolderDialog(props: { path: string }) {
  const permanent = Folders.deletePermanently()
  const close = () => folderOp.set(null)
  return (
    <Modal onClose={close}>
      <DialogContent width={440}>
        <DialogHeader
          title={t('folders.deleteFolderTitle')}
          description={
            permanent ? t('folders.deleteFolderPermanent') : t('folders.deleteFolderTrash')
          }
        />
        <Text style={{ numberOfLines: 1, fontSize: 13, lineHeight: 13, color: mutedFg() }}>
          {lastSegment(props.path)}
        </Text>
        <DialogFooter>
          <TextButton variant="outline" size="default" label={t('common.cancel')} onPress={close} />
          <TextButton
            variant="destructive"
            size="default"
            label={
              permanent
                ? t('dialogs.deleteFiles.confirmPermanent')
                : t('dialogs.deleteFiles.confirmTrash')
            }
            onPress={() => void runDelete(props.path)}
          />
        </DialogFooter>
      </DialogContent>
    </Modal>
  )
}

/** Global drag ghost: small pill following the pointer. */
export function DragGhost() {
  return (
    <If
      when={
        dragActive() !== null &&
        dragActive() !== undefined &&
        dragPointer() !== null &&
        dragPointer() !== undefined
      }
    >
      <View
        class="shadow-lg backdrop-blur-[24px]"
        style={{
          position: 'absolute',
          left: (dragPointer()?.x ?? 0) + 10,
          top: (dragPointer()?.y ?? 0) + 12,
          pointerEvents: 'none',
          height: 28,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          paddingLeft: 8,
          paddingRight: 12,
          borderRadius: 8,
          backgroundColor: bar(),
        }}
      >
        <Icon name={dragActive()?.dir ? 'folder' : 'note'} size={13} color={primary()} />
        <Text style={{ numberOfLines: 1, fontSize: 13, lineHeight: 13, color: fg() }}>
          {dragActive()?.name ?? ''}
        </Text>
      </View>
    </If>
  )
}

/** Drop overlay: dashed border covering the window while dragging external files over a drop target (pointer-events none). */
export function DropOverlay() {
  return (
    <If when={fileDragging()}>
      <View
        style={{
          position: 'absolute',
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
          pointerEvents: 'none',
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: alpha(bg(), 0.72),
        }}
      >
        <View
          style={{
            position: 'absolute',
            top: 12,
            right: 12,
            bottom: 12,
            left: 12,
            borderRadius: 16,
            borderWidth: 2,
            borderStyle: 'dashed',
            borderColor: primary(),
          }}
        />
        <View style={{ alignItems: 'center', gap: 10 }}>
          <Icon name="folderOpen" size={40} color={primary()} />
          <Text style={{ fontSize: 17, lineHeight: 17, fontWeight: '600', color: fg() }}>
            {t('folders.dropTitle')}
          </Text>
          <Text style={{ fontSize: 13, lineHeight: 13, color: mutedFg() }}>
            {t('folders.dropHint')}
          </Text>
        </View>
      </View>
    </If>
  )
}
