import { DragGhost, DropOverlay } from '../../features/folders/DragOverlay'
import { FolderOpDialog } from '../../features/folders/FolderDialogs'
import { EditInfoDialog } from '../../features/metadata/EditInfoDialog'
import { EditorDialog } from '../../features/playlists/Editor'
import { usePlaylistEditor } from '../../features/playlists/editorState'
import { CommandPalette } from '../../features/search/CommandPalette'
import { SettingsDialog } from '../../features/settings/Settings'
import { UpdateDialog, UpdateNotice } from '../../features/updater/UpdateDialog'
import { ClosePrompt } from '../../features/window/ClosePrompt'
import { useApp } from '../../hooks/useApp'
import { useWindowUi } from '../../hooks/useWindowUi'
import { WelcomePage } from '../../pages/welcome/WelcomePage'

import { DeleteFilesDialog } from './DeleteFilesDialog'
import { NewTagDialog } from './NewTagDialog'

export function AppDialogs() {
  const app = useApp()
  const { closePrompt } = app.window
  const { dialogOpen, notice } = app.update
  const { editInfoPath, welcome, settingsOpen, searchOpen, newTagPaths, deleteAsk } = useWindowUi()
  const { editor } = usePlaylistEditor()
  return (
    <>
      <DragGhost />
      <DropOverlay />
      <FolderOpDialog />
      <Each of={editInfoPath() !== null && editInfoPath() !== undefined ? [editInfoPath()!] : []}>
        {(p) => <EditInfoDialog path={p()} />}
      </Each>
      <If when={welcome()}>
        <WelcomePage />
      </If>
      <If when={settingsOpen()}>
        <SettingsDialog />
      </If>
      <If when={searchOpen()}>
        <CommandPalette />
      </If>
      <If when={notice() && !settingsOpen() && !searchOpen() && !welcome() && !closePrompt()}>
        <UpdateNotice />
      </If>
      <If when={dialogOpen() && !welcome()}>
        <UpdateDialog />
      </If>
      <If when={newTagPaths()}>
        {(p) => <NewTagDialog paths={p()} onClose={() => newTagPaths.set(null)} />}
      </If>
      <If when={deleteAsk()}>
        {(a) => (
          <DeleteFilesDialog
            paths={a().paths}
            permanent={a().permanent}
            onClose={() => deleteAsk.set(null)}
          />
        )}
      </If>
      <If when={editor() !== null && editor() !== undefined}>
        <EditorDialog />
      </If>
      <If when={closePrompt()}>
        <ClosePrompt />
      </If>
    </>
  )
}
