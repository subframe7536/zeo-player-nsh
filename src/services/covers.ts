// List covers: one signal per track (only subscribers re-run); requests go to Rust's
// cover worker pool and completion events update the signal (formerly ui-store covers.rs).

import { signal } from 'nsh'
import type { Signal } from 'nsh'
import { Covers } from 'zeo-core'

import { ownSubscription } from '../hooks/native'
import type { SettingsStore } from '../stores/settings'

export function createCoversStore({ coversOn }: Pick<SettingsStore, 'coversOn'>) {
  const covers = new Map<string, Signal<string | null>>()

  ownSubscription(
    Covers.on((done) => {
      const cover = covers.get(done.path)
      // Also write `null` (no cover / source changed) to clear any stale image.
      if (cover) {
        cover.set(done.url ?? null)
      }
    }),
  )

  /** All display sizes share a single original path. */
  function coverForAlways(path: string): string | null {
    let cover = covers.get(path)
    if (!cover) {
      cover = signal<string | null>(null)
      covers.set(path, cover)
      Covers.request(path)
    }
    return cover()
  }

  /** Track-list cover (file path) for `path`: returns `null` when "show covers in lists" is off
   * without creating a signal or issuing a request; reading the toggle subscribes callers to
   * changes. Only list rows use this (browse grids/heroes gate themselves and fall back to a
   * `Cover` placeholder). */
  function coverFor(path: string): string | null {
    if (!coversOn()) {
      return null
    }
    return coverForAlways(path)
  }

  /** On hide to tray: drop all cover signals (originals stay cached on disk and re-request on show). */
  function forgetCovers(): void {
    covers.clear()
  }

  return { coverForAlways, coverFor, forgetCovers }
}

export type CoversStore = ReturnType<typeof createCoversStore>
