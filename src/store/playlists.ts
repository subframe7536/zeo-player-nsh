// Playlist state: loaded from SQLite (Rust `Playlists`), reloaded on storage version
// change; ensures Favorites is first, handles like/unlike and add/remove (formerly
// ui-store playlists.rs).
import { batch, computed, signal, untracked } from 'nsh'
import { AlertDialog } from 'nsh/base'
import { t } from 'nsh/i18n'
import { Browse, Playlists } from 'zeo-core'
import type { PlaylistJs } from 'zeo-core'

import {
  dedup,
  defaultRule,
  ensureFavorites,
  FAVORITES_NAME,
  ruleFromJson,
  ruleToJson,
} from '../playlists'
import type { Playlist, Rule } from '../playlists'

import { currentPath } from './engine'
import { nativeSignal } from './native'
import { nav, navigate } from './ui'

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
export const playlists = computed<Array<Playlist>>((prev) => {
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
export const likedSet = computed<ReadonlySet<string>>(() => {
  const fav = playlists().find((p) => p.favorite)
  return new Set(fav && fav.kind === 'manual' ? fav.tracks : [])
})

/** Look up a playlist by ID. */
export function playlist(id: number): Playlist | undefined {
  return untracked(playlists).find((p) => p.id === id)
}

/** Resolves manual paths in order or evaluates the stored smart rule against the current library. */
export function playlistTrackIds(list: Playlist): Array<number> {
  if (list.kind === 'manual') return Browse.orderedIds(list.tracks)
  const rule = Playlists.rule(list.id)
  return rule == null ? [] : Browse.ruleIds(rule)
}

/** Whether `path` is in Favorites (subscribes caller). */
export function isLiked(path: string): boolean {
  return likedSet().has(path)
}

/** Toggle favorite for `path`: prepends to Favorites or removes from it. */
export function toggleLike(path: string): void {
  Playlists.toggleLike(path)
  bump()
}

/** Whether the current track is in Favorites (subscribes caller). */
export function currentLiked(): boolean {
  const path = currentPath()
  return path !== null && path !== undefined && isLiked(path)
}

/** Toggle favorite for the current track (no-op if none). */
export function toggleLikeCurrent(): void {
  const path = untracked(currentPath)
  if (path !== null && path !== undefined) {
    toggleLike(path)
  }
}

/** Append tracks to a manual playlist (skips tracks already present). */
export function addToPlaylist(id: number, paths: Array<string>): void {
  Playlists.addTracks(id, paths)
  bump()
}

/** Remove one track from a manual playlist. */
export function removeFromPlaylist(id: number, path: string): void {
  Playlists.removeTracks(id, [path])
  bump()
}

/** Playlist editor dialog draft. */
export interface Draft {
  /** Playlist ID being edited (`null` when creating). */
  id: number | null
  name: string
  /** Smart playlist rule (`null` for manual playlists). */
  rule: Rule | null
  /** Tracks to add when creating a new manual playlist. */
  add: Array<string>
}

/** Active draft for the create/edit playlist dialog (dialog opens when non-null). */
export const editor = signal<Draft | null>(null)

/** Open the create-playlist dialog (`smart`: smart playlist; `add`: tracks to add on save). */
export function newPlaylist(smart: boolean, add: Array<string> = []): void {
  editor.set({
    id: null,
    name: smart ? t('playlists.newSmart') : t('playlists.newManual'),
    rule: smart ? defaultRule() : null,
    add,
  })
}

/** Open the edit-playlist dialog (Favorites cannot be renamed). */
export function editPlaylist(id: number): void {
  const p = playlist(id)
  if (!p || p.favorite) {
    return
  }
  editor.set({ id, name: p.name, rule: p.kind === 'smart' ? p.rule : null, add: [] })
}

/** Save dialog draft; newly created playlists are opened. Returns playlist ID. */
export function saveDraft(draft: Draft): number {
  const trimmed = draft.name.trim()
  const name =
    trimmed !== '' ? trimmed : draft.rule ? t('playlists.newSmart') : t('playlists.newManual')
  let id: number
  if (draft.id !== null && draft.id !== undefined && playlist(draft.id)) {
    id = draft.id
    Playlists.rename(id, name)
    if (draft.rule && playlist(id)?.kind === 'smart') {
      Playlists.setRule(id, JSON.stringify(ruleToJson(draft.rule)))
    }
  } else {
    id = Playlists.create(
      name,
      draft.rule ? 'smart' : 'manual',
      draft.rule ? JSON.stringify(ruleToJson(draft.rule)) : null,
      dedup(draft.add),
    )
  }
  batch(() => {
    bump()
    editor.set(null)
    if (draft.id === null || draft.id === undefined) {
      navigate('playlist', id)
    }
  })
  return id
}

/** Delete a playlist (returns to home if currently viewing it). Favorites cannot be deleted. */
export function deletePlaylist(id: number): void {
  const p = playlist(id)
  if (!p || p.favorite) {
    return
  }
  Playlists.delete(id)
  batch(() => {
    bump()
    const now = untracked(nav)
    if (now.page === 'playlist' && now.playlistId === id) {
      navigate('home')
    }
  })
}

/** Confirm before deleting (system dialog). */
export function confirmDelete(id: number): void {
  const p = playlist(id)
  if (!p) {
    return
  }
  void AlertDialog.show({
    title: t('playlists.deleteTitle', { name: p.name }),
    description:
      p.kind === 'smart' ? t('playlists.deleteSmartDesc') : t('playlists.deleteManualDesc'),
    actions: [
      { id: 'cancel', label: t('common.cancel'), role: 'cancel' },
      { id: 'delete', label: t('common.delete'), role: 'destructive' },
    ],
  }).then((r) => {
    if (r.action === 'delete') {
      deletePlaylist(id)
    }
  })
}

export { FAVORITES_NAME }
