// Playlist list normalization (pure logic from `zeo-playlists` store.rs).
// Persistence is handled by the Rust `Playlists` module (SQLite: `all()` / `create` / ...).

import { isSmart, FAVORITES_NAME } from './model'
import type { Playlist } from './model'

/** Next playlist ID: larger than all existing ones. */
export function nextId(playlists: ReadonlyArray<Playlist>): number {
  let max = 0
  for (const p of playlists) {
    if (p.id > max) {
      max = p.id
    }
  }
  return max + 1
}

/** Strip the `favorite` flag (omitted when false, matching serde). */
function withoutFavorite(p: Playlist): Playlist {
  const { favorite: _, ...rest } = p
  return rest
}

/** Ensure exactly one Favorites playlist exists and is first (creating an empty one
 * if missing). Returns a new array without mutating input; unchanged items are reused. */
export function ensureFavorites(playlists: ReadonlyArray<Playlist>): Array<Playlist> {
  let found = false
  const out = playlists.map((p) => {
    // Keep only the first; any extras (from manual file edits) become regular playlists.
    const favorite = p.favorite === true && !found && !isSmart(p)
    found ||= favorite
    if (favorite) {
      return p
    }
    return p.favorite === undefined ? p : withoutFavorite(p)
  })
  const at = out.findIndex((p) => p.favorite === true)
  if (at >= 0) {
    out.unshift(...out.splice(at, 1))
  } else {
    out.unshift({
      id: nextId(out),
      name: FAVORITES_NAME,
      kind: 'manual',
      tracks: [],
      favorite: true,
    })
  }
  return out
}

/** Deduplicate paths while preserving first-seen order. */
export function dedup(paths: ReadonlyArray<string>): Array<string> {
  return [...new Set(paths)]
}
