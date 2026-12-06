// 窗口与托盘（原 ui-store install.rs 的窗口部分）：关闭询问、隐藏到托盘（界面
// 拆掉、内存回收）、托盘图标与操作、记住窗口位置、启动时的隐藏 → 就绪后显示。
// 关闭 / 隐藏的状态机在 Rust 的 zeo-shell（平台代码要用），这里听它的事件。
import { computed, effect, signal, untracked } from "nsh";
import type { WindowRef } from "nsh/desktop";
import { Player, Shell } from "zeo-native";
import { forgetCovers } from "./covers";
import { playback, shownPlaying, toggle } from "./engine";
import { type CloseAction, config, setConfig } from "./library";
import { activeLocale } from "./i18n";

/** 点了关闭、等用户选择「托盘 / 退出」。 */
export const closePrompt = signal(false);
/** 关闭询问里「记住选择」的勾选态。 */
export const closeRemember = signal(true);
/** 窗口已隐藏到托盘：界面拆掉，只留播放。 */
export const hidden = signal(false);

let trimTimer: ReturnType<typeof setInterval> | null = null;

/** 刚进托盘：放掉缓存；1 秒后起每 30 秒把空闲堆页还给系统，重新显示即停。 */
function enterTray(): void {
  forgetCovers();
  Shell.releaseMemory();
  setTimeout(() => {
    if (!Shell.isHidden() || trimTimer) return;
    Shell.trimMemory();
    trimTimer = setInterval(() => {
      if (!Shell.isHidden()) {
        if (trimTimer) clearInterval(trimTimer);
        trimTimer = null;
        return;
      }
      Shell.trimMemory();
    }, 30_000);
  }, 1000);
}

Shell.on((event) => {
  if (event.closePrompt) closePrompt.set(true);
  if (event.hidden && !untracked(hidden)) enterTray();
  hidden.set(event.hidden);
  for (const action of event.tray) {
    switch (action) {
      case "show":
        Shell.show();
        break;
      case "toggle":
        toggle();
        break;
      case "previous":
        Player.prev();
        break;
      case "next":
        Player.next();
        break;
      case "quit":
        Shell.quit();
        break;
    }
  }
});

/** 回答关闭询问：勾了「记住选择」才记住这次的选择，然后照做。 */
export function answerClose(action: CloseAction): void {
  closePrompt.set(false);
  if (untracked(closeRemember)) setConfig("close_action", action);
  if (action === "tray") Shell.hide();
  else if (action === "quit") Shell.quit();
}

// 托盘图标与菜单跟着当前曲目、播放状态与语言（不读进度：否则每 100 ms 重设整个托盘）。
const trayKey = computed(
  () => {
    const p = playback();
    return {
      title: p.title,
      artist: p.artist,
      playing: shownPlaying(),
      hasTrack: p.path != null,
      locale: activeLocale(),
    };
  },
  {
    equals: (a, b) =>
      a.title === b.title &&
      a.artist === b.artist &&
      a.playing === b.playing &&
      a.hasTrack === b.hasTrack &&
      a.locale === b.locale,
  },
);
effect(() => {
  const { title, artist, playing, hasTrack } = trayKey();
  Shell.setTray({ title, artist, playing, hasTrack });
});

/** 启动显示的等待上限（毫秒）：首屏状态迟迟落不定也按时显示。 */
const REVEAL_MAX_MS = 1500;

/** 在主窗口内容里调用一次（`win` 是这个用户窗口）：要还原位置时构建期就藏起
 * 窗口并摆好（随开窗按序应用，用户看不到跳变），之后位置变化写回配置；
 * 上次的曲目装上后再显示。`restoring`：启动时恢复了曲目。 */
export function installWindow(win: WindowRef, restoring: boolean): void {
  const cfg = untracked(config);
  const saved = cfg.remember_frame ? cfg.window_placement : undefined;
  const hid = saved != null;
  if (hid) {
    win.hide();
    win.setPlacement(saved as Parameters<WindowRef["setPlacement"]>[0]);
  }
  // 位置变化写回配置（只改内存、防抖落盘）；藏在托盘时被系统重新显示（Dock、
  // 任务栏）只表现为 visible 由假变真——按这个跳变通知外壳，界面重新装上。
  let wasVisible = false;
  effect(() => {
    const state = win.state();
    if (!state) return;
    untracked(() => {
      const was = wasVisible;
      wasVisible = state.visible;
      if (state.visible && !was) Shell.shownBySystem();
      if (config().remember_frame) setConfig("window_placement", state.placement);
    });
  });
  // 就绪后显示：上次的曲目已装上（播放条与封面强调色就位），再等一帧。
  const deadline = Date.now() + REVEAL_MAX_MS;
  const reveal = () => {
    if (restoring && untracked(playback).path == null && Date.now() < deadline) {
      setTimeout(reveal, 16);
      return;
    }
    setTimeout(() => {
      // 已经显示着（从未藏过）：不再抢焦点。
      if (!hid && win.state()?.visible) return;
      Shell.show();
    }, 16);
  };
  reveal();
}
