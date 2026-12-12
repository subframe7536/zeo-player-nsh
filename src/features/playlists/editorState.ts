import { batch, signal, untracked } from 'nsh'
import { AlertDialog } from 'nsh/base'
import { t } from 'nsh/i18n'

import { useWindowContext } from '../../hooks/useWindowContext'
import type { WindowUi } from '../../hooks/useWindowUi'
import { defaultRule } from '../../lib/playlists'
import type { Rule } from '../../lib/playlists'
import type { PlaylistsStore } from '../../stores/playlists'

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

export function createPlaylistEditor(
  { playlist, savePlaylist, deletePlaylist }: PlaylistsStore,
  { nav, navigate }: WindowUi,
) {
  /** Active draft for the create/edit playlist dialog (dialog opens when non-null). */
  const editor = signal<Draft | null>(null)

  /** Open the create-playlist dialog (`smart`: smart playlist; `add`: tracks to add on save). */
  function newPlaylist(smart: boolean, add: Array<string> = []): void {
    editor.set({
      id: null,
      name: smart ? t('playlists.newSmart') : t('playlists.newManual'),
      rule: smart ? defaultRule() : null,
      add,
    })
  }

  /** Open the edit-playlist dialog (Favorites cannot be renamed). */
  function editPlaylist(id: number): void {
    const p = playlist(id)
    if (!p || p.favorite) {
      return
    }
    editor.set({ id, name: p.name, rule: p.kind === 'smart' ? p.rule : null, add: [] })
  }

  function saveDraft(draft: Draft): void {
    const name =
      draft.name.trim() || (draft.rule ? t('playlists.newSmart') : t('playlists.newManual'))
    batch(() => {
      const id = savePlaylist({ ...draft, name })
      editor.set(null)
      if (draft.id === null || draft.id === undefined) {
        navigate('playlist', id)
      }
    })
  }

  /** Confirm before deleting (system dialog). */
  function confirmDelete(id: number): void {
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
        batch(() => {
          if (deletePlaylist(id)) {
            const current = untracked(nav)
            if (current.page === 'playlist' && current.playlistId === id) {
              navigate('home')
            }
          }
        })
      }
    })
  }

  return { editor, newPlaylist, editPlaylist, saveDraft, confirmDelete }
}

export function usePlaylistEditor() {
  return useWindowContext().playlistEditor
}
