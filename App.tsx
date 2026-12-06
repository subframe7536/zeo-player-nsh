// ZeoPlayer 的入口：声明主窗口，窗口内容是界面根（`src/frame/Root.tsx`）。
import "./src/boot";
import { mount, platform } from "nsh";
import { Application, Window } from "nsh/desktop";
import { Shell } from "zeo-native";
import { Root } from "./src/frame/Root";

/** 自绘标题栏高度（交通灯居中其中）。 */
const TITLE_BAR = 40;
/** macOS 交通灯按钮（14pt 高）的上 / 左内边距：与窗口上下边视觉等距。 */
const TRAFFIC_LIGHTS_INSET = (TITLE_BAR - 14) / 2;

// ⌘Q / Ctrl+Q / 退出菜单：挂着监听时平台不直接退，交给「关闭窗口」设置
// （窗口已藏到托盘时直接退）。
Application.on("quitRequest", () => Shell.quitRequest());
// Dock / Finder 重开（macOS）、再次启动（Windows / Linux 的单实例转交）：
// 藏在托盘的窗口由应用自己放出来。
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
      // 点关闭不直接关窗：先按「关闭窗口」设置询问 / 最小化到托盘 / 退出。
      closeOnPress={false}
      onClosePress={() => Shell.closePress()}
    >
      <Root />
    </Window>
  );
}

mount(Main);
