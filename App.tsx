// ZeoPlayer entry point: declares the main window, mounting `src/frame/Root.tsx`.
import './src/boot'

import { mount, platform } from 'nsh'
import { Application, Window } from 'nsh/desktop'
import { Shell } from 'zeo-desktop'

import { Root } from './src/frame/Root'
import { requestClose, requestQuit, showWindow } from './src/store/window'

/** Custom title bar height (traffic lights centered inside). */
const TITLE_BAR = 40
/** Top / left inset for macOS traffic lights (14pt tall): visually equidistant from window edges. */
const TRAFFIC_LIGHTS_INSET = (TITLE_BAR - 14) / 2
/** Minimum window size (pt): with a 232pt expanded sidebar this preserves 768pt for
 * content—enough for the track table's Album column threshold (760pt) plus page padding. */
const MIN_SIZE = { width: 1000, height: 720 }

// ⌘Q / Ctrl+Q / Quit menu: keep listener attached so the platform doesn't quit directly,
// delegating to the "Close window" setting (quits immediately when hidden to tray).
Application.on('quitRequest', requestQuit)
// The app is quitting (Quit, a closing window with "quit", the system ending it,
// a restart for an update): NSH's hook, so the app flushes its own state first.
Application.on('quit', () => Shell.flush())
// Dock / Finder reopen (macOS) or second-instance launch (Windows / Linux):
// reveal the window if it is hidden in the tray.
Application.on('reopen', showWindow)
Application.on('secondInstance', showWindow)

function Main() {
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
      // Pressing close doesn't close directly: delegate to "Close window" setting (ask / tray / quit).
      closeOnPress={false}
      onClosePress={requestClose}
      // Windows media keys: a player that activated later re-installed its low-level
      // hook ahead of ours (the last installed runs first), so reclaim the head of the
      // chain whenever this window takes the focus (issue #11; no-op elsewhere).
      onFocusChange={({ focused }) => {
        if (focused) {
          Shell.rehookMediaKeys()
        }
      }}
    >
      <Root />
    </Window>
  )
}

mount(Main)
