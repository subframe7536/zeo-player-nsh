// Folders view UI state (formerly ui-view-folders state.rs / ops.rs): selected folder,
// expanded set, empty folders created this session, operation dialogs, status message,
// drop overlay, and column sort. Directory tree and file ops live in Rust (`Folders`).
// Shared by sidebar tree, folders page, drag overlay, and dialogs.

import { signal, computed, untracked, cleanup } from 'nsh'
import { t } from 'nsh/i18n'
import { Folders } from 'zeo-core'
import type { DropNote } from 'zeo-core'

import { useWindowContext } from '../../hooks/useWindowContext'
import type { WindowUi } from '../../hooks/useWindowUi'
import { lastSegment, parentPath } from '../../lib/paths'
import type { TrackSort } from '../../lib/trackSort'
import { scan, pickMusicFolders } from '../../stores/library'
import type { LibraryStore } from '../../stores/library'
import type { SettingsStore } from '../../stores/settings'

/** Folder create/rename/delete dialog state. */
export type FileOp =
  | { kind: 'newFolder'; parent: string }
  | { kind: 'rename'; path: string; dir: boolean }
  | { kind: 'deleteFolder'; path: string }

export function formatDropNote(n: DropNote): string {
  switch (n.kind) {
    case 'added':
      return t('folders.drop.added', { path: n.path })
    case 'already_in_library':
      return t('folders.drop.alreadyInLibrary', { path: n.path })
    case 'drive_root':
      return t('folders.drop.driveRoot', { path: n.path })
    case 'not_dir':
      return t('folders.drop.notDir', { path: n.path })
    case 'access_error':
      return t('folders.drop.accessError', { path: n.path, error: n.detail })
    default:
      return n.detail || n.path
  }
}

export function createFolderWorkspace(
  { libraryRoots }: Pick<SettingsStore, 'libraryRoots'>,
  { libraryVersion }: Pick<LibraryStore, 'libraryVersion'>,
  { navigate }: Pick<WindowUi, 'navigate'>,
) {
  /** Selected folder (`null` = first root). */
  const folderSel = signal<string | null>(null)
  /** Expanded folders. */
  const folderExpanded = signal<Array<string>>([])
  /** Empty folders created in this session (kept in the tree via this list). */
  const folderExtra = signal<Array<string>>([])
  /** Result message (briefly shown in the page header subtitle). */
  const folderMessage = signal('')
  /** Active folder operation dialog. */
  const folderOp = signal<FileOp | null>(null)
  /** System folder picker is open (debounces the "+" button). */
  const picking = signal(false)
  /** Track list column sort (preserved across folder switches). */
  const folderSort = signal<TrackSort | null>(null)

  /** Visible tree rows. */
  const treeRows = computed(() => {
    libraryVersion()
    libraryRoots()
    return Folders.rows(folderExpanded(), folderExtra())
  })

  /** Location shown on the right pane. */
  const here = computed(() => {
    libraryVersion()
    libraryRoots()
    return Folders.place(folderSel(), folderExtra())
  })

  /** Select and reveal a folder: expands it and ancestors, navigates to folders page. */
  function selectFolder(path: string): void {
    folderSel.set(path)
    folderExpanded.set(Folders.expandTo(untracked(folderExpanded), path))
    navigate('folders')
  }

  /** Select and expand only (reveals after an op without switching pages). */
  function focusFolder(path: string): void {
    folderSel.set(path)
    folderExpanded.set(Folders.expandTo(untracked(folderExpanded), path))
  }

  /** Expand / collapse a folder. */
  function toggleFolder(path: string, open: boolean): void {
    folderExpanded.update((e) => (open ? e.filter((p) => p !== path) : [...e, path]))
  }

  let messageTimer: ReturnType<typeof setTimeout> | undefined
  cleanup(() => clearTimeout(messageTimer))
  /** Show a result message in the subtitle for a few seconds (skipped if superseded). */
  function showMessage(text: string): void {
    folderMessage.set(text)
    if (messageTimer) {
      clearTimeout(messageTimer)
    }
    messageTimer = setTimeout(() => {
      if (untracked(folderMessage) === text) {
        folderMessage.set('')
      }
    }, 5000)
  }

  /** Update prefix of session empty-folder records after a move. */
  function moveExtra(src: string, dest: string): void {
    folderExtra.update((list) =>
      list.map((d) =>
        d === src || d.startsWith(src + sepOf(src)) ? dest + d.slice(src.length) : d,
      ),
    )
  }

  function sepOf(path: string): string {
    return path.includes('\\') && !path.includes('/') ? '\\' : '/'
  }

  /** Confirm "New Folder" / "Rename": validates name (returns error text to keep
   * dialog open if invalid/existing); closes dialog and executes if valid. */
  function submitName(name: string): string | null {
    const op = untracked(folderOp)
    if (!op) {
      return null
    }
    if (op.kind === 'newFolder') {
      try {
        const path = Folders.createDir(op.parent, name)
        folderExtra.update((e) => [...e, path])
        folderOp.set(null)
        focusFolder(path)
        showMessage(t('folders.createdFolder', { name: lastSegment(path) }))
        return null
      } catch (error) {
        return errorText(error)
      }
    }
    if (op.kind === 'rename') {
      let dest: string
      try {
        dest = Folders.renameTarget(op.path, op.dir, name)
      } catch (error) {
        return errorText(error)
      }
      folderOp.set(null)
      if (dest === op.path.replace(/[\\/]+$/, '')) {
        return null
      }
      void renamePath(op.path, dest, op.dir)
      return null
    }
    return null
  }

  function formatFolderError(raw: string): string {
    if (raw === 'empty') {
      return t('folders.err.empty')
    }
    if (raw === 'separator') {
      return t('folders.err.separator')
    }
    if (raw === 'drive_root') {
      return t('folders.err.driveRoot')
    }
    if (raw === 'exists') {
      return t('folders.err.exists')
    }
    if (raw.startsWith('create_failed:')) {
      return t('folders.err.createFailed', { error: raw.slice('create_failed:'.length) })
    }
    if (raw.startsWith('move_exists:')) {
      const [name, target] = raw.slice('move_exists:'.length).split('\t')
      return t('folders.err.moveExists', { name: name ?? '', target: target ?? '' })
    }
    if (raw.startsWith('move_failed:')) {
      const [name, error] = raw.slice('move_failed:'.length).split('\t')
      return t('folders.err.moveFailed', { name: name ?? '', error: error ?? '' })
    }
    return raw
  }

  function errorText(e: unknown): string {
    return formatFolderError(e instanceof Error ? e.message : String(e))
  }

  /** Rename in background; reveals target on success (the folder itself, or parent for files). */
  async function renamePath(src: string, dest: string, dir: boolean): Promise<void> {
    const name = lastSegment(dest)
    const ok = await Folders.rename(src, dest)
    if (ok) {
      moveExtra(src, dest)
      focusFolder(dir ? dest : (parentPath(dest) ?? dest))
      showMessage(t('folders.renamed', { name }))
    } else {
      showMessage(t('folders.renameFailed', { name }))
    }
  }

  /** Confirm "Delete Folder": deletes in background, reveals parent on success. */
  async function runDelete(path: string): Promise<void> {
    folderOp.set(null)
    const name = lastSegment(path)
    const ok = await Folders.deleteDir(path)
    if (ok) {
      folderExtra.update((e) => e.filter((d) => d !== path && !d.startsWith(path + sepOf(path))))
      focusFolder(parentPath(path) ?? path)
      showMessage(t('folders.deleted', { name }))
    } else {
      showMessage(t('folders.deleteFailed', { name }))
    }
  }

  /** Drop into folder: moves sources into `target` and reveals the new folder or target. */
  function moveInto(sources: Array<string>, dir: boolean, name: string, target: string): void {
    const r = Folders.moveInto(sources, target)
    if (r.moved > 0) {
      if (dir && r.lastDest) {
        moveExtra(sources[0]!, r.lastDest)
        selectFolder(r.lastDest)
      } else {
        selectFolder(target)
      }
      if (r.error) {
        showMessage(
          t('folders.movedPartial', { moved: r.moved, error: formatFolderError(r.error) }),
        )
      } else if (sources.length === 1) {
        showMessage(t('folders.movedOne', { name, target }))
      } else {
        showMessage(t('folders.movedMany', { moved: r.moved, target }))
      }
    } else if (r.error) {
      showMessage(formatFolderError(r.error))
    }
  }

  /** External files dropped: add to library and reveal. */
  function dropFiles(uris: Array<string>): void {
    const r = Folders.addDropped(uris)
    if (r.added) {
      scan()
    }
    if (r.dir) {
      selectFolder(r.dir)
    }
    showMessage(r.notes.map(formatDropNote).join(t('common.listSep')))
  }

  /** "+": open system folder picker to add to library; shows result in subtitle, one picker at a time. */
  function pickFolderIntoLibrary(): void {
    if (untracked(picking)) {
      return
    }
    picking.set(true)
    void pickMusicFolders().then((result) => {
      if (result !== null && result !== undefined) {
        showMessage(result)
      }
      picking.set(false)
    })
  }

  /** Remove a root folder from the library (config & index only, files untouched). */
  function removeRootFolder(path: string): void {
    // Wait for menu to close before removing: the row tears down with tree rebuild.
    setTimeout(() => {
      Folders.removeRoot(path)
      showMessage(t('folders.removedRoot', { name: lastSegment(path) }))
    }, 16)
  }

  return {
    folderSel,
    folderExpanded,
    folderExtra,
    folderMessage,
    folderOp,
    picking,
    folderSort,
    treeRows,
    here,
    selectFolder,
    toggleFolder,
    showMessage,
    submitName,
    runDelete,
    moveInto,
    dropFiles,
    pickFolderIntoLibrary,
    removeRootFolder,
  }
}

export type FolderWorkspace = ReturnType<typeof createFolderWorkspace>

export function useFolders(): FolderWorkspace {
  return useWindowContext().folders
}
