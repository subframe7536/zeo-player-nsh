// Export lyrics / cover dialog (formerly panel/batch_export.rs in ui-view-metadata):
// destination (same folder & name / another folder + filename template), format options,
// overwrite toggle, live preview, and run result. Exporting does not modify tags.
// Options persist for the lifetime of the batch panel (preserved across dialog close/reopen).
import { computed, signal, Text, untracked, View } from 'nsh'
import type { Signal } from 'nsh'
import { t } from 'nsh/i18n'
import { MetaTools } from 'zeo-native'

import { TextButton } from '../../ui/components/Button'
import { DialogContent, DialogFooter, DialogHeader, Modal, Select } from '../../ui/components/Form'
import { TextInput } from '../../ui/components/TextInput'
import { mutedFg } from '../../ui/theme'

import { CheckWithLabel, formatRenameError, PreviewList, SectionTitle, WrapRow } from './widgets'

function formatExportError(raw: string): string {
  if (raw === 'select_folder') {
    return t('meta.renameErr.selectFolder')
  }
  if (raw === 'empty_template') {
    return t('meta.renameErr.emptyTemplateExport')
  }
  return formatRenameError(raw)
}

function formatExportResult(r: Awaited<ReturnType<typeof MetaTools.exportRun>>): string {
  if (r.error !== null && r.error !== undefined) {
    return formatExportError(r.error)
  }
  const noun = r.lyrics ? t('meta.exportDialog.lyricsNoun') : t('meta.exportDialog.coversNoun')
  const parts = [t('meta.exportDialog.exported', { count: r.written })]
  if (r.skipped > 0) {
    parts.push(t('meta.exportDialog.skippedExisting', { count: r.skipped }))
  }
  if (r.noData > 0) {
    parts.push(t('meta.exportDialog.noEmbedded', { count: r.noData, noun }))
  }
  if (r.failed.length > 0) {
    parts.push(
      t('meta.exportDialog.failed', {
        count: r.failed.length,
        detail: r.failed.slice(0, 2).join(t('common.listSep')),
      }),
    )
  }
  return parts.join(t('common.enumSep'))
}

function coverFormatLabel(f: { id: string; label: string }): string {
  if (f.id === 'original') {
    return t('meta.exportDialog.coverOriginal')
  }
  if (f.id === 'webp') {
    return t('meta.exportDialog.coverWebp')
  }
  return f.label
}

export type ExportWhat = 'lyrics' | 'cover'

interface ExportOpts {
  toFolder: boolean
  folder: string
  template: string
  overwrite: boolean
  txt: boolean
  stripTimestamps: boolean
  removeBlankLines: boolean
  coverFormat: string
}

const defaults = (): ExportOpts => ({
  toFolder: false,
  folder: '',
  template: '{artist} - {title}',
  overwrite: false,
  txt: false,
  stripTimestamps: false,
  removeBlankLines: false,
  coverFormat: 'original',
})

/** One options state per export kind (persists for the page lifetime). */
const OPTS: Record<ExportWhat, Signal<ExportOpts>> = {
  lyrics: signal<ExportOpts>(defaults()),
  cover: signal<ExportOpts>(defaults()),
}

const titleOf = (w: ExportWhat) =>
  t(w === 'lyrics' ? 'meta.exportDialog.lyricsTitle' : 'meta.exportDialog.coverTitle')
const descOf = (w: ExportWhat) =>
  t(w === 'lyrics' ? 'meta.exportDialog.lyricsDesc' : 'meta.exportDialog.coverDesc')
/** Cover output formats; ids must match the Rust `CoverFormat` parsing. */
const COVER_FORMATS = [
  { id: 'original', label: 'Keep original' },
  { id: 'jpeg', label: 'JPEG' },
  { id: 'png', label: 'PNG' },
  { id: 'webp', label: 'WebP (Lossless)' },
]

export function ExportDialog(props: {
  what: ExportWhat
  paths: Array<string>
  onClose: () => void
}) {
  const what = props.what
  const opts = OPTS[what]
  const running = signal(false)
  const result = signal<string | null>(null)
  const sample = props.paths.slice(0, 3)
  const firstLyrics = signal<string | null>(null)
  if (what === 'lyrics' && sample[0] !== null && sample[0] !== undefined) {
    void MetaTools.readLyrics(sample[0]).then((l) => firstLyrics.set(l))
  }
  const json = computed(() => JSON.stringify({ what, ...opts() }))
  const preview = computed(() => MetaTools.exportPreview(json(), sample, firstLyrics()))
  const set = (patch: Partial<ExportOpts>) => opts.update((o) => ({ ...o, ...patch }))
  const pickFolder = async () => {
    const dir = await MetaTools.pickDir(t('meta.exportDialog.pickFolderTitle'))
    if (dir !== null && dir !== undefined) {
      set({ folder: dir })
    }
  }
  const run = () => {
    if (untracked(running)) {
      return
    }
    const err = MetaTools.exportError(untracked(json))
    if (err !== null && err !== undefined) {
      result.set(formatExportError(err))
      return
    }
    running.set(true)
    result.set(null)
    void MetaTools.exportRun(untracked(json), props.paths).then((res) => {
      running.set(false)
      result.set(formatExportResult(res))
    })
  }
  return (
    <Modal onClose={props.onClose}>
      <DialogContent width={520}>
        <DialogHeader title={titleOf(what)} description={descOf(what)} />
        <View style={{ gap: 10 }}>
          <WrapRow label={t('meta.exportDialog.location')}>
            <Select
              current={
                opts().toFolder ? t('meta.exportDialog.toFolder') : t('meta.exportDialog.sameDir')
              }
              label={t('meta.exportDialog.locationLabel')}
              width={190}
              options={[
                { label: t('meta.exportDialog.sameDir'), pick: () => set({ toFolder: false }) },
                { label: t('meta.exportDialog.toFolder'), pick: () => set({ toFolder: true }) },
              ]}
            />
          </WrapRow>
          <If when={opts().toFolder}>
            <View style={{ gap: 10 }}>
              <WrapRow label={t('meta.exportDialog.folderLabel')}>
                <TextButton
                  variant="outline"
                  size="sm"
                  label={t('meta.exportDialog.pickFolder')}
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
                  {opts().folder === '' ? t('meta.exportDialog.notSelected') : opts().folder}
                </Text>
              </WrapRow>
              <WrapRow label={t('meta.exportDialog.filenameLabel')}>
                <TextInput
                  small
                  accessibilityLabel={t('meta.exportDialog.templateLabel')}
                  placeholder="{artist} - {title}"
                  value={opts().template}
                  style={{ flex: 1, minWidth: 160 }}
                  onChange={(e) => set({ template: e.value })}
                />
              </WrapRow>
            </View>
          </If>
          <If
            when={what === 'lyrics'}
            else={
              <WrapRow label={t('meta.exportDialog.imageFormatLabel')}>
                <Select
                  current={(() => {
                    const found = COVER_FORMATS.find((f) => f.id === opts().coverFormat)
                    return found ? coverFormatLabel(found) : ''
                  })()}
                  label={t('meta.exportDialog.coverFormatLabel')}
                  width={150}
                  options={COVER_FORMATS.map((f) => ({
                    label: coverFormatLabel(f),
                    pick: () => set({ coverFormat: f.id }),
                  }))}
                />
              </WrapRow>
            }
          >
            <>
              <WrapRow label={t('meta.exportDialog.formatLabel')}>
                <Select
                  current={opts().txt ? 'TXT' : 'LRC'}
                  label={t('meta.exportDialog.lyricsFormatLabel')}
                  width={96}
                  options={[
                    { label: 'LRC', pick: () => set({ txt: false }) },
                    { label: 'TXT', pick: () => set({ txt: true }) },
                  ]}
                />
              </WrapRow>
              <WrapRow label={t('meta.exportDialog.cleanupLabel')}>
                <CheckWithLabel
                  label={t('meta.exportDialog.stripTimestamps')}
                  checked={opts().stripTimestamps}
                  // LRC makes no sense once timestamps are stripped; switch to TXT as well.
                  onChange={(v) =>
                    opts.update((o) => ({ ...o, stripTimestamps: v, txt: o.txt || v }))
                  }
                />
                <CheckWithLabel
                  label={t('meta.exportDialog.stripBlankLines')}
                  checked={opts().removeBlankLines}
                  onChange={(v) => set({ removeBlankLines: v })}
                />
              </WrapRow>
            </>
          </If>
          <WrapRow label={t('meta.exportDialog.existingLabel')}>
            <CheckWithLabel
              label={t('meta.exportDialog.overwrite')}
              checked={opts().overwrite}
              onChange={(v) => set({ overwrite: v })}
            />
          </WrapRow>
        </View>
        <View style={{ gap: 4 }}>
          <SectionTitle title={t('meta.exportDialog.preview')} />
          <PreviewList lines={preview()} />
        </View>
        <If when={result() !== null && result() !== undefined}>
          <Text style={{ fontSize: 12, color: mutedFg() }}>{result() ?? ''}</Text>
        </If>
        <DialogFooter>
          <TextButton
            variant="ghost"
            size="default"
            label={t('meta.exportDialog.done')}
            onPress={props.onClose}
          />
          <TextButton
            variant="default"
            size="default"
            label={t('meta.exportDialog.exportBtn', { count: props.paths.length })}
            accessibilityLabel={t('meta.exportDialog.startLabel', { title: titleOf(what) })}
            disabled={running()}
            onPress={run}
          />
        </DialogFooter>
      </DialogContent>
    </Modal>
  )
}
