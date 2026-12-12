import { platform, untracked, appInfo } from 'nsh'
// oxlint-disable no-await-in-loop no-console
// Memory / frame-time benchmark script (runs on startup with `ZEO_PLAYER_BENCH=1 nsh run .`,
// otherwise a no-op; dev builds only): opens each view in turn, scrolls the album
// grid, plays and opens fullscreen, skips 20 tracks in a row, pausing between steps
// for measurements. Progress logs: `ZEO_PLAYER_BENCH step <name>`.
// Modes: `scroll` (browse + scroll grid only), `hidden` (hide to tray while playing,
// log memory every 30s), `lyrics` (continuous lyrics scroll), `close` (close -> prompt
// -> tray -> show -> quit).
import { Application } from 'nsh/desktop'
import { Library, Player, Meta } from 'zeo-core'
import { Shell, Boot } from 'zeo-desktop'

import type { AppStore } from '../hooks/useApp'
import type { WindowUi } from '../hooks/useWindowUi'
import { setConfig } from '../stores/settings'

import { benchGrid } from './albumGrid'

const wait = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms)
  })

const step = (name: string) => console.log(`ZEO_PLAYER_BENCH step ${name}`)

/** Process memory: (footprint, resident) on macOS, (private bytes, working set) on Windows. */
function mem(): string {
  const m = Shell.memoryUsage()
  const [a, b] = [m.footprint / 1_048_576, m.resident / 1_048_576]
  return platform.os === 'windows'
    ? `priv=${a.toFixed(1)}MB ws=${b.toFixed(1)}MB`
    : `footprint=${a.toFixed(1)}MB rss=${b.toFixed(1)}MB`
}

/** Startup work (restoring last track, etc.) finished: play commands sent earlier would be overwritten by the restored track. */

/** Wait until startup completes, scanning finishes, and the library has tracks. */
async function ready(
  started: Promise<unknown>,
  { progress }: AppStore['library'],
  ms = 1000,
): Promise<void> {
  await started
  while (untracked(progress).scanning || Library.count() === 0) {
    await wait(ms)
  }
}

/** Run the benchmark script for the `ZEO_PLAYER_BENCH` mode (`startup`: result of `Boot.startup()`). */
export function bench(app: AppStore, ui: WindowUi, startup: Promise<unknown>): void {
  if (!appInfo().development) {
    return
  }
  const mode = Boot.env('ZEO_PLAYER_BENCH')
  if (mode === null || mode === undefined) {
    return
  }
  if (mode === 'close') {
    void benchClose(app)
  } else if (mode === 'hidden') {
    void benchHidden(app, startup)
  } else if (mode === 'lyrics') {
    void benchLyrics(app, ui, startup)
  } else {
    void benchBrowse(app, ui, startup, mode === 'scroll')
  }
}

async function benchBrowse(
  app: AppStore,
  ui: WindowUi,
  startup: Promise<unknown>,
  scrollOnly: boolean,
): Promise<void> {
  const { navigate, setFullScreen } = ui
  await ready(startup, app.library)
  step('idle')
  await wait(6000)
  for (const [target, name] of [
    ['artists', 'artists'],
    ['genres', 'genres'],
    ['albums', 'albums'],
  ] as const) {
    navigate(target)
    step(name)
    await wait(6000)
  }
  // Scroll the album grid from top to bottom: decodes every cover (worst case).
  if (
    (Boot.env('ZEO_PLAYER_BENCH_NO_SCROLL') === null ||
      Boot.env('ZEO_PLAYER_BENCH_NO_SCROLL') === undefined) &&
    benchGrid !== null &&
    benchGrid !== undefined
  ) {
    for (let i = 0; i < 120; i++) {
      benchGrid?.scrollToOffset({ offset: i * 400, animated: false })
      await wait(150)
    }
    step('scrolled')
    await wait(6000)
    navigate('folders')
    step('left')
    await wait(10_000)
  }
  if (scrollOnly) {
    step('done')
    return
  }
  Player.play(Library.allIds(), 0)
  setFullScreen(true)
  step('full')
  await wait(8000)
  for (let i = 0; i < 20; i++) {
    Player.next()
    await wait(2000)
    if (i === 19) {
      step('skipped')
    }
  }
  await wait(6000)
  step('done')
}

async function benchHidden(app: AppStore, startup: Promise<unknown>): Promise<void> {
  const { playback, playbackTime } = app.player
  const { hideWindow } = app.window
  await ready(startup, app.library)
  Player.play(Library.allIds(), 0)
  await wait(2000)
  hideWindow()
  step('hidden')
  for (;;) {
    await wait(30_000)
    const p = untracked(playback)
    console.log(
      `ZEO_PLAYER_BENCH hidden playing=${p.playing} time=${untracked(playbackTime).toFixed(1)} ${mem()} track=${JSON.stringify(p.path)}`,
    )
  }
}

async function benchLyrics(app: AppStore, ui: WindowUi, startup: Promise<unknown>): Promise<void> {
  const { setVolumeLive } = app.player
  const { setFullScreen } = ui
  await ready(startup, app.library, 500)
  setVolumeLive(0)
  const ids = Library.allIds()
  let times: Array<number> = []
  for (let index = 0; index < Math.min(ids.length, 200); index++) {
    Player.play(ids, index)
    const path = Library.pathsOf([ids[index]!])[0]!
    const lyrics = await Meta.lyrics(path)
    if (lyrics.timed && lyrics.lines.length >= 24) {
      times = lyrics.lines.map((l) => l.time).filter((t) => t >= 0)
      if (times.length >= 24) {
        break
      }
    }
  }
  if (times.length === 0) {
    step('no-lyrics')
    return
  }
  setVolumeLive(0)
  setFullScreen(true)
  await wait(3000)
  step('idle')
  await wait(5000)
  step('scrolling')
  let line = 0
  for (let i = 0; i < 40; i++) {
    line = (line + 3) % (times.length - 4)
    Player.seek(times[line]! + 0.05)
    await wait(300)
  }
  step('done')
}

async function benchClose(app: AppStore): Promise<void> {
  const { playback, playbackTime } = app.player
  const { answerClose, closePrompt, hidden, requestClose, showWindow } = app.window
  const report = (name: string) =>
    console.log(`ZEO_PLAYER_BENCH step ${name} hidden=${hidden()} prompt=${untracked(closePrompt)}`)
  while (Library.count() === 0) {
    await wait(500)
  }
  setConfig('close_action', 'ask')
  await wait(3000)
  Player.play(Library.allIds(), 0)
  await wait(1500)
  requestClose()
  await wait(1000)
  report('asked')
  answerClose('tray')
  await wait(4000)
  report('tray')
  const status = () =>
    console.log(
      `ZEO_PLAYER_BENCH playing=${untracked(playback).playing} time=${untracked(playbackTime).toFixed(1)}`,
    )
  status()
  await wait(6000)
  status()
  requestClose()
  await wait(500)
  report('closed-again-while-hidden')
  showWindow()
  await wait(2000)
  report('shown')
  // Remembered "tray": closing again hides directly without prompting.
  requestClose()
  await wait(1500)
  report('remembered')
  setConfig('close_action', 'ask')
  await wait(500)
  console.log('ZEO_PLAYER_BENCH step quit')
  // Quit via tray/shell: only succeeds if the UI polling stays alive after re-showing.
  Application.quit()
}
