// State shared by the main window and its keyboard commands.

import { signal, untracked, computed } from 'nsh'
import { Folders } from 'zeo-core'

import type { BindScope, KeyAction } from '../lib/keybinds'
import { setConfig } from '../stores/settings'
import type { SettingsStore, SidebarSection } from '../stores/settings'

import { useWindowContext } from './useWindowContext'

/** Settings dialog panes. */
export type Pane =
  | 'appearance'
  | 'library'
  | 'playback'
  | 'shortcuts'
  | 'window'
  | 'lyrics'
  | 'covers'
  | 'other'
  | 'about'

export function createWindowUi({ config }: Pick<SettingsStore, 'config'>) {
  /** Settings dialog is open. */
  const settingsOpen = signal(false)
  function setSettingsOpen(open: boolean): void {
    settingsOpen.set(open)
  }

  /** Command palette is open. */
  const searchOpen = signal(false)
  function setSearchOpen(open: boolean): void {
    searchOpen.set(open)
  }

  /** Desired full-screen player state. */
  const fullScreen = signal(false)
  function setFullScreen(on: boolean): void {
    fullScreen.set(on)
  }

  /** Welcome screen is open (covers the whole window; in-window keybinds suspended).
   * Shown on first launch (not yet completed and no library folders configured). */
  const welcome = signal(
    (() => {
      const c = untracked(config)
      return !c.welcome_done && c.roots.length === 0
    })(),
  )

  /** Currently selected settings pane (preserved across close/reopen). */
  const settingsPane = signal<Pane>('appearance')

  /** Keybind capture in progress: `[scope, action]`. */
  const keyCapture = signal<[BindScope, KeyAction] | null>(null)
  /** "Search by key" recording in progress. */
  const keyRecording = signal(false)

  /** Keybinds are suspended while capturing a new binding or recording a search key. */
  const keysSuspended = computed(
    () => (keyCapture() !== null && keyCapture() !== undefined) || keyRecording(),
  )

  /** Open settings dialog on a specific pane. */
  function openSettings(pane: string): void {
    settingsPane.set(pane as Pane)
    settingsOpen.set(true)
  }

  /** Finish the welcome screen (completed, skipped, or Esc): closes and marks done. */
  function finishWelcome(): void {
    welcome.set(false)
    setConfig('welcome_done', true)
  }

  /** Open the welcome guide. */
  function openWelcome(): void {
    welcome.set(true)
  }

  return {
    ...createNavigation({ config }, () => setFullScreen(false)),
    ...createFileDialogs(),
    settingsOpen,
    setSettingsOpen,
    searchOpen,
    setSearchOpen,
    fullScreen,
    setFullScreen,
    welcome,
    settingsPane,
    keyCapture,
    keyRecording,
    keysSuspended,
    openSettings,
    finishWelcome,
    openWelcome,
  }
}

export type WindowUi = ReturnType<typeof createWindowUi>

export function useWindowUi(): WindowUi {
  return useWindowContext().ui
}

/** Sidebar destinations. */
export type Page =
  | 'home'
  | 'library'
  | 'metadata'
  | 'folders'
  | 'artists'
  | 'albums'
  | 'genres'
  | 'playlist'

interface Nav {
  page: Page
  /** Playlist ID when `page` is `"playlist"`. */
  playlistId: number | null
}

function createNavigation({ config }: Pick<SettingsStore, 'config'>, leaveFullScreen: () => void) {
  /** Current navigation state. */
  const nav = signal<Nav>(
    { page: 'home', playlistId: null },
    { equals: (a, b) => a.page === b.page && a.playlistId === b.playlistId },
  )

  /** Lower sidebar section currently shown (persisted in config). */
  const sidebarSection = computed(() => config().sidebar_section)
  /** Switch the lower sidebar section (persists). */
  function setSidebarSection(section: SidebarSection): void {
    if (untracked(sidebarSection) !== section) {
      setConfig('sidebar_section', section)
    }
  }

  /** Navigate to `page` (no-op if already there so repeat clicks don't rebuild the page). */
  function navigate(page: Page, playlistId: number | null = null): void {
    nav.set({ page, playlistId })
    if (page === 'folders') {
      setSidebarSection('folders')
    } else if (page === 'genres') {
      setSidebarSection('tags')
    } else if (page === 'playlist') {
      setSidebarSection('playlists')
    }
  }

  /** Selected artist on the Artists page (`null` = grid). */
  const artistSel = signal<string | null>(null)
  function setArtistSel(key: string | null): void {
    artistSel.set(key)
  }

  /** Selected album key on the Albums page (`null` = grid). */
  const albumSel = signal<string | null>(null)
  // A new link to the same album must also reset a manually selected audio version.
  const albumSource = signal<{ id: number } | null>(null)
  function setAlbumSel(key: string | null): void {
    albumSource.set(null)
    albumSel.set(key)
  }

  /** Selected tag on the Genres/Tags page. */
  const genreSel = signal<string | null>(null)
  function setGenreSel(key: string | null): void {
    genreSel.set(key)
  }

  /** Open the Albums page and select the album (used by track album links); exits full-screen first. */
  function openAlbum(key: string, id: number): void {
    albumSource.set({ id })
    albumSel.set(key)
    leaveFullScreen()
    navigate('albums')
  }

  /** Open the Artists page and select `name`; exits full-screen first. */
  function openArtist(name: string): void {
    artistSel.set(name)
    leaveFullScreen()
    navigate('artists')
  }

  return {
    nav,
    navigate,
    sidebarSection,
    setSidebarSection,
    artistSel,
    setArtistSel,
    albumSel,
    albumSource,
    setAlbumSel,
    genreSel,
    setGenreSel,
    openAlbum,
    openArtist,
  }
}

function createFileDialogs() {
  /** Track path for the Edit Metadata dialog. */
  const editInfoPath = signal<string | null>(null)

  /** Open the Edit Metadata dialog. */
  function openEditInfo(path: string): void {
    editInfoPath.set(path)
  }

  /** Close the Edit Metadata dialog. */
  function closeEditInfo(): void {
    editInfoPath.set(null)
  }

  /** Track paths for the New Tag dialog (shown when non-null). */
  const newTagPaths = signal<Array<string> | null>(null)

  /** Delete Files confirmation dialog: paths and whether to delete permanently (vs trash). */
  const deleteAsk = signal<{ paths: Array<string>; permanent: boolean } | null>(null)

  function askDeleteFiles(paths: Array<string>): void {
    if (paths.length > 0) {
      deleteAsk.set({ paths, permanent: Folders.deletePermanently() })
    }
  }

  return { editInfoPath, openEditInfo, closeEditInfo, newTagPaths, deleteAsk, askDeleteFiles }
}
