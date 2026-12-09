// Track context menu dialogs (formerly ui-views-base's new_tag_dialog and root's delete_prompt):
// "New Tag" and "Delete Files" confirmation.
import { signal, Text, untracked } from 'nsh'
import { t } from 'nsh/i18n'
import { Folders, Library, Tags } from 'zeo-native'

import { deleteAsk, newTagPaths } from '../../store'
import { TextButton } from '../../ui/components/Button'
import { DialogContent, DialogFooter, DialogHeader, Modal } from '../../ui/components/Form'
import { TextInput } from '../../ui/components/TextInput'
import { mutedFg } from '../../ui/theme'

/** "New Tag": enter a name and press Enter / "Add" to tag tracks; reuses existing casing if matched case-insensitively. */
export function NewTagDialog(props: { paths: Array<string> }) {
  const name = signal('')
  const close = () => newTagPaths.set(null)
  const save = () => {
    const raw = untracked(name).trim()
    if (raw === '') {
      return
    }
    const tag = Library.knownTags().find((t) => t.toLowerCase() === raw.toLowerCase()) ?? raw
    close()
    void Tags.setTag(props.paths, tag, true)
  }
  return (
    <Modal onClose={close}>
      <DialogContent width={425}>
        <DialogHeader
          title={t('dialogs.newTag.title')}
          description={
            props.paths.length > 1 ? t('dialogs.newTag.descMany') : t('dialogs.newTag.descOne')
          }
        />
        <TextInput
          accessibilityLabel={t('dialogs.newTag.placeholder')}
          autoFocus
          placeholder={t('dialogs.newTag.placeholder')}
          style={{ width: '100%' }}
          onChange={(e) => name.set(e.value)}
          onSubmit={save}
        />
        <DialogFooter>
          <TextButton variant="outline" size="default" label={t('common.cancel')} onPress={close} />
          <TextButton
            variant="default"
            size="default"
            label={t('common.add')}
            disabled={name().trim() === ''}
            onPress={save}
          />
        </DialogFooter>
      </DialogContent>
    </Modal>
  )
}

/** Open "Delete Files" confirmation (deletion mode follows the "Delete files" setting). */
export function askDeleteFiles(paths: Array<string>): void {
  if (paths.length > 0) {
    deleteAsk.set({ paths, permanent: Folders.deletePermanently() })
  }
}

/** "Delete Files" confirmation: move to trash / delete permanently; deletes in background and removes library records on success. */
export function DeleteFilesDialog(props: { paths: Array<string>; permanent: boolean }) {
  const cancel = () => deleteAsk.set(null)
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
              deleteAsk.set(null)
              void Folders.deleteFiles(props.paths)
            }}
          />
        </DialogFooter>
      </DialogContent>
    </Modal>
  )
}
