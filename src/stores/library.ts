// Library scan and version signals, plus native library commands.

import { computed } from 'nsh'
import { FileDialog } from 'nsh/desktop'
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
  let picked: Array<string>
  try {
    picked = await FileDialog.openFolders({ title: t('settings.library.pickTitle') })
  } catch {
    return t('settings.library.pickUnsupported')
  }
  if (picked.length === 0) {
    return null
  }
  const added: Array<string> = []
  const errors: Array<string> = []
  for (const path of picked) {
    try {
      // Each addition updates the same ordered root list before the scan.
      // oxlint-disable-next-line no-await-in-loop
      await Library.addRoot(path)
      added.push(path)
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error))
    }
  }
  if (added.length > 0) {
    Library.scan()
  }
  const lines = added.map((path) => t('settings.library.addedFolder', { path }))
  lines.push(...errors)
  return lines.join('\n')
}
