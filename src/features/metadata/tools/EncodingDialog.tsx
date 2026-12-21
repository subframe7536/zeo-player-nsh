import { signal, Text, View } from 'nsh'
import { t } from 'nsh/i18n'
import { MetaTools } from 'zeo-core'
import type { PreviewLine } from 'zeo-core'

import { IconButton, TextButton } from '../../../components/ui/Button'
import { Modal, DialogContent, DialogHeader, DialogFooter } from '../../../components/ui/Dialog'
import { mutedFg } from '../../../styles/theme'
import { formatBatchFailure, PreviewList } from '../widgets'

import { PREVIEW_N } from './shared'

// --- Encoding fix ---------------------------------------------------------------

/** Encoding fix dialog: previews fields to fix for the first few tracks (including full
 * lyrics / comments from disk), then writes sequentially in the background on "Fix N";
 * errors stay in the status line, and full success closes the dialog automatically. */
export function EncodingDialog(props: { paths: Array<string>; onClose: () => void }) {
  const m = props.paths.length
  const applying = signal(false)
  const note = signal<string | null>(null)
  const preview = signal<Array<PreviewLine>>([])
  void MetaTools.encodingPreview(props.paths.slice(0, PREVIEW_N), m).then((l) => preview.set(l))
  const apply = () => {
    applying.set(true)
    note.set(null)
    void MetaTools.encodingApply(props.paths).then((n) => {
      applying.set(false)
      if (n === null || n === undefined) {
        props.onClose()
      } else {
        note.set(formatBatchFailure(n))
      }
    })
  }
  return (
    <Modal onClose={props.onClose}>
      <DialogContent width={520}>
        <View
          style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
        >
          <DialogHeader title={t('meta.encodingDialog.title')} />
          <IconButton
            name="close"
            size={16}
            label={t('meta.encodingDialog.close')}
            tint={mutedFg()}
            onPress={props.onClose}
          />
        </View>
        <PreviewList lines={preview()} />
        <If when={note() !== null && note() !== undefined}>
          <Text style={{ numberOfLines: 2, fontSize: 12, color: mutedFg() }}>{note() ?? ''}</Text>
        </If>
        <DialogFooter>
          <TextButton
            variant="ghost"
            size="default"
            label={t('common.cancel')}
            onPress={props.onClose}
          />
          <TextButton
            variant="default"
            size="default"
            label={t('meta.encodingDialog.fixBtn', { count: m })}
            disabled={applying()}
            onPress={apply}
          />
        </DialogFooter>
      </DialogContent>
    </Modal>
  )
}
