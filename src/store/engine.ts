// 播放：引擎状态镜像、播放意图、拖动预览、音量与播放命令（原 ui-store 的
// install.rs / commands.rs / format.rs 的播放部分）。
import { computed, effect, signal, untracked } from "nsh";
import { Player } from "zeo-native";
import { mirror } from "./mirror";

/** 播放器冷状态（播放 / 暂停、加载中、时长、音量、循环模式、当前曲目）。 */
export const playback = mirror(Player.snapshot(), Player.state());
/** 当前播放位置（秒，约 10 Hz）。 */
export const playbackTime = mirror(Player.currentTime(), Player.time());
/** 播放队列（曲目 id）。 */
export const queue = mirror(Player.queueNow(), Player.queue());
/** 当前曲目的大封面（`data:` URI）。 */
export const artwork = mirror(Player.artworkNow(), Player.artwork());
/** 当前曲目路径（换曲时才变）。 */
export const currentPath = computed(() => playback().path ?? null);

/** 意图的引擎往返余量（毫秒）：命令正常时远早于此兑现；没兑现（没有可播曲目
 * 之类）就到期回落真实状态。 */
const INTENT_TTL_MS = 600;

/** 播放 / 暂停的用户意图：点击立刻记下目标态，播放键马上形变，不等引擎轮询
 * 回传。第二项是截止时刻。 */
const intent = signal<[boolean, number] | null>(null);

// 意图兑现（引擎已跟上）或等太久就丢弃，图标回落到真实状态。
effect(() => {
  const playing = playback().playing;
  untracked(() => {
    const i = intent();
    if (i && (i[0] === playing || Date.now() >= i[1])) intent.set(null);
  });
});

/** 播放键应显示的播放态：用户意图优先（点击立即形变），否则引擎的真实状态。 */
export function shownPlaying(): boolean {
  const i = intent();
  return i ? i[0] : playback().playing;
}

/** 播放 / 暂停：先记下意图（播放键立刻形变），再发引擎命令。快速连点按意图
 * 取反——真实状态还没回传时连续点不会被旧值顶回。 */
export function toggle(): void {
  const now = untracked(shownPlaying);
  const deadline = Date.now() + INTENT_TTL_MS;
  intent.set([!now, deadline]);
  setTimeout(() => {
    const i = intent();
    if (i && i[1] === deadline) intent.set(null);
  }, INTENT_TTL_MS + 20);
  Player.toggle();
}

/** 拖动 seek 时的预览位置（秒），抬起后保留到真实进度追上。 */
export const seekPreview = signal<number | null>(null);

// 拖动预览：真实进度追上后清除（消除 目标→原始→目标 的跳变）。
effect(() => {
  const pending = seekPreview();
  if (pending == null) return;
  if (Math.abs(playbackTime() - pending) < 0.35) seekPreview.set(null);
});

/** 拖动 / 点击进度的提交。 */
export function seekTo(seconds: number): void {
  seekPreview.set(seconds);
  Player.seek(seconds);
}

/** 当前播放进度（拖动时为预览）。 */
export function shownTime(): number {
  return seekPreview() ?? playbackTime();
}

/** 当前进度比例。 */
export function progressFraction(): number {
  const duration = playback().duration;
  return duration > 0 ? Math.min(shownTime() / duration, 1) : 0;
}

/** 设置音量时界面立即跟手，不等下一次轮询（等引擎回传同值或超时就让位）。 */
const pendingVolume = signal<number | null>(null);
effect(() => {
  const v = playback().volume;
  untracked(() => {
    const p = pendingVolume();
    if (p != null && Math.abs(p - v) < 1e-6) pendingVolume.set(null);
  });
});

/** 显示用的音量。 */
export function volume(): number {
  return pendingVolume() ?? playback().volume;
}

/** 设置音量（0..1）。 */
export function setVolume(v: number): void {
  const clamped = Math.min(1, Math.max(0, v));
  pendingVolume.set(clamped);
  setTimeout(() => {
    if (pendingVolume() === clamped) pendingVolume.set(null);
  }, 600);
  Player.setVolume(clamped);
}

/** 拖动音量滑条中的写入：只到引擎（输出即时生效），抬起时再 `setVolume`。 */
export function setVolumeLive(v: number): void {
  Player.setVolumeLive(Math.min(1, Math.max(0, v)));
}

/** 静音前的音量。 */
let lastVolume = 0.8;

/** 静音切换（记住静音前音量）。 */
export function toggleMute(): void {
  const v = untracked(volume);
  if (v > 0) {
    lastVolume = v;
    setVolume(0);
  } else {
    setVolume(lastVolume > 0 ? lastVolume : 0.8);
  }
}

/** 播放 `ids[index]`，以 `ids` 为队列。 */
export function playList(ids: number[], index: number): void {
  Player.play(ids, index);
}

/** 把曲目追加到当前队尾。 */
export function queueAdd(ids: number[]): void {
  Player.queueAdd(ids);
}

/** 切到下一个循环模式（顺序 → 单曲 → 随机），并保存。 */
export function cycleLoopMode(): void {
  Player.cycleLoopMode();
}
