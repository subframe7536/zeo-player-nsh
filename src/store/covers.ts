// List covers: one signal per track (only subscribers re-run); requests go to Rust's
// cover worker pool and completion events update the signal (formerly ui-store covers.rs).
import { signal } from 'nsh'
import type { Signal } from 'nsh'
import { Covers } from 'zeo-native'

import { coversOn } from './library'

const covers = new Map<string, Signal<string | null>>()

void Covers.on((done) => {
  const cover = covers.get(done.path)
  // Also write `null` (no cover / source changed) to clear any stale image.
  if (cover) {
    cover.set(done.url ?? null)
  }
})

/** Same as `coverFor` but ignores the "show covers in lists" toggle: the player bar
 * always shows the current track's cover. Slots <= 48 pt get thumbnails; larger get full size. */
export function coverForAlways(path: string, pt: number): string | null {
  let cover = covers.get(path)
  if (!cover) {
    cover = signal<string | null>(null)
    covers.set(path, cover)
  }
  Covers.request(path, pt)
  return cover()
}

/** List cover (file path) for `path`: returns `null` when "show covers" is off without
 * creating a signal or issuing a request; reading the toggle subscribes callers to changes. */
export function coverFor(path: string, pt: number): string | null {
  if (!coversOn()) {
    return null
  }
  return coverForAlways(path, pt)
}

/** On hide to tray: drop all cover signals (thumbnails stay cached on disk and re-request on show). */
export function forgetCovers(): void {
  covers.clear()
}
