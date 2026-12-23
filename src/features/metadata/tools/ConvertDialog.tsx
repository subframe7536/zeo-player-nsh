import { signal, computed, untracked, View, Text } from 'nsh'
import { t } from 'nsh/i18n'
import { MetaTools } from 'zeo-core'

import { CheckWithLabel } from '../../../components/forms/CheckWithLabel'
import { Select } from '../../../components/forms/Select'
import { IconButton, TextButton } from '../../../components/ui/Button'
import { Modal, DialogContent, DialogHeader, DialogFooter } from '../../../components/ui/Dialog'
import { useApp } from '../../../hooks/useApp'
import { pickFolder as pickSystemFolder } from '../../../lib/fileDialog'
import { mutedFg } from '../../../styles/theme'
import { WrapRow, SectionTitle, PreviewList } from '../widgets'

import { errText, PREVIEW_N } from './shared'

// --- Format conversion ----------------------------------------------------------
const FORMATS = MetaTools.convertFormats()

const DEPTHS = MetaTools.bitDepths()

/** Format conversion dialog: format, bitrate / bit depth, location, options, preview, progress, and result. */
export function ConvertDialog(props: { paths: Array<string>; onClose: () => void }) {
  const { convertOpts, convertStatus, pollConvert } = useApp().conversion
  const m = props.paths.length
  const ffmpeg = signal<{ ok: boolean; message: string } | null>(null)
  void MetaTools.ffmpeg().then(
    (v) => ffmpeg.set({ ok: true, message: v }),
    (error) => ffmpeg.set({ ok: false, message: errText(error) }),
  )
  pollConvert()
  const o = () => convertOpts()
  const set = (patch: Partial<ReturnType<typeof convertOpts>>) =>
    convertOpts.update((x) => ({ ...x, ...patch }))
  const format = computed(() => FORMATS.find((f) => f.id === o().format) ?? FORMATS[0]!)
  const blocker = (): string | null => {
    if (o().toFolder && o().folder.trim() === '') {
      return t('meta.convertDialog.needFolder')
    }
    const f = ffmpeg()
    if (f === null || f === undefined) {
      return t('meta.convertDialog.checkingFfmpeg')
    }
    if (!f.ok) {
      return t('meta.convertDialog.missingFfmpeg', { msg: f.message })
    }
    return null
  }
  const busy = () => convertStatus().running
  const status = (): string | null => {
    const st = convertStatus()
    if (st.running) {
      return t('meta.convertDialog.converting', { done: st.done, total: st.total, name: st.name })
    }
    return st.result ?? blocker()
  }
  const preview = computed(() =>
    MetaTools.convertPreview(JSON.stringify(o()), props.paths.slice(0, PREVIEW_N)),
  )
  const run = () => {
    if (untracked(busy)) {
      return
    }
    if (untracked(blocker) !== null && untracked(blocker) !== undefined) {
      return
    }
    MetaTools.convertStart(props.paths, JSON.stringify(untracked(convertOpts)))
    convertStatus.set(MetaTools.convertStatus())
    pollConvert()
  }
  const pickFolder = async () => {
    const dir = await pickSystemFolder(t('meta.convertDialog.pickOutputDir'))
    if (dir !== null && dir !== undefined) {
      set({ folder: dir })
    }
  }
  return (
    <Modal onClose={props.onClose}>
      <DialogContent width={520}>
        <View
          style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
        >
          <DialogHeader title={t('meta.convertDialog.title')} />
          <IconButton
            name="close"
            size={16}
            label={t('common.close')}
            tint={mutedFg()}
            onPress={props.onClose}
          />
        </View>
        <View style={{ gap: 10 }}>
          <WrapRow label={t('meta.exportDialog.formatLabel')}>
            <Select
              current={format().label}
              label={t('meta.convertDialog.targetFormat')}
              width={190}
              options={FORMATS.map((f) => ({
                label: f.label,
                pick: () =>
                  convertOpts.update((x) => ({
                    ...x,
                    format: f.id,
                    bitrateKbps:
                      f.lossy && !f.bitrates.includes(x.bitrateKbps)
                        ? f.defaultBitrate
                        : x.bitrateKbps,
                  })),
              }))}
            />
          </WrapRow>
          <If
            when={format().lossy}
            else={
              <WrapRow label={t('meta.convertDialog.bitDepth')}>
                <Select
                  current={DEPTHS.find((d) => d.id === o().bitDepth)?.label ?? ''}
                  label={t('meta.convertDialog.bitDepth')}
                  width={140}
                  options={DEPTHS.map((d) => ({
                    label: d.label,
                    pick: () => set({ bitDepth: d.id }),
                  }))}
                />
              </WrapRow>
            }
          >
            <WrapRow label={t('meta.convertDialog.bitrate')}>
              <Select
                current={`${o().bitrateKbps} kbps`}
                label={t('meta.convertDialog.bitrate')}
                width={120}
                options={format().bitrates.map((k) => ({
                  label: `${k} kbps`,
                  pick: () => set({ bitrateKbps: k }),
                }))}
              />
            </WrapRow>
          </If>
          <WrapRow label={t('meta.exportDialog.location')}>
            <Select
              current={
                o().toFolder ? t('meta.convertDialog.toFolder') : t('meta.convertDialog.sameDir')
              }
              label={t('meta.convertDialog.outputLocation')}
              width={190}
              options={[
                { label: t('meta.convertDialog.sameDir'), pick: () => set({ toFolder: false }) },
                { label: t('meta.convertDialog.toFolder'), pick: () => set({ toFolder: true }) },
              ]}
            />
          </WrapRow>
          <If when={o().toFolder}>
            <WrapRow label={t('meta.exportDialog.folderLabel')}>
              <TextButton
                variant="outline"
                size="sm"
                label={t('meta.convertDialog.chooseFolder')}
                onPress={() => void pickFolder()}
              />
              <Text
                style={{
                  flex: 1,
                  minWidth: 0,
                  numberOfLines: 1,
                  fontSize: 12,
                  lineHeight: 12,
                  color: mutedFg(),
                }}
              >
                {o().folder === '' ? t('meta.convertDialog.notSelected') : o().folder}
              </Text>
            </WrapRow>
          </If>
          <WrapRow label={t('meta.convertDialog.options')}>
            <CheckWithLabel
              label={t('meta.convertDialog.copyTags')}
              checked={o().copyTags}
              onChange={(v) => set({ copyTags: v })}
            />
            <CheckWithLabel
              label={t('meta.convertDialog.overwriteExisting')}
              checked={o().overwrite}
              onChange={(v) => set({ overwrite: v })}
            />
          </WrapRow>
        </View>
        <View style={{ gap: 4 }}>
          <SectionTitle title={t('meta.exportDialog.preview')} />
          <PreviewList lines={preview()} />
        </View>
        <If when={status() !== null && status() !== undefined}>
          <Text style={{ fontSize: 12, color: mutedFg() }}>{status() ?? ''}</Text>
        </If>
        <DialogFooter>
          <TextButton
            variant="ghost"
            size="default"
            label={t('meta.exportDialog.done')}
            onPress={props.onClose}
          />
          <If when={busy()}>
            <TextButton
              variant="outline"
              size="default"
              label={t('meta.convertDialog.stopConvert')}
              onPress={() => MetaTools.convertCancel()}
            />
          </If>
          <TextButton
            variant="default"
            size="default"
            label={t('meta.convertDialog.startConvert', { count: m })}
            accessibilityLabel={t('meta.convertDialog.startConvertLabel')}
            disabled={busy() || (blocker() !== null && blocker() !== undefined)}
            onPress={run}
          />
        </DialogFooter>
      </DialogContent>
    </Modal>
  )
}
