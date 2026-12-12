// Folders page (formerly ui-view-folders): sidebar shows a collapsible directory tree of library roots
// (ancestors of selection stay expanded); right side shows all tracks under the selected folder (including subfolders).
// Supports dropping external folders/audio files to add to library, dragging rows onto tree rows to move, and tree context menus.

import { useFolderDrag } from './drag'
import { useFolders } from './model'

/** External file drop target props (shared by this page and sidebar tree). */
export function useFileDropProps() {
  const { fileDragging } = useFolderDrag()
  const { dropFiles } = useFolders()
  return {
    onFileDragEnter: () => fileDragging.set(true),
    onFileDragLeave: () => fileDragging.set(false),
    onFileDrop: (e: { uris: Array<string> }) => {
      fileDragging.set(false)
      dropFiles(e.uris)
    },
  }
}
