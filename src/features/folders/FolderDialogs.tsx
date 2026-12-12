import { untracked, signal, Text } from 'nsh'
import { t } from 'nsh/i18n'
import { Folders } from 'zeo-core'

import { TextButton } from '../../components/ui/Button'
import { Modal, DialogContent, DialogHeader, DialogFooter } from '../../components/ui/Dialog'
import { TextInput } from '../../components/ui/TextInput'
import { renameDefault, lastSegment } from '../../lib/paths'
import { destructive, mutedFg } from '../../styles/theme'

import { useFolders } from './model'

// --- Dialogs & Overlays ---------------------------------------------------------

/** Folder create/rename/delete dialog (name input for create/rename, confirmation for delete). */
export function FolderOpDialog() {
  const { folderOp } = useFolders()
  return (
    <If when={folderOp()}>
      {(op) => {
        const o = untracked(op)
        return o.kind === 'deleteFolder' ? <DeleteFolderDialog path={o.path} /> : <NameDialog />
      }}
    </If>
  )
}

/** Create / rename dialog: single input + Cancel / Confirm; Enter submits, invalid/duplicate errors stay in dialog. */
function NameDialog() {
  const { folderOp, submitName } = useFolders()
  const op = untracked(folderOp)!
  const heading =
    op.kind === 'newFolder'
      ? t('folders.newFolderTitle')
      : op.kind === 'rename' && op.dir
        ? t('folders.renameFolderTitle')
        : t('folders.renameFileTitle')
  const initial = op.kind === 'rename' ? renameDefault(op.path, op.dir) : ''
  const confirm = op.kind === 'newFolder' ? t('common.create') : t('common.rename')
  const draft = signal(initial)
  const err = signal('')
  const close = () => folderOp.set(null)
  const submit = () => {
    if (untracked(folderOp) === null || untracked(folderOp) === undefined) {
      return
    }
    const e = submitName(untracked(draft))
    if (e !== null && e !== undefined) {
      err.set(e)
    }
  }
  return (
    <Modal onClose={close}>
      <DialogContent width={425}>
        <DialogHeader title={heading} />
        <TextInput
          accessibilityLabel={t('folders.namePlaceholder')}
          autoFocus
          defaultValue={initial}
          placeholder={t('folders.namePlaceholder')}
          style={{ width: '100%' }}
          onChange={(e) => {
            draft.set(e.value)
            err.set('')
          }}
          onSubmit={submit}
          onBlur={submit}
        />
        <Text style={{ numberOfLines: 1, fontSize: 12, lineHeight: 12, color: destructive() }}>
          {err()}
        </Text>
        <DialogFooter>
          <TextButton variant="outline" size="default" label={t('common.cancel')} onPress={close} />
          <TextButton variant="default" size="default" label={confirm} onPress={submit} />
        </DialogFooter>
      </DialogContent>
    </Modal>
  )
}

/** "Delete Folder" confirmation (trash vs. permanent follows "Delete files" setting). */
function DeleteFolderDialog(props: { path: string }) {
  const { folderOp, runDelete } = useFolders()
  const permanent = Folders.deletePermanently()
  const close = () => folderOp.set(null)
  return (
    <Modal onClose={close}>
      <DialogContent width={440}>
        <DialogHeader
          title={t('folders.deleteFolderTitle')}
          description={
            permanent ? t('folders.deleteFolderPermanent') : t('folders.deleteFolderTrash')
          }
        />
        <Text style={{ numberOfLines: 1, fontSize: 13, lineHeight: 13, color: mutedFg() }}>
          {lastSegment(props.path)}
        </Text>
        <DialogFooter>
          <TextButton variant="outline" size="default" label={t('common.cancel')} onPress={close} />
          <TextButton
            variant="destructive"
            size="default"
            label={
              permanent
                ? t('dialogs.deleteFiles.confirmPermanent')
                : t('dialogs.deleteFiles.confirmTrash')
            }
            onPress={() => void runDelete(props.path)}
          />
        </DialogFooter>
      </DialogContent>
    </Modal>
  )
}
