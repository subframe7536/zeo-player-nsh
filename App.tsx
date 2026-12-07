// ZeoPlayer entry point: declares the main window, mounting `src/frame/Root.tsx`.
import "./src/boot";
import { mount, platform } from "nsh";
import { Application, Window } from "nsh/desktop";
import { Shell } from "zeo-native";
import { Root } from "./src/frame/Root";

/** Custom title bar height (traffic lights centered inside). */
const TITLE_BAR = 40;
/** Top / left inset for macOS traffic lights (14pt tall): visually equidistant from window edges. */
const TRAFFIC_LIGHTS_INSET = (TITLE_BAR - 14) / 2;

// ⌘Q / Ctrl+Q / Quit menu: keep listener attached so the platform doesn't quit directly,
// delegating to the "Close window" setting (quits immediately when hidden to tray).
Application.on("quitRequest", () => Shell.quitRequest());
// Dock / Finder reopen (macOS) or second-instance launch (Windows / Linux):
// reveal the window if it is hidden in the tray.
Application.on("reopen", () => Shell.show());
Application.on("secondInstance", () => Shell.show());

function Main() {
  return (
    <Window
      id="main"
      titleBar={{
        style: "hidden",
        height: TITLE_BAR,
        controlsOffset:
          platform.os === "macos" ? { x: TRAFFIC_LIGHTS_INSET, y: TRAFFIC_LIGHTS_INSET } : null,
      }}
      minSize={{ width: Shell.minWidth(), height: Shell.minHeight() }}
      // Pressing close doesn't close directly: delegate to "Close window" setting (ask / tray / quit).
      closeOnPress={false}
      onClosePress={() => Shell.closePress()}
    >
      <Root />
    </Window>
  );
}

mount(Main);
