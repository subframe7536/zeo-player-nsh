// Rust 拥有的状态在 TS 里的镜像：先用同步读到的当前值，Rust 的 `Accessor`
// 到手后跟着它变（模块函数返回信号要异步交付）。
import { type Accessor, effect, signal } from "nsh";

/** `initial` 起步、`source` 到手后跟随它的只读信号。 */
export function mirror<T>(initial: T, source: Promise<Accessor<T>>): Accessor<T> {
  const value = signal<T>(initial);
  void source.then((acc) => {
    effect(() => value.set(acc()));
  });
  return value;
}
