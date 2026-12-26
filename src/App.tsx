import { cleanup, host, platform, signal, View } from 'nsh'
import { Application, currentWindow, Window } from 'nsh/desktop'
import { Boot, Shell } from 'zeo-desktop'

import { bench } from './dev/bench'
import { nshBackdrop } from './features/appearance/useAppearance'
import { createFolderWorkspace } from './features/folders/model'
import { createMetadataWorkspace } from './features/metadata/tableState'
import { createPlaylistEditor } from './features/playlists/editorState'
import { createShortcuts } from './features/shortcuts/bindings'
import { setupWindowStartup } from './features/window/startup'
import { AppContext, createApp } from './hooks/useApp'
import { WindowContext } from './hooks/useWindowContext'
import { createWindowUi } from './hooks/useWindowUi'
import { MainLayout } from './layouts/main/MainLayout'
import { bg, fontClass } from './styles/theme'

/** Custom title bar height (traffic lights centered inside). */
const TITLE_BAR = 40

/** Top / left inset for macOS traffic lights (14pt tall): visually equidistant from window edges. */
const TRAFFIC_LIGHTS_INSET = (TITLE_BAR - 14) / 2

/** Minimum window size (pt): with a 232pt expanded sidebar this preserves 768pt for
 * content—enough for the track table's Album column threshold (760pt) plus page padding. */
const MIN_SIZE = { width: 1000, height: 720 }

export function App() {
  // Apply host parameters before creating stores (test data directory and mute).
  Boot.init(host.params)
  const app = createApp()
  const { requestClose, requestQuit, showWindow } = app.window

  // Let the close policy handle quit requests; flush only when the app is actually quitting.
  cleanup(Application.on('quitRequest', requestQuit))
  cleanup(Application.on('quit', () => Shell.flush()))
  cleanup(Application.on('reopen', showWindow))
  cleanup(Application.on('secondInstance', showWindow))

  return (
    <Window
      id="main"
      titleBar={{
        style: 'hidden',
        height: TITLE_BAR,
        controlsOffset:
          platform.os === 'macos' ? { x: TRAFFIC_LIGHTS_INSET, y: TRAFFIC_LIGHTS_INSET } : null,
      }}
      minSize={MIN_SIZE}
      backdrop={nshBackdrop(app.appearance.effectiveBackdrop())}
      // Pressing close doesn't close directly: delegate to "Close window" setting (ask / tray / quit).
      closeOnPress={false}
      onClosePress={requestClose}
      // Windows media keys: a player that activated later re-installed its low-level
      // hook ahead of ours (the last installed runs first), so reclaim the head of the
      // chain whenever this window takes the focus (issue #11; no-op elsewhere).
      onFocusChange={({ focused }) => {
        if (focused && platform.os === 'macos') {
          // Cmd+Tab can unhide the app without a Dock reopen event.
          app.window.markVisible()
        } else if (focused) {
          Shell.rehookMediaKeys()
        }
      }}
    >
      <AppContext.Provider value={app}>
        <WindowContent app={app} />
      </AppContext.Provider>
    </Window>
  )
}

function WindowContent(props: { app: ReturnType<typeof createApp> }) {
  const app = props.app
  const { bindWindow, hidden } = app.window
  const { autoCheckUpdates } = app.update
  const ui = createWindowUi(app.settings)
  const shortcuts = createShortcuts(app.player, app.settings, app.playlists, app.window, ui)
  const playlistEditor = createPlaylistEditor(app.playlists, ui)
  const { fontFamily } = app.settings
  // Startup: watcher, player config, restore last track (paused), shell, initial scan.
  const win = currentWindow()
  cleanup(bindWindow(win))
  const revealWhenReady = setupWindowStartup(win, app.settings, app.player, app.window)
  let active = true
  cleanup(() => {
    active = false
  })
  const startup = Boot.startup()
  void startup.then((path) => {
    if (!active) {
      return
    }
    revealWhenReady(path !== null && path !== undefined)
    autoCheckUpdates()
  })
  shortcuts.bindWindowKeys()
  bench(app, ui, startup)
  const queueOpen = signal(false)
  const folders = createFolderWorkspace(app.settings, app.library, ui)
  const metadata = createMetadataWorkspace(app.settings, ui)
  const models = { ui, folders, metadata, shortcuts, playlistEditor }
  return (
    <View
      // Text color and font family are inherited by descendants so the whole UI follows settings.
      class={`text-foreground transition-colors duration-300 ${fontClass(fontFamily())}`}
      style={{
        flex: 1,
        backgroundColor: app.appearance.backdropActive() ? 'transparent' : bg(),
      }}
    >
      <If when={!hidden()}>
        <WindowContext.Provider value={models}>
          <MainLayout queueOpen={queueOpen} />
        </WindowContext.Provider>
      </If>
    </View>
  )
}
