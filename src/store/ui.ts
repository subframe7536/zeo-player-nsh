// UI state: navigation, sidebar section, dialog open/close, full-screen player,
// welcome screen, and detail page selections (formerly `zeo-ui-store` UI signals).
// Views read and write only through this module.
import { computed, signal, untracked } from "nsh";
import { Library } from "zeo-native";
import { config, setConfig } from "./library";
import type { SidebarSection } from "./library";
import type { BindScope, KeyAction } from "../keybinds";

/** Sidebar destinations. */
export type Page = "home" | "library" | "metadata" | "folders" | "artists" | "albums" | "genres" | "playlist";

export interface Nav {
  page: Page;
  /** Playlist ID when `page` is `"playlist"`. */
  playlistId: number | null;
}

const navState = signal<Nav>({ page: "home", playlistId: null });

/** Current navigation state. */
export const nav = computed<Nav>(() => navState(), {
  equals: (a, b) => a.page === b.page && a.playlistId === b.playlistId,
});

/** Navigate to `page` (no-op if already there so repeat clicks don't rebuild the page). */
export function navigate(page: Page, playlistId: number | null = null): void {
  const now = untracked(nav);
  if (now.page === page && now.playlistId === playlistId) return;
  navState.set({ page, playlistId });
}

/** Lower sidebar section currently shown (persisted in config). */
export const sidebarSection = computed(() => config().sidebar_section as SidebarSection);
/** Switch the lower sidebar section (persists). */
export function setSidebarSection(section: SidebarSection): void {
  if (untracked(sidebarSection) !== section) setConfig("sidebar_section", section);
}

/** Settings dialog is open. */
export const settingsOpen = signal(false);
export function setSettingsOpen(open: boolean): void {
  settingsOpen.set(open);
}

/** Command palette is open. */
export const searchOpen = signal(false);
export function setSearchOpen(open: boolean): void {
  searchOpen.set(open);
}

/** Desired full-screen player state. */
export const fullScreen = signal(false);
export function setFullScreen(on: boolean): void {
  fullScreen.set(on);
}

/** Full-screen player has completely covered the window (fade-in done): underlying shell stops painting. */
export { fullCoveredTs as fullCovered } from "./nowPlaying";

/** Welcome screen is open (covers the whole window; in-window keybinds suspended).
 * Shown on first launch (not yet completed and no library folders configured). */
export const welcome = signal(
  (() => {
    const c = JSON.parse(Library.configNow()) as { welcome_done: boolean; roots: string[] };
    return !c.welcome_done && c.roots.length === 0;
  })(),
);

/** Settings dialog panes. */
export type Pane = "appearance" | "library" | "playback" | "shortcuts" | "window" | "lyrics" | "covers" | "other" | "about";

/** Currently selected settings pane (preserved across close/reopen). */
export const settingsPane = signal<Pane>("appearance");

/** Keybind capture in progress: `[scope, action]`. */
export const keyCapture = signal<[BindScope, KeyAction] | null>(null);
/** "Search by key" recording in progress. */
export const keyRecording = signal(false);

/** Keybinds are suspended while capturing a new binding or recording a search key. */
export const keysSuspended = computed(() => keyCapture() != null || keyRecording());

/** Open settings dialog on a specific pane. */
export function openSettings(pane: string): void {
  settingsPane.set(pane as Pane);
  settingsOpen.set(true);
}

/** Selected artist on the Artists page (`null` = grid). */
export const artistSel = signal<string | null>(null);
export function setArtistSel(key: string | null): void {
  artistSel.set(key);
}

/** Selected album key on the Albums page (`null` = grid). */
export const albumSel = signal<string | null>(null);
export function setAlbumSel(key: string | null): void {
  albumSel.set(key);
}

/** Selected tag on the Genres/Tags page. */
export const genreSel = signal<string | null>(null);
export function setGenreSel(key: string | null): void {
  genreSel.set(key);
}

/** Open the Albums page and select the album (used by track album links); exits full-screen first. */
export function openAlbum(key: string): void {
  albumSel.set(key);
  fullScreen.set(false);
  navigate("albums");
}

/** Track path for the Edit Metadata dialog. */
export const editInfoPath = signal<string | null>(null);

/** Open the Edit Metadata dialog. */
export function openEditInfo(path: string): void {
  editInfoPath.set(path);
}

/** Close the Edit Metadata dialog. */
export function closeEditInfo(): void {
  editInfoPath.set(null);
}

/** Open the Artists page and select `name`; exits full-screen first. */
export function openArtistIn(name: string): void {
  artistSel.set(name);
  fullScreen.set(false);
  navigate("artists");
}

/** Track paths for the New Tag dialog (shown when non-null). */
export const newTagPaths = signal<string[] | null>(null);

/** Delete Files confirmation dialog: paths and whether to delete permanently (vs trash). */
export const deleteAsk = signal<{ paths: string[]; permanent: boolean } | null>(null);

/** Finish the welcome screen (completed, skipped, or Esc): closes and marks done. */
export function finishWelcome(): void {
  welcome.set(false);
  setConfig("welcome_done", true);
}

/** Open the welcome guide. */
export function openWelcome(): void {
  welcome.set(true);
}
