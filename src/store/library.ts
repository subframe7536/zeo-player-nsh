// Library: config (read / per-key write), scan progress, watcher, library version.
// Config writes go through Rust `Library.set`, which handles persistence and
// immediate side effects (player, window, rescan).
import { computed } from 'nsh'
import { t } from 'nsh/i18n'
import { Library } from 'zeo-native'

import { nativeSignal } from './native'

export type Appearance = 'system' | 'light' | 'dark'
export type Language = 'system' | 'en' | 'zh-cn'
export type CloseAction = 'ask' | 'tray' | 'quit'
export type LyricsAlign = 'left' | 'center' | 'right'
export type SidebarSection = 'playlists' | 'tags' | 'folders'
/** `"neutral"` / `"cover"` / preset name (`"red"`, ...) / `"#rrggbb"`. */
export type ThemeColorValue = string

export interface EqConfig {
  enabled: boolean
  preset: string
  preamp_db: number
  bands: Array<number>
  [key: string]: unknown
}

export interface ProxyConfig {
  mode: string
  url: string
  [key: string]: unknown
}

/** Shape of `library.json` (serde field names). */
export interface LibraryConfig {
  roots: Array<string>
  genre_separators: Array<string>
  artist_separators: Array<string>
  watch: boolean
  font: string | null
  close_action: CloseAction
  colored_tray_icon: boolean
  show_tray_title: boolean
  fade_ms: number
  loop_mode: 'list' | 'single' | 'random'
  lyrics_align: LyricsAlign
  appearance: Appearance
  language: Language
  theme_color: ThemeColorValue
  sidebar_section: SidebarSection
  min_duration_secs: number
  min_size_kb: number
  prefer_local_lyrics: boolean
  global_lyrics_offset_ms: number
  lyrics_timestamps: boolean
  lyrics_blur: boolean
  waveform_progress: boolean
  prefer_local_covers: boolean
  show_covers: boolean
  delete_permanently: boolean
  pause_on_device_change: boolean
  auto_check_updates: boolean
  update_mirror?: string | null
  proxy: ProxyConfig
  stats_min_percent: number
  stats_min_secs: number
  replaygain: Record<string, unknown>
  eq: EqConfig
  remember_frame: boolean
  window_placement?: unknown
  keybinds?: Record<string, string>
  global_keybinds?: Record<string, string>
  welcome_done: boolean
  metadata_columns?: Array<string> | null
  match_prefs: Record<string, unknown>
  ffmpeg_path?: string | null
}

const configJson = nativeSignal(Library.configNow(), () => Library.config())
/** Scan progress. */
export const progress = nativeSignal(Library.progressNow(), () => Library.progress())
/** Folder watcher status. */
export const watcher = nativeSignal(Library.watcherNow(), () => Library.watcher())
/** Library version: increments whenever tracks or directory snapshots change
 * (used only as a re-query trigger, so seeding with 0 just causes one extra refresh). */
export const libraryVersion = nativeSignal(0, () => Library.version())

/** Library config (notifies only on change). */
export const config = computed<LibraryConfig>(() => JSON.parse(configJson()) as LibraryConfig)

function arraysEqual(
  a: ReadonlyArray<string> | null | undefined,
  b: ReadonlyArray<string> | null | undefined,
): boolean {
  if (a === b) {
    return true
  }
  if (!a || !b || a.length !== b.length) {
    return false
  }
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) {
      return false
    }
  }
  return true
}

/** Update one config key and persist (key is the `library.json` field name; side effects run in Rust). */
export function setConfig(key: string, value: unknown): void {
  void Library.set(key, JSON.stringify(value === undefined ? null : value))
}

/** Visible columns in the Metadata table. */
export const metadataColumns = computed(() => config().metadata_columns ?? null, {
  equals: arraysEqual,
})
/** Artist separators (read wherever artist names are split). */
export const artistSeparators = computed(() => config().artist_separators, { equals: arraysEqual })
/** Genre separators (read wherever genres are split). */
export const genreSeparators = computed(() => config().genre_separators, { equals: arraysEqual })
/** Configured library root directories. */
export const libraryRoots = computed(() => config().roots, { equals: arraysEqual })
/** Whether at least one library root directory is configured. */
export const hasRoots = computed(() => libraryRoots().length > 0)
/** "Show covers in lists" toggle. */
export const coversOn = computed(() => config().show_covers)
/** Theme color mode (`"neutral"` / `"cover"` / preset / `"#rrggbb"`). */
export const themeColor = computed(() => config().theme_color)
/** Waveform progress toggle. */
export const waveformProgress = computed(() => config().waveform_progress)
/** UI font (`"system-ui"` = system font). */
export const fontFamily = computed(() => config().font ?? 'system-ui')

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
