import { signal, cleanup, computed } from 'nsh'
import type { Accessor } from 'nsh'

/** Seed from a synchronous snapshot, then read the native signal under the existing owner. */
export function nativeSignal<T>(initial: T, source: () => Promise<Accessor<T>>): Accessor<T> {
  const connected = signal<{ read: Accessor<T> } | null>(null)
  let active = true
  cleanup(() => {
    active = false
  })
  void source().then((read) => {
    if (active) {
      connected.set({ read })
    }
  })
  return computed(() => {
    const native = connected()
    return native ? native.read() : initial
  })
}

/** Dispose a native subscription even if registration resolves after the owner unmounts. */
export function ownSubscription(subscription: Promise<() => void>): void {
  let active = true
  let stop: (() => void) | undefined
  cleanup(() => {
    active = false
    stop?.()
  })
  void subscription.then((unsubscribe) => {
    if (active) {
      stop = unsubscribe
    } else {
      unsubscribe()
    }
  })
}
