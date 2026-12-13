// Shared startup and utilities for UI tests.
//
// The library store, player, and database are process-level singletons, and
// engines across test files run in the same process:
// - Data dir: one per process (`{pid}`); `Boot.init` only honors the first call,
//   so test files call it directly first and the call in `src/App.tsx` becomes a no-op.
// - Playback-sensitive tests are serialized via `TestKit.lock()` (`withPlayLock`).
// - When the `.nsh/tmp/zeo-player-test-music` corpus (`scripts/make-test-music.mjs`)
//   exists, it is set as a root folder; otherwise only track-independent tests run (`hasCorpus()`).
import { open } from 'nsh/test'
import type { App } from 'nsh/test'
import { Boot, TestKit } from 'zeo-desktop'

/** Test corpus path (relative to repo root). */
export const CORPUS = '.nsh/tmp/zeo-player-test-music'

const PARAMS = {
  dataDir: '.nsh/test-data/ui-{pid}',
  fresh: true,
  headlessAudio: true,
  roots: [CORPUS],
  // Corpus tracks are only 1–3s and a few dozen KB: set filter thresholds to 0;
  // disable "remember window size and position" (parallel tests would overwrite/restore
  // each other's frames); skip the welcome guide (otherwise an empty library opens it
  // on first launch and covers UI elements other tests need to click).
  libraryJson: JSON.stringify({
    language: 'zh-cn',
    min_duration_secs: 0,
    min_size_kb: 0,
    remember_frame: false,
    welcome_done: true,
  }),
}

/** Process-level initialization (idempotent): isolated data dir and headless audio. */
export function isolate(): void {
  Boot.init(PARAMS)
}

// Isolate on import: any `TestKit` call in a test file touches the library store
// (process-level singleton, opened via `ZEO_PLAYER_DATA_DIR` on first access),
// so the data dir must be configured before touching the repo's `.nsh/dev-data`.
isolate()

/** Whether the test corpus is present. */
export function hasCorpus(): boolean {
  return Boot.dirExists(CORPUS)
}

/** Absolute path to the corpus root folder. */
export function corpusPath(): string {
  return Boot.absolutePath(CORPUS)
}

/** Display name of the corpus root folder on the Folders page. */
export function rootName(): string {
  const path = corpusPath()
  return path.split(/[\\/]/).findLast(Boolean) ?? path
}

export interface StartOptions {
  width?: number
  height?: number
  platform?: 'macos' | 'windows' | 'linux'
  /** Do not wait for the home page (e.g. when the welcome page covers it). */
  noWait?: boolean
}

/** Launch the app at desktop size (width x height, pt) and wait for the home page. */
export async function start(options: StartOptions = {}): Promise<App> {
  isolate()
  // Sidebar view is global persisted state: a previous test in the same process
  // may have left it on "Folders" or "Tags" — reset to playlists before each launch.
  TestKit.setSidebarSection('playlists')
  const app = await open('../index.tsx', {
    width: options.width ?? 1200,
    height: options.height ?? 800,
    platform: options.platform ?? 'macos',
    host: { params: PARAMS },
  })
  if (!options.noWait) {
    await app.waitFor('首页', { timeout: 15_000 })
  }
  return app
}

/** Run `body` while holding the playback lock (player is a process singleton); pauses and unlocks on exit. */
export async function withPlayLock<T>(body: () => Promise<T>): Promise<T> {
  isolate()
  await TestKit.lock()
  try {
    return await body()
  } finally {
    TestKit.pause()
    TestKit.unlock()
  }
}

/** Whether the view is selected (`selected` in the accessibility tree). */
export function selected(app: App, selector: string): boolean {
  return app.accessibility(selector)?.selected === true
}

/** Whether the exact text is present on screen. */
export function has(app: App, text: string): boolean {
  return app.texts().includes(text)
}

/** Screen text snapshot for failure messages. */
export function texts(app: App): string {
  return JSON.stringify(app.texts())
}

/** Switch the lower sidebar section to the "Folders" view. */
export async function gotoFolders(app: App): Promise<void> {
  await app.press('label:切换视图')
  await app.waitFor('role:option[文件夹]')
  await app.press('role:option[文件夹]')
}

/** Double-press to play `selector`: the row double-click window is 450ms, so
 * two `press` calls under load can degrade into two single clicks — keep pressing
 * until "selected and playing" (bounded). */
export async function doublePress(app: App, selector: string): Promise<void> {
  for (let i = 0; i < 12; i++) {
    if (selected(app, selector) && TestKit.isPlaying()) {
      return
    }
    await app.press(selector)
    await app.wait(40)
  }
  throw new Error(`Double-pressing ${selector} did not start playback: ${texts(app)}`)
}
