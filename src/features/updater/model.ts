// App updates (formerly ui-store update.rs): check / download / install via NSH
// `nsh/updater`; requests go through Rust `set_updater_transport` using the
// configured update mirror and proxy. Update channel is only active in packaged
// builds (`shellInfo().version` is null in dev). NSH tries a matching delta patch before falling
// back to the full archive; either route replaces the installed app on restart.

import { signal, untracked } from 'nsh'
import { shellInfo, checkForUpdate, downloadUpdate, installAndRestart } from 'nsh/updater'

import type { SettingsStore } from '../../stores/settings'

export type UpdateState =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'current' }
  | {
      kind: 'available'
      version: string
      notes: string | null
      url: string
      canInstall: boolean
    }
  | { kind: 'downloading'; received: number; total: number | null }
  | { kind: 'ready'; version: string }
  | { kind: 'error'; message: string }

/** Whether updates are supported (packaged builds only). */
export function updatesSupported(): boolean {
  return shellInfo().version !== null && shellInfo().version !== undefined
}

export function createUpdateStore({ config }: Pick<SettingsStore, 'config'>) {
  /** Update status. */
  const update = signal<UpdateState>({ kind: 'idle' })
  /** "New version available" prompt dialog is open (only triggered by startup auto-check). */
  const updatePrompt = signal(false)

  const errText = (e: unknown) => String(e instanceof Error ? e.message : e)

  /** Check for updates; `prompt`: show the update dialog if available. No-op while checking, downloading, or ready. */
  function checkUpdate(prompt = false): void {
    const st = untracked(update).kind
    if (!updatesSupported() || st === 'checking' || st === 'downloading' || st === 'ready') {
      return
    }
    update.set({ kind: 'checking' })
    const found = (next: UpdateState) => {
      update.set(next)
      if (prompt && next.kind === 'available') {
        updatePrompt.set(true)
      }
    }
    checkForUpdate()
      .then((u) =>
        u === null || u === undefined
          ? update.set({ kind: 'current' })
          : found({
              kind: 'available',
              version: u.version,
              notes: u.notes ?? null,
              url: u.url,
              canInstall: u.canInstall,
            }),
      )
      .catch((error) => update.set({ kind: 'error', message: errText(error) }))
  }

  /** Download the available update, transitioning to `ready`. */
  function downloadAndInstall(): void {
    const st = untracked(update)
    if (st.kind !== 'available') {
      return
    }
    const { version } = st
    update.set({ kind: 'downloading', received: 0, total: null })
    const progress = (p: { received: number; total?: number | null }) =>
      update.set({ kind: 'downloading', received: p.received, total: p.total ?? null })
    downloadUpdate(progress).then(
      () => update.set({ kind: 'ready', version }),
      (error) => update.set({ kind: 'error', message: errText(error) }),
    )
  }

  /** Install the downloaded update and restart into it. */
  function restartToUpdate(): void {
    // Ends with NSH's `Application.restart`, so the runner owns the lifecycle: the window
    // closes, the app quits, and the new version starts once this process has exited.
    installAndRestart().catch((error) => update.set({ kind: 'error', message: errText(error) }))
  }

  /** Auto-check on startup (runs only if `auto_check_updates` is enabled; prompts if available). */
  function autoCheckUpdates(): void {
    if (untracked(config).auto_check_updates) {
      checkUpdate(true)
    }
  }

  return {
    update,
    updatePrompt,
    checkUpdate,
    downloadAndInstall,
    restartToUpdate,
    autoCheckUpdates,
  }
}

export type UpdateStore = ReturnType<typeof createUpdateStore>
