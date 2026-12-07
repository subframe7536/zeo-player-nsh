// Mirror of Rust-owned state in TS: starts with a synchronous initial value,
// then tracks Rust's `Accessor` once resolved (module fns returning signals
// deliver asynchronously).
import { type Accessor, effect, signal } from "nsh";

/** Read-only signal starting at `initial` and tracking `source` once resolved. */
export function mirror<T>(initial: T, source: Promise<Accessor<T>>): Accessor<T> {
  const value = signal<T>(initial);
  void source.then((acc) => {
    effect(() => value.set(acc()));
  });
  return value;
}
