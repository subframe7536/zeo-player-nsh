// Library scan and version signals, plus native library commands.

import { computed } from 'nsh'
import { t } from 'nsh/i18n'
import { Library } from 'zeo-core'

import { nativeSignal } from '../hooks/native'

export function createLibraryStore() {
  /** Scan progress. */
  const progress = nativeSignal(Library.progressNow(), () => Library.progress())
  /** Folder watcher status. */
  const watcher = nativeSignal(Library.watcherNow(), () => Library.watcher())
  /** Library version: increments whenever tracks or directory snapshots change
   * (used only as a re-query trigger, so seeding with 0 just causes one extra refresh). */
  const libraryVersion = nativeSignal(0, () => Library.version())

  const libraryEmpty = computed(() => {
    libraryVersion()
    return Library.count() === 0
  })
  return { progress, watcher, libraryVersion, libraryEmpty }
}

export type LibraryStore = ReturnType<typeof createLibraryStore>

/** Scan all root folders (background). */
export function scan(): void {
  Library.scan()
}

/** Rebuild the library (background). */
export function rebuild(): void {
  Library.rebuild()
}

/** Open system folder picker and return a localized status summary (`null` if cancelled). */
export async function pickMusicFolders(): Promise<string | null> {
  const r = await Library.pickFolders(t('settings.library.pickTitle'))
  if (r === null || r === undefined) {
    return null
  }
  if (r.unsupported) {
    return t('settings.library.pickUnsupported')
  }
  const lines = r.added.map((path) => t('settings.library.addedFolder', { path }))
  lines.push(...r.errors)
  return lines.join('\n')
}
