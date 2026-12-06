// 内存 / 帧耗时测量脚本（`ZEO_PLAYER_BENCH=1 nsh run .` 启动时运行，平时不做任何
// 事；只在开发构建里起作用）：依次打开各视图、在专辑页滚动、播放并打开全屏、连续
// 切 20 首，每步之间留时间测量。进度写到日志：`ZEO_PLAYER_BENCH step <名称>`。
// 模式：`scroll`（只浏览 + 滚网格）、`hidden`（放歌后隐藏到托盘，每 30 秒打一次
// 内存）、`lyrics`（歌词连续滚动）、`close`（关闭 → 询问 → 托盘 → 显示 → 退出）。
import { appInfo, platform, untracked } from "nsh";
import { Boot, Library, Meta, Player, Shell } from "zeo-native";
import { benchGrid } from "../views/browse/Browse";
import {
  answerClose,
  closePrompt,
  navigate,
  playback,
  playbackTime,
  progress,
  setConfig,
  setFullScreen,
  setVolumeLive,
} from "../store";

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const step = (name: string) => console.log(`ZEO_PLAYER_BENCH step ${name}`);

/** 进程内存：macOS 是（物理足迹, 驻留），Windows 是（私有字节, 工作集）。 */
function mem(): string {
  const m = Shell.memoryUsage();
  const [a, b] = [m.footprint / 1048576, m.resident / 1048576];
  return platform.os === "windows"
    ? `priv=${a.toFixed(1)}MB ws=${b.toFixed(1)}MB`
    : `footprint=${a.toFixed(1)}MB rss=${b.toFixed(1)}MB`;
}

/** 启动工作（恢复上次曲目等）完成：先于它发的播放命令会被恢复的曲目盖掉。 */
let started: Promise<unknown> = Promise.resolve();

/** 等启动完成、扫描结束、曲库里有歌。 */
async function ready(ms = 1000): Promise<void> {
  await started;
  while (untracked(progress).scanning || Library.count() === 0) await wait(ms);
}

/** 有 `ZEO_PLAYER_BENCH` 时按模式运行测量脚本（`startup`：`Boot.startup()` 的结果）。 */
export function bench(startup: Promise<unknown>): void {
  if (!appInfo().development) return;
  started = startup;
  const mode = Boot.env("ZEO_PLAYER_BENCH");
  if (mode == null) return;
  if (mode === "close") void benchClose();
  else if (mode === "hidden") void benchHidden();
  else if (mode === "lyrics") void benchLyrics();
  else void benchBrowse(mode === "scroll");
}

async function benchBrowse(scrollOnly: boolean): Promise<void> {
  await ready();
  step("idle");
  await wait(6000);
  for (const [target, name] of [
    ["artists", "artists"],
    ["genres", "genres"],
    ["albums", "albums"],
  ] as const) {
    navigate(target);
    step(name);
    await wait(6000);
  }
  // 专辑网格从头滚到底：每张封面都解码一遍（最坏情况）。
  if (Boot.env("ZEO_PLAYER_BENCH_NO_SCROLL") == null && benchGrid != null) {
    for (let i = 0; i < 120; i++) {
      benchGrid?.scrollToOffset({ offset: i * 400, animated: false });
      await wait(150);
    }
    step("scrolled");
    await wait(6000);
    navigate("folders");
    step("left");
    await wait(10000);
  }
  if (scrollOnly) {
    step("done");
    return;
  }
  Player.play(Library.allIds(), 0);
  setFullScreen(true);
  step("full");
  await wait(8000);
  for (let i = 0; i < 20; i++) {
    Player.next();
    await wait(2000);
    if (i === 19) step("skipped");
  }
  await wait(6000);
  step("done");
}

async function benchHidden(): Promise<void> {
  await ready();
  Player.play(Library.allIds(), 0);
  await wait(2000);
  Shell.hide();
  step("hidden");
  for (;;) {
    await wait(30000);
    const p = untracked(playback);
    console.log(
      `ZEO_PLAYER_BENCH hidden playing=${p.playing} time=${untracked(playbackTime).toFixed(1)} ${mem()} track=${JSON.stringify(p.path)}`,
    );
  }
}

async function benchLyrics(): Promise<void> {
  await ready(500);
  setVolumeLive(0);
  const ids = Library.allIds();
  let times: number[] = [];
  for (let index = 0; index < Math.min(ids.length, 200); index++) {
    Player.play(ids, index);
    const path = Library.pathsOf([ids[index]])[0];
    const lyrics = await Meta.lyrics(path);
    if (lyrics.timed && lyrics.lines.length >= 24) {
      times = lyrics.lines.map((l) => l.time).filter((t) => t >= 0);
      if (times.length >= 24) break;
    }
  }
  if (times.length === 0) {
    step("no-lyrics");
    return;
  }
  setVolumeLive(0);
  setFullScreen(true);
  await wait(3000);
  step("idle");
  await wait(5000);
  step("scrolling");
  let line = 0;
  for (let i = 0; i < 40; i++) {
    line = (line + 3) % (times.length - 4);
    Player.seek(times[line] + 0.05);
    await wait(300);
  }
  step("done");
}

async function benchClose(): Promise<void> {
  const report = (name: string) =>
    console.log(`ZEO_PLAYER_BENCH step ${name} hidden=${Shell.isHidden()} prompt=${untracked(closePrompt)}`);
  while (Library.count() === 0) await wait(500);
  setConfig("close_action", "ask");
  await wait(3000);
  Player.play(Library.allIds(), 0);
  await wait(1500);
  Shell.simulateClose();
  await wait(1000);
  report("asked");
  answerClose("tray");
  await wait(4000);
  report("tray");
  const status = () =>
    console.log(`ZEO_PLAYER_BENCH playing=${untracked(playback).playing} time=${untracked(playbackTime).toFixed(1)}`);
  status();
  await wait(6000);
  status();
  Shell.simulateClose();
  await wait(500);
  report("closed-again-while-hidden");
  Shell.simulateTray("show");
  await wait(2000);
  report("shown");
  // 已记住「托盘」：再点关闭直接隐藏，不再询问。
  Shell.simulateClose();
  await wait(1500);
  report("remembered");
  setConfig("close_action", "ask");
  await wait(500);
  console.log("ZEO_PLAYER_BENCH step quit");
  // 走托盘「退出」：重新显示后界面轮询（托盘派发）还活着才退得掉。
  Shell.simulateTray("quit");
}
