import { context } from 'nsh'

import type { FolderDragStore } from '../features/folders/drag'
import type { NowPlaying } from '../features/now-playing/useNowPlaying'

interface VisibleLayoutModels {
  folderDrag: FolderDragStore
  nowPlaying: NowPlaying
}

export const VisibleLayoutContext = context<VisibleLayoutModels | null>(null)

export function useVisibleLayoutContext(): VisibleLayoutModels {
  const models = VisibleLayoutContext()
  if (!models) {
    throw new Error('Missing visible layout context')
  }
  return models
}
