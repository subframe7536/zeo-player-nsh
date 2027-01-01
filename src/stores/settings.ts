// Persisted configuration and its shared selectors. Writes apply side effects in Rust.

import { computed, signal, untracked } from 'nsh'
import { Library } from 'zeo-core'

import { nativeSignal } from '../hooks/native'

export type Appearance = 'system' | 'light' | 'dark'

export type Language = 'system' | 'en' | 'zh-cn'

export type CloseAction = 'ask' | 'tray' | 'quit'

export type LyricsAlign = 'left' | 'center' | 'right'

export type SidebarSection = 'playlists' | 'tags' | 'folders'

export type WindowBackdrop = 'none' | 'mica' | 'mica_alt' | 'acrylic'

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
  tray_double_click: boolean
  window_backdrop: WindowBackdrop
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
  shuffle_skip_penalty: boolean
  auto_check_updates: boolean
  skipped_update_version?: string | null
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

export interface MatchFields {
  title: boolean
  artist: boolean
  album: boolean
  album_artist: boolean
  year: boolean
  track: boolean
  disc: boolean
  cover: boolean
  lyrics: boolean
  cover_sidecar: boolean
  lyrics_sidecar: boolean
}

export interface MatchPrefs {
  single_source: string
  batch_smart: boolean
  batch_sources: Array<string>
  strictness: string
  write_policy: string
  fields: MatchFields
}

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

export function createSettingsStore() {
  const configJson = nativeSignal(Library.configNow(), () => Library.config())
  /** Library config (notifies only on change). */
  const config = computed<LibraryConfig>(() => JSON.parse(configJson()) as LibraryConfig)

  /** Visible columns in the Metadata table. */
  const metadataColumns = computed(() => config().metadata_columns ?? null, {
    equals: arraysEqual,
  })
  /** Artist separators (read wherever artist names are split). */
  const artistSeparators = computed(() => config().artist_separators, { equals: arraysEqual })
  /** Genre separators (read wherever genres are split). */
  const genreSeparators = computed(() => config().genre_separators, { equals: arraysEqual })
  /** Configured library root directories. */
  const libraryRoots = computed(() => config().roots, { equals: arraysEqual })
  /** Whether at least one library root directory is configured. */
  const hasRoots = computed(() => libraryRoots().length > 0)
  /** "Show covers in lists" toggle. */
  const coversOn = computed(() => config().show_covers)
  const coversEverOn = signal(untracked(coversOn))
  /** Theme color mode (`"neutral"` / `"cover"` / preset / `"#rrggbb"`). */
  const themeColor = computed(() => config().theme_color)
  /** Waveform progress toggle. */
  const waveformProgress = computed(() => config().waveform_progress)
  /** UI font (`"system-ui"` = system font). */
  const fontFamily = computed(() => config().font ?? 'system-ui')
  /** Configured window backdrop material. */
  const windowBackdrop = computed(() => config().window_backdrop ?? 'none')

  /** Currently persisted match preferences. */
  const matchPrefs = computed(() => config().match_prefs as unknown as MatchPrefs)

  /** Update preferences and persist to disk. */
  function updateMatchPrefs(f: (p: MatchPrefs) => MatchPrefs): void {
    setConfig('match_prefs', f(JSON.parse(JSON.stringify(untracked(matchPrefs))) as MatchPrefs))
  }

  return {
    config,
    metadataColumns,
    artistSeparators,
    genreSeparators,
    libraryRoots,
    hasRoots,
    coversOn,
    coversEverOn,
    themeColor,
    waveformProgress,
    fontFamily,
    windowBackdrop,
    matchPrefs,
    updateMatchPrefs,
  }
}

export type SettingsStore = ReturnType<typeof createSettingsStore>
