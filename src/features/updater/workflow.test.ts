import { expect, test } from 'nsh/test'
import type { AppUpdate, UpdateProgress } from 'nsh/updater'

import { createUpdateFlow } from './workflow'

const release: AppUpdate = {
  version: '1.2.3',
  notes: '### Features\n\n- Playback',
  url: 'https://example.org/download',
  canInstall: true,
  shell: false,
}

function setup() {
  const transfers: Array<{
    signal: AbortSignal
    progress: (value: UpdateProgress) => void
    finish: () => void
    fail: (error: Error) => void
  }> = []
  const calls = { checks: 0, schedules: 0, restarts: 0 }
  const prefs = {
    skipped: '',
    result: release as AppUpdate | null,
    offline: false,
    installError: false,
  }
  const flow = createUpdateFlow({
    check: () => {
      calls.checks++
      return prefs.offline ? Promise.reject(new Error('offline')) : Promise.resolve(prefs.result)
    },
    download: (progress, signal) =>
      new Promise<void>((finish, fail) => {
        transfers.push({ progress, signal, finish, fail })
      }),
    installOnQuit: () => {
      calls.schedules++
      return prefs.installError ? Promise.reject(new Error('stage')) : Promise.resolve()
    },
    installAndRestart: () => {
      calls.restarts++
      return Promise.reject(new Error('install'))
    },
    skippedVersion: () => prefs.skipped,
    skip: (version) => {
      prefs.skipped = version
    },
  })
  return { flow, transfers, calls, prefs }
}

test('automatic checks respect a skipped version; manual checks still show it', async () => {
  const { flow, prefs } = setup()
  flow.autoCheck()
  await Promise.resolve()
  expect(flow.dialogOpen()).toBe(true)
  flow.skip()
  expect(prefs.skipped).toBe(release.version)
  flow.autoCheck()
  await Promise.resolve()
  expect(flow.dialogOpen()).toBe(false)
  expect(flow.phase()).toBe('idle')
  flow.open()
  await Promise.resolve()
  expect(flow.phase()).toBe('available')
})

test('manual check joins startup, cancellation dismisses the result and automatic errors stay quiet', async () => {
  const { flow, calls, prefs } = setup()
  prefs.offline = true
  flow.autoCheck()
  await Promise.resolve()
  expect(flow.phase()).toBe('idle')
  flow.autoCheck()
  flow.open()
  await Promise.resolve()
  expect(calls.checks).toBe(2)
  expect(flow.error()?.operation).toBe('checking')
  prefs.offline = false
  flow.retry()
  flow.close()
  await Promise.resolve()
  expect(flow.dialogOpen()).toBe(false)
  expect(flow.phase()).toBe('idle')
  prefs.result = null
  flow.open()
  await Promise.resolve()
  expect(flow.phase()).toBe('current')
})

test('background download retains notes, reports completion and waits for explicit installation', async () => {
  const { flow, transfers, calls } = setup()
  flow.open()
  await Promise.resolve()
  flow.download()
  flow.close()
  transfers[0]!.progress({ received: 10 })
  flow.open()
  expect(flow.progress().received).toBe(10)
  expect(flow.info()?.notes).toBe(release.notes)
  flow.close()
  transfers[0]!.finish()
  await Promise.resolve()
  expect(flow.notice()).toBe(true)
  expect(flow.dialogOpen()).toBe(false)
  expect(flow.phase()).toBe('ready')
  expect(calls).toEqual({ checks: 1, schedules: 0, restarts: 0 })
  flow.open()
  expect(flow.notice()).toBe(false)
  flow.schedule()
  flow.schedule()
  await Promise.resolve()
  expect(flow.phase()).toBe('scheduled')
  expect(flow.info()?.notes).toBe(release.notes)
  expect(calls).toEqual({ checks: 1, schedules: 1, restarts: 0 })
})

test('cancel ignores stale events and failures retry only the failed operation', async () => {
  const { flow, transfers, calls, prefs } = setup()
  flow.open()
  await Promise.resolve()
  flow.download()
  flow.cancelDownload()
  expect(transfers[0]!.signal.aborted).toBe(true)
  flow.download()
  transfers[0]!.progress({ received: 99 })
  transfers[0]!.fail(new Error('aborted'))
  await Promise.resolve()
  expect(flow.phase()).toBe('downloading')
  expect(flow.progress().received).toBe(0)
  transfers[1]!.fail(new Error('offline'))
  await Promise.resolve()
  expect(flow.error()?.operation).toBe('downloading')
  flow.retry()
  transfers[2]!.finish()
  await Promise.resolve()
  prefs.installError = true
  flow.schedule()
  await Promise.resolve()
  expect(flow.error()?.operation).toBe('scheduling')
  prefs.installError = false
  flow.retry()
  await Promise.resolve()
  flow.restart()
  flow.restart()
  await Promise.resolve()
  expect(flow.error()?.operation).toBe('installing')
  expect(flow.scheduled()).toBe(true)
  flow.retry()
  await Promise.resolve()
  expect(calls).toEqual({ checks: 1, schedules: 2, restarts: 2 })
  expect(transfers.length).toBe(3)
})

test('manual-only updates cannot be downloaded or installed in the app', async () => {
  const { flow, prefs, transfers, calls } = setup()
  prefs.result = { ...release, canInstall: false }
  flow.open()
  await Promise.resolve()
  flow.download()
  flow.schedule()
  flow.restart()
  expect(flow.phase()).toBe('available')
  expect(transfers.length).toBe(0)
  expect(calls).toEqual({ checks: 1, schedules: 0, restarts: 0 })
})
