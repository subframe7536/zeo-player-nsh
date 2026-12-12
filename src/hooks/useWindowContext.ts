import { context } from 'nsh'

import type { FolderWorkspace } from '../features/folders/model'
import type { MetadataWorkspace } from '../features/metadata/tableState'
import type { createPlaylistEditor } from '../features/playlists/editorState'
import type { Shortcuts } from '../features/shortcuts/bindings'

import type { WindowUi } from './useWindowUi'

interface WindowModels {
  ui: WindowUi
  folders: FolderWorkspace
  metadata: MetadataWorkspace
  shortcuts: Shortcuts
  playlistEditor: ReturnType<typeof createPlaylistEditor>
}

export const WindowContext = context<WindowModels | null>(null)

export function useWindowContext(): WindowModels {
  const models = WindowContext()
  if (!models) {
    throw new Error('Missing window context')
  }
  return models
}
