import { signal, linkedSignal, computed, effect, untracked, View, Text, Scroll } from 'nsh'
import { t } from 'nsh/i18n'
import { MetaTools } from 'zeo-core'

import { IconButton, TextButton, RADIUS_MD } from '../../../components/ui/Button'
import { Modal, DialogContent, DialogHeader, DialogFooter } from '../../../components/ui/Dialog'
import { TextInput } from '../../../components/ui/TextInput'
import { destructive, mutedFg, hover, fg, faint } from '../../../styles/theme'
import { useMetadataWorkspace } from '../tableState'
import { formatRenameError, SectionTitle, PreviewList } from '../widgets'

import { PREVIEW_N, briefOf } from './shared'

// --- Rename template ------------------------------------------------------------

/** Common template presets: clicking replaces the current template. */
const RENAME_PRESETS = [
  '{track:02d} - {title}',
  '{artist} - {title}',
  '{title}',
  '{album} - {track:02d} - {title}',
  '{artist} - {album} - {title}',
]

/** Placeholder quick reference: clicking appends to the end of the template. */
const PLACEHOLDERS: Array<
  [
    string,
    (
      | 'title'
      | 'artist'
      | 'album'
      | 'album_artist'
      | 'genre'
      | 'year'
      | 'track_number'
      | 'track_total'
      | 'disc_number'
      | 'discs_total'
      | 'composer'
      | 'conductor'
      | 'lyricist'
      | 'publisher'
      | 'origFilename'
    ),
  ]
> = [
  ['{title}', 'title'],
  ['{artist}', 'artist'],
  ['{album}', 'album'],
  ['{album_artist}', 'album_artist'],
  ['{genre}', 'genre'],
  ['{year}', 'year'],
  ['{track}', 'track_number'],
  ['{track_total}', 'track_total'],
  ['{disc}', 'disc_number'],
  ['{disc_total}', 'discs_total'],
  ['{composer}', 'composer'],
  ['{conductor}', 'conductor'],
  ['{lyricist}', 'lyricist'],
  ['{publisher}', 'publisher'],
  ['{filename}', 'origFilename'],
]

/** Batch rename dialog: template + presets + placeholder reference + preview for the first
 * few tracks; "Rename N" executes directly (N counts only tracks that will actually be
 * renamed; skipped tracks are explained below the preview). */
export function RenameDialog(props: { paths: Array<string>; onClose: () => void }) {
  const { moveSelected } = useMetadataWorkspace()
  const m = props.paths.length
  const tpl = signal('')
  const error = computed(() => MetaTools.templateError(tpl()))
  const applying = signal(false)
  const note = signal<string | null>(null)
  // Rename plan for the current template (computed in background to check target collisions). `null` = computing.
  const plan = linkedSignal<{ count: number; skipped: string | null } | null>(() => {
    tpl()
    return null
  })
  let generation = 0
  effect(() => {
    const template = tpl()
    const current = ++generation
    void MetaTools.renamePlan(template, props.paths).then((r) => {
      if (generation !== current) {
        return
      }
      if (r.error !== null && r.error !== undefined) {
        plan.set(null)
        return
      }
      const skipped =
        r.skippedTotal > 0
          ? t('meta.renameDialog.skippedSummary', {
              total: r.skippedTotal,
              reasons: r.skippedReasons
                .map((sr) =>
                  t('meta.renameDialog.skippedReasonCount', {
                    reason: formatRenameError(sr.reason),
                    count: sr.count,
                  }),
                )
                .join(t('common.listSep')),
            })
          : null
      plan.set({ count: r.count, skipped })
    })
  })
  const preview = computed(() => MetaTools.renamePreview(tpl(), props.paths.slice(0, PREVIEW_N), m))
  const apply = () => {
    applying.set(true)
    note.set(null)
    void MetaTools.renameApply(untracked(tpl), props.paths).then((r) => {
      applying.set(false)
      moveSelected(r.moved)
      if (r.failures.length === 0) {
        props.onClose()
      } else {
        note.set(
          t('meta.renameDialog.failures', {
            count: r.failures.length,
            brief: briefOf(r.failures),
          }),
        )
      }
    })
  }
  const caption = (label: string) => <SectionTitle title={label} />
  return (
    <Modal onClose={props.onClose}>
      <DialogContent width={520}>
        <View
          style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
        >
          <DialogHeader title={t('meta.renameDialog.title')} />
          <IconButton
            name="close"
            size={16}
            label={t('meta.renameDialog.close')}
            tint={mutedFg()}
            onPress={props.onClose}
          />
        </View>
        <View style={{ gap: 6 }}>
          <TextInput
            accessibilityLabel={t('meta.renameDialog.templateLabel')}
            placeholder="{track:02d} - {title}"
            value={tpl()}
            onChange={(e) => tpl.set(e.value)}
          />
          <If when={error() !== null && error() !== undefined}>
            <Text style={{ fontSize: 12, lineHeight: 16, color: destructive() }}>
              {error() !== null && error() !== undefined ? formatRenameError(error()!) : ''}
            </Text>
          </If>
          <PreviewList lines={preview()} />
          <If when={(plan()?.skipped ?? null) !== null && (plan()?.skipped ?? null) !== undefined}>
            <Text style={{ fontSize: 12, lineHeight: 16, color: mutedFg() }}>
              {plan()?.skipped ?? ''}
            </Text>
          </If>
        </View>
        <View style={{ gap: 8 }}>
          {caption(t('meta.renameDialog.presets'))}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            <Each of={RENAME_PRESETS}>
              {(p) => (
                <TextButton variant="outline" size="xs" label={p()} onPress={() => tpl.set(p())} />
              )}
            </Each>
          </View>
        </View>
        <View style={{ gap: 6 }}>
          {caption(t('meta.renameDialog.placeholders'))}
          <Scroll style={{ maxHeight: 188 }}>
            <View>
              <Each of={PLACEHOLDERS}>
                {(item) => {
                  const [token, field] = item()
                  const name =
                    field === 'origFilename'
                      ? t('meta.renameDialog.origFilename')
                      : t(`meta.fields.${field}`)
                  return (
                    <View
                      role="button"
                      accessibilityLabel={t('meta.renameDialog.insertToken', { token })}
                      onPress={() => tpl.update((t) => t + token)}
                      hoverStyle={{ backgroundColor: hover() }}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 8,
                        height: 28,
                        paddingHorizontal: 8,
                        borderRadius: RADIUS_MD,
                        cursor: 'pointer',
                      }}
                    >
                      <Text style={{ width: 120, fontSize: 12, lineHeight: 12, color: fg() }}>
                        {token}
                      </Text>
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
                        {name}
                      </Text>
                    </View>
                  )
                }}
              </Each>
            </View>
          </Scroll>
          <Text style={{ fontSize: 11, color: faint() }}>{t('meta.renameDialog.hint')}</Text>
        </View>
        <If when={note() !== null && note() !== undefined}>
          <Text style={{ numberOfLines: 2, fontSize: 12, color: mutedFg() }}>{note() ?? ''}</Text>
        </If>
        <DialogFooter>
          <TextButton
            variant="ghost"
            size="default"
            label={t('meta.renameDialog.clearTemplate')}
            onPress={() => tpl.set('')}
          />
          <TextButton
            variant="default"
            size="default"
            label={
              plan() !== null && plan() !== undefined
                ? t('meta.renameDialog.renameBtn', { count: plan()!.count })
                : t('meta.renameDialog.renameEmpty')
            }
            accessibilityLabel={t('meta.renameDialog.runLabel')}
            disabled={
              tpl().trim() === '' ||
              (error() !== null && error() !== undefined) ||
              (plan()?.count ?? 0) === 0 ||
              applying()
            }
            onPress={apply}
          />
        </DialogFooter>
      </DialogContent>
    </Modal>
  )
}
