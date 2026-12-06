// 列表封面：每个曲目一个信号（只有读它的绑定再运行），请求交给 Rust 的封面
// 工作线程池，完成事件回来写信号（原 ui-store 的 covers.rs）。
import { signal, type Signal } from "nsh";
import { Covers } from "zeo-native";
import { coversOn } from "./library";

const covers = new Map<string, Signal<string | null>>();

Covers.on((done) => {
  const cover = covers.get(done.path);
  // null（无封面 / 来源换掉了）也要写：清掉可能已过期的旧图。
  if (cover) cover.set(done.url ?? null);
});

/** 与 `coverFor` 相同但不受「列表显示封面」开关影响：播放条的当前曲目封面
 * 一直显示。`pt` ≤ 48 的插槽给小图，更大的升档到大图。 */
export function coverForAlways(path: string, pt: number): string | null {
  let cover = covers.get(path);
  if (!cover) {
    cover = signal<string | null>(null);
    covers.set(path, cover);
  }
  Covers.request(path, pt);
  return cover();
}

/** `path` 的列表封面（文件路径）：「列表显示封面」关掉时为 `null`——不建信号、
 * 不发请求；读开关信号让调用处的绑定订阅它，切换即重渲。 */
export function coverFor(path: string, pt: number): string | null {
  if (!coversOn()) return null;
  return coverForAlways(path, pt);
}

/** 隐藏到托盘时：丢掉全部封面信号（缩略图在磁盘缓存，显示时重新请求）。 */
export function forgetCovers(): void {
  covers.clear();
}
