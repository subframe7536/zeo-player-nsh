import { Text } from 'nsh'
import { t } from 'nsh/i18n'
import { Folders } from 'zeo-core'

import { mutedFg } from '../../styles/theme'
import { TextButton } from '../ui/Button'
import { Modal, DialogContent, DialogHeader, DialogFooter } from '../ui/Dialog'

/** "Delete Files" confirmation: move to trash / delete permanently; deletes in background and removes library records on success. */
export function DeleteFilesDialog(props: {
  paths: Array<string>
  permanent: boolean
  onClose: () => void
}) {
  const cancel = () => props.onClose()
  const name =
    props.paths.length === 1
      ? (props.paths[0]!.split(/[\\/]/).pop() ?? props.paths[0]!)
      : t('dialogs.deleteFiles.selectedCount', { count: props.paths.length })
  return (
    <Modal onClose={cancel}>
      <DialogContent width={440}>
        <DialogHeader
          title={t('dialogs.deleteFiles.title')}
          description={
            props.permanent
              ? t('dialogs.deleteFiles.descPermanent')
              : t('dialogs.deleteFiles.descTrash')
          }
        />
        <Text style={{ numberOfLines: 1, fontSize: 13, lineHeight: 13, color: mutedFg() }}>
          {name}
        </Text>
        <DialogFooter>
          <TextButton
            variant="outline"
            size="default"
            label={t('common.cancel')}
            onPress={cancel}
          />
          <TextButton
            variant="destructive"
            size="default"
            label={
              props.permanent
                ? t('dialogs.deleteFiles.confirmPermanent')
                : t('dialogs.deleteFiles.confirmTrash')
            }
            onPress={() => {
              cancel()
              void Folders.deleteFiles(props.paths)
            }}
          />
        </DialogFooter>
      </DialogContent>
    </Modal>
  )
}
