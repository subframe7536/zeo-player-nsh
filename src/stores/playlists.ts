// Playlist state: loaded from SQLite (Rust `Playlists`), reloaded on storage version
// change; ensures Favorites is first, handles like/unlike and add/remove (formerly
// ui-store playlists.rs).

import { signal, computed, untracked } from 'nsh'
import { Playlists, Browse } from 'zeo-core'
import type { PlaylistJs } from 'zeo-core'

import { nativeSignal } from '../hooks/native'
import { ruleFromJson, ensureFavorites, ruleToJson, dedup } from '../lib/playlists'
import type { Rule, Playlist } from '../lib/playlists'

import type { PlayerStore } from './player'

export function createPlaylistsStore({ currentPath }: Pick<PlayerStore, 'currentPath'>) {
  const version = nativeSignal(Playlists.versionNow(), () => Playlists.version())
  const localVersion = signal(0)
  const bump = () => localVersion.update((n) => n + 1)
  let loadedVersion = -1

  function fromJs(p: PlaylistJs): Playlist {
    const base = { id: p.id, name: p.name, ...(p.favorite ? { favorite: true } : {}) }
    if (p.kind === 'smart') {
      return { ...base, kind: 'smart', rule: ruleFromJson(JSON.parse(p.rule ?? '{}')) }
    }
    return { ...base, kind: 'manual', tracks: p.tracks }
  }

  function toJs(p: Playlist): PlaylistJs {
    return {
      id: p.id,
      name: p.name,
      kind: p.kind,
      favorite: p.favorite === true,
      rule: p.kind === 'smart' ? JSON.stringify(p.rule) : null,
      tracks: p.kind === 'manual' ? p.tracks : [],
    }
  }

  /** Load all playlists, ensuring Favorites is first (persisting if newly created). */
  function load(): Array<Playlist> {
    const lists = Playlists.all().map(fromJs)
    const fixed = ensureFavorites(lists)
    if (fixed.length !== lists.length || fixed.some((p, i) => p !== lists[i])) {
      Playlists.replaceAll(fixed.map(toJs))
    }
    return fixed
  }

  /** All playlists in sidebar order (reloads on storage version change or local write). */
  const playlists = computed<Array<Playlist>>((prev: Array<Playlist> | undefined) => {
    version()
    localVersion()
    const current = Playlists.versionNow()
    if (prev !== null && prev !== undefined && current === loadedVersion) {
      return prev
    }
    const next = untracked(load)
    loadedVersion = Playlists.versionNow()
    return next
  })

  /** Track path set of the Favorites playlist (O(1) lookup). */
  const likedSet = computed<ReadonlySet<string>>(() => {
    const fav = playlists().find((p) => p.favorite)
    return new Set(fav && fav.kind === 'manual' ? fav.tracks : [])
  })

  /** Look up a playlist by ID. */
  function playlist(id: number): Playlist | undefined {
    return untracked(playlists).find((p) => p.id === id)
  }

  /** Resolves manual paths in order or evaluates the stored smart rule against the current library. */
  function playlistTrackIds(list: Playlist): Array<number> {
    if (list.kind === 'manual') {
      return Browse.orderedIds(list.tracks)
    }
    const rule = Playlists.rule(list.id)
    return typeof rule === 'string' ? Browse.ruleIds(rule) : []
  }

  /** Whether `path` is in Favorites (subscribes caller). */
  function isLiked(path: string): boolean {
    return likedSet().has(path)
  }

  /** Toggle favorite for `path`: prepends to Favorites or removes from it. */
  function toggleLike(path: string): void {
    Playlists.toggleLike(path)
    bump()
  }

  /** Whether the current track is in Favorites (subscribes caller). */
  function currentLiked(): boolean {
    const path = currentPath()
    return path !== null && path !== undefined && isLiked(path)
  }

  /** Toggle favorite for the current track (no-op if none). */
  function toggleLikeCurrent(): void {
    const path = untracked(currentPath)
    if (path !== null && path !== undefined) {
      toggleLike(path)
    }
  }

  /** Append tracks to a manual playlist (skips tracks already present). */
  function addToPlaylist(id: number, paths: Array<string>): void {
    Playlists.addTracks(id, paths)
    bump()
  }

  /** Remove one track from a manual playlist. */
  function removeFromPlaylist(id: number, path: string): void {
    Playlists.removeTracks(id, [path])
    bump()
  }

  function savePlaylist(draft: {
    id: number | null
    name: string
    rule: Rule | null
    add: Array<string>
  }): number {
    let id: number
    if (draft.id !== null && draft.id !== undefined && playlist(draft.id)) {
      id = draft.id
      Playlists.rename(id, draft.name)
      if (draft.rule && playlist(id)?.kind === 'smart') {
        Playlists.setRule(id, JSON.stringify(ruleToJson(draft.rule)))
      }
    } else {
      id = Playlists.create(
        draft.name,
        draft.rule ? 'smart' : 'manual',
        draft.rule ? JSON.stringify(ruleToJson(draft.rule)) : null,
        dedup(draft.add),
      )
    }
    bump()
    return id
  }

  /** Delete a playlist. Favorites cannot be deleted. */
  function deletePlaylist(id: number): boolean {
    const p = playlist(id)
    if (!p || p.favorite) {
      return false
    }
    Playlists.delete(id)
    bump()
    return true
  }

  return {
    playlists,
    likedSet,
    playlist,
    playlistTrackIds,
    isLiked,
    toggleLike,
    currentLiked,
    toggleLikeCurrent,
    addToPlaylist,
    removeFromPlaylist,
    savePlaylist,
    deletePlaylist,
  }
}

export type PlaylistsStore = ReturnType<typeof createPlaylistsStore>
