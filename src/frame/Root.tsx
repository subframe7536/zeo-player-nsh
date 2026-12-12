// Main window content (formerly zeo-ui-frame's `app_content`): sidebar + content area +
// floating player bar, with a transparent title bar on top and full-screen player covering
// the window; dialogs stack above. When hidden to tray, the entire UI is torn down (views,
// images, lists freed), keeping only playback and status polling; rebuilt on show while
// preserving navigation state.
import { signal, untracked, View } from 'nsh'
import { currentWindow } from 'nsh/desktop'
import { Boot } from 'zeo-desktop'

import { bench } from '../dev/bench'
import {
  bindWindow,
  bindWindowKeys,
  closePrompt,
  deleteAsk,
  editInfoPath,
  editor,
  fontFamily,
  fullCovered,
  hidden,
  autoCheckUpdates,
  installWindow,
  nav,
  newTagPaths,
  searchOpen,
  settingsOpen,
  updatePrompt,
  welcome,
  setFullScreen,
} from '../store'
import { bg, fontClass, topInset } from '../ui/theme'
import { DeleteFilesDialog, NewTagDialog } from '../views/base/FileDialogs'
import { AlbumsPage, ArtistsPage, GenresPage, LibraryPage } from '../views/browse/Browse'
import { DragGhost, DropOverlay, FolderOpDialog, FoldersPage } from '../views/folders/Folders'
import { HomePage } from '../views/home/Home'
import { EditInfoDialog } from '../views/metadata/EditInfoDialog'
import { MetadataPage } from '../views/metadata/MetadataPage'
import { FullPlayerHost } from '../views/now-playing/FullPlayer'
import { CommandPalette } from '../views/palette/CommandPalette'
import { EditorDialog } from '../views/playlists/Editor'
import { PlaylistPage } from '../views/playlists/Playlists'
import { UpdateDialog } from '../views/settings/About'
import { SettingsDialog } from '../views/settings/Settings'
import { WelcomePage } from '../views/welcome/Welcome'

import { ClosePrompt } from './ClosePrompt'
import { PlayerBar } from './PlayerBar'
import { Sidebar } from './Sidebar'
import { TitleBar } from './TitleBar'

export function Root() {
  // Startup: watcher, player config, restore last track (paused), shell, initial scan.
  const win = currentWindow()
  bindWindow(win)
  const startup = Boot.startup()
  void startup.then((path) => {
    installWindow(win, path !== null && path !== undefined)
    autoCheckUpdates()
  })
  bindWindowKeys()
  bench(startup)
  const queueOpen = signal(false)
  return (
    <View
      // Text color and font family are inherited by descendants so the whole UI follows settings.
      class={`text-foreground transition-colors duration-300 ${fontClass(fontFamily())}`}
      style={{ flex: 1, backgroundColor: bg() }}
    >
      <If when={!hidden()}>
        <View style={{ flex: 1 }}>
          {/* Hide the underlying main UI once full-screen player fade-in completes: Windows repaints
              dirty regions without occlusion culling, so every lyrics scroll frame would redraw it. */}
          <View
            style={{
              flex: 1,
              flexDirection: 'row',
              visibility: fullCovered() ? 'hidden' : 'visible',
            }}
          >
            <Sidebar />
            <View style={{ flex: 1, minWidth: 0 }}>
              <View style={{ height: topInset(), flexShrink: 0 }} />
              <View style={{ flex: 1 }}>
                <Pages />
              </View>
              <PlayerBar onExpand={() => setFullScreen(true)} queueOpen={queueOpen} />
            </View>
          </View>
          <TitleBar />
          <FullPlayerHost />
        </View>
      </If>
      <If when={!hidden()}>
        <DragGhost />
        <DropOverlay />
        <FolderOpDialog />
        <Each of={editInfoPath() !== null && editInfoPath() !== undefined ? [editInfoPath()!] : []}>
          {(p) => <EditInfoDialog path={p()} />}
        </Each>
        <If when={welcome()}>
          <WelcomePage />
        </If>
        <If when={settingsOpen()}>
          <SettingsDialog />
        </If>
        <If when={searchOpen()}>
          <CommandPalette />
        </If>
        <If when={updatePrompt()}>
          <UpdateDialog />
        </If>
        <If when={newTagPaths()}>{(p) => <NewTagDialog paths={p()} />}</If>
        <If when={deleteAsk()}>
          {(a) => <DeleteFilesDialog paths={a().paths} permanent={a().permanent} />}
        </If>
      </If>
      <If when={editor() !== null && editor() !== undefined && !hidden()}>
        <EditorDialog />
      </If>
      <If when={closePrompt() && !hidden()}>
        <ClosePrompt />
      </If>
    </View>
  )
}

/** Main content area: switches pages by navigation (rebuilds the page on switch). */
function Pages() {
  const key = () => `${nav().page}:${nav().playlistId ?? ''}`
  return (
    <Each of={[key()]}>
      {() => {
        const { page, playlistId } = untracked(nav)
        switch (page) {
          case 'home':
            return <HomePage />
          case 'library':
            return <LibraryPage />
          case 'artists':
            return <ArtistsPage />
          case 'albums':
            return <AlbumsPage />
          case 'genres':
            return <GenresPage />
          case 'metadata':
            return <MetadataPage />
          case 'folders':
            return <FoldersPage />
          default:
            return <PlaylistPage id={playlistId ?? 0} />
        }
      }}
    </Each>
  )
}
