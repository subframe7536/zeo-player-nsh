import { signal, untracked } from 'nsh'
import { t } from 'nsh/i18n'
import { Library, Tags } from 'zeo-core'

import { TextButton } from '../ui/Button'
import { Modal, DialogContent, DialogHeader, DialogFooter } from '../ui/Dialog'
import { TextInput } from '../ui/TextInput'

/** "New Tag": enter a name and press Enter / "Add" to tag tracks; reuses existing casing if matched case-insensitively. */
export function NewTagDialog(props: { paths: Array<string>; onClose: () => void }) {
  const name = signal('')
  const close = () => props.onClose()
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
