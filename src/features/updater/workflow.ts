import { signal, untracked } from 'nsh'
import type { AppUpdate, UpdateProgress } from 'nsh/updater'

type Operation = 'checking' | 'downloading' | 'scheduling' | 'installing'
export type UpdatePhase =
  | Operation
  | 'idle'
  | 'current'
  | 'available'
  | 'ready'
  | 'scheduled'
  | 'error'

interface UpdateApi {
  check: () => Promise<AppUpdate | null>
  download: (progress: (value: UpdateProgress) => void, signal: AbortSignal) => Promise<void>
  installOnQuit: () => Promise<void>
  installAndRestart: () => Promise<void>
  skippedVersion: () => string | null | undefined
  skip: (version: string) => void
}

/** One session for all entry points. NSH downloads and installs the result of
 * its last check, so reopening an existing task must never start a second check. */
export function createUpdateFlow(api: UpdateApi) {
  const phase = signal<UpdatePhase>('idle')
  const info = signal<AppUpdate | null>(null)
  const progress = signal<UpdateProgress>({ received: 0 })
  const failure = signal<{ operation: Operation; message: string } | null>(null)
  const dialogOpen = signal(false)
  const notice = signal(false)
  // NSH keeps a staged quit hook if an immediate replacement later fails.
  const scheduled = signal(false)
  let automatic = false
  let transfer: AbortController | undefined

  function fail(operation: Operation, cause: unknown) {
    failure.set({ operation, message: cause instanceof Error ? cause.message : String(cause) })
    phase.set('error')
    if (!untracked(dialogOpen) && operation !== 'checking') {
      notice.set(true)
    }
  }

  function check(quiet: boolean) {
    automatic = quiet
    failure.set(null)
    phase.set('checking')
    void api.check().then(
      (found) => {
        if (!automatic && !untracked(dialogOpen)) {
          phase.set('idle')
        } else if (!found) {
          phase.set('current')
        } else if (automatic && api.skippedVersion() === found.version) {
          phase.set('idle')
        } else {
          info.set(found)
          phase.set('available')
          if (automatic) {
            dialogOpen.set(true)
          }
        }
      },
      (error) => {
        if (automatic || !untracked(dialogOpen)) {
          phase.set('idle')
        } else {
          fail('checking', error)
        }
      },
    )
  }

  function autoCheck() {
    if (untracked(phase) === 'idle') {
      check(true)
    }
  }

  function open() {
    automatic = false
    notice.set(false)
    dialogOpen.set(true)
    const current = untracked(phase)
    if (current === 'idle' || current === 'current') {
      check(false)
    }
  }

  function close() {
    dialogOpen.set(false)
  }

  function skip() {
    const found = untracked(info)
    if (!found || untracked(phase) !== 'available') {
      return
    }
    api.skip(found.version)
    close()
    info.set(null)
    phase.set('idle')
  }

  function download() {
    if (untracked(phase) !== 'available' || !untracked(info)?.canInstall) {
      return
    }
    const controller = new AbortController()
    transfer = controller
    progress.set({ received: 0 })
    phase.set('downloading')
    void api
      .download((value) => {
        if (transfer === controller) {
          progress.set(value)
        }
      }, controller.signal)
      .then(
        () => {
          if (transfer !== controller) {
            return
          }
          transfer = undefined
          phase.set('ready')
          if (!untracked(dialogOpen)) {
            notice.set(true)
          }
        },
        (error) => {
          if (transfer !== controller) {
            return
          }
          transfer = undefined
          fail('downloading', error)
        },
      )
  }

  function cancelDownload() {
    if (!transfer) {
      return
    }
    const controller = transfer
    transfer = undefined
    controller.abort()
    phase.set('available')
  }

  function schedule() {
    if (untracked(phase) !== 'ready') {
      return
    }
    phase.set('scheduling')
    void api.installOnQuit().then(
      () => {
        scheduled.set(true)
        phase.set('scheduled')
      },
      (error) => fail('scheduling', error),
    )
  }

  function restart() {
    const current = untracked(phase)
    if (current !== 'ready' && current !== 'scheduled') {
      return
    }
    phase.set('installing')
    // On desktop the promise settles only on failure; NSH owns the restart.
    void api.installAndRestart().catch((error) => fail('installing', error))
  }

  function retry() {
    const failed = untracked(failure)
    if (!failed || untracked(phase) !== 'error') {
      return
    }
    failure.set(null)
    switch (failed.operation) {
      case 'checking':
        return check(false)
      case 'downloading':
        phase.set('available')
        return download()
      case 'scheduling':
        phase.set('ready')
        return schedule()
      case 'installing':
        phase.set('ready')
        return restart()
    }
  }

  return {
    phase,
    info,
    progress,
    error: failure,
    scheduled,
    dialogOpen,
    notice,
    autoCheck,
    open,
    close,
    skip,
    download,
    cancelDownload,
    schedule,
    restart,
    retry,
  }
}
