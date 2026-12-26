import { untracked } from 'nsh'
import {
  shellInfo,
  checkForUpdate,
  downloadUpdate,
  installAndRestart,
  installOnQuit,
} from 'nsh/updater'

import { setConfig } from '../../stores/settings'
import type { SettingsStore } from '../../stores/settings'

import { createUpdateFlow } from './workflow'

export function updatesSupported(): boolean {
  return Boolean(shellInfo().version)
}

export function createUpdateStore({ config }: Pick<SettingsStore, 'config'>) {
  const flow = createUpdateFlow({
    check: () => checkForUpdate(),
    download: (onProgress, signal) => downloadUpdate(onProgress, { signal }),
    installAndRestart,
    installOnQuit,
    skippedVersion: () => untracked(config).skipped_update_version,
    skip: (version) => setConfig('skipped_update_version', version),
  })
  function autoCheckUpdates() {
    if (updatesSupported() && untracked(config).auto_check_updates) {
      flow.autoCheck()
    }
  }
  return { ...flow, autoCheckUpdates }
}

export type UpdateStore = ReturnType<typeof createUpdateStore>
