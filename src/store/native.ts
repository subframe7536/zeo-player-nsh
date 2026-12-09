// Bridges async native signal factories (`Module.x(): Promise<Accessor<T>>`) into
// synchronous accessors, so store modules never need top-level await (NSH loads
// modules as CommonJS, where top-level await crashes at runtime).
import { effect, signal } from 'nsh'
import type { Accessor } from 'nsh'

/** Accessor seeded with `initial` that mirrors the native signal once `source()` resolves. */
export function nativeSignal<T>(initial: T, source: () => Promise<Accessor<T>>): Accessor<T> {
  const mirror = signal<T>(initial)
  void source().then((native) => {
    effect(() => {
      const value = native()
      mirror.set(value)
    })
  })
  return mirror
}
