// 当前曲目的详情（原 ui-store 的 install.rs 的当前曲目部分）：元数据（标签行、音频
// 参数）、歌词有无与时间轴、每曲歌词偏移；队尾预载。
import { computed, effect, signal, untracked } from "nsh";
import { Library, Meta, type MetaInfoJs } from "zeo-native";
import { currentPath, playback, queue } from "./engine";
import { config } from "./library";

/** 当前曲目的元数据（载入前 / 读不出为 `null`）。 */
export const currentMeta = signal<MetaInfoJs | null>(null);
/** 当前曲目的歌词概况：载入中为 `null`。 */
export const currentLyrics = signal<{ lines: number; timed: boolean } | null>(null);
/** 当前曲目的手动歌词偏移（毫秒，正值提前）。 */
export const lyricsOffset = signal(0);

effect(() => {
  const p = currentPath();
  untracked(() => {
    currentMeta.set(null);
    currentLyrics.set(null);
    lyricsOffset.set(0);
  });
  if (p == null) return;
  const still = () => untracked(currentPath) === p;
  void Meta.info(p).then((m) => still() && currentMeta.set(m));
  void Meta.lyrics(p).then((l) => still() && currentLyrics.set({ lines: l.lines.length, timed: l.timed }));
  void Meta.lyricsOffset(p).then((v) => still() && lyricsOffset.set(v));
});

/** 生效的歌词偏移（每曲 + 全局）。 */
export const effectiveLyricsOffset = computed(() => lyricsOffset() + config().global_lyrics_offset_ms);

/** 当前曲目的歌词偏移设为 `ms`（钳到 ±30000）并保存；没有正在播放的曲目时不做。 */
export function setLyricsOffset(ms: number): void {
  const p = untracked(currentPath);
  if (p == null) return;
  lyricsOffset.set(Meta.setLyricsOffset(p, ms));
}

/** 歌词偏移加 `delta`（毫秒）；`null` 时清零。 */
export function nudgeLyricsOffset(delta: number | null): void {
  setLyricsOffset(delta == null ? 0 : untracked(lyricsOffset) + delta);
}

/** 每次打开全屏播放加一：已有的歌词回到高亮行。 */
export const reveal = signal(0);

/** 全屏播放完全盖住窗口（淡入结束）：底下的主界面不再绘制。 */
export const fullCoveredTs = signal(false);

// 队尾预载：当前曲目的后三首提前生成全部封面尺寸、解析好歌词、算好波形。换曲或队列
// 变化时重算；重复请求在各缓存里去重。
effect(() => {
  currentPath();
  const q = queue();
  const index = playback().index;
  const wave = config().waveform_progress;
  if (index < 0) return;
  const next = q.slice(index + 1, index + 4);
  if (next.length > 0) Meta.preload(Library.pathsOf(next), wave);
});
