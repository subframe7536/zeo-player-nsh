import { untracked, View, Text, appInfo, Scroll, openUrl } from 'nsh'
import { t } from 'nsh/i18n'

import { TextButton } from '../../components/ui/Button'
import { Modal, DialogContent, DialogHeader, DialogFooter } from '../../components/ui/Dialog'
import { Switch } from '../../components/ui/Switch'
import { useApp } from '../../hooks/useApp'
import { setConfig } from '../../stores/settings'
import { mutedFg, muted, fg } from '../../styles/theme'

import { ReleaseNotes } from './ReleaseNotes'
import { ProgressBar, statusText } from './UpdateStatus'

/** "New Version Available" dialog: shown when startup auto-check finds an update; dismissing stops prompting, while About can continue. */
export function UpdateDialog() {
  const app = useApp()
  const { updatePrompt, update, downloadAndInstall, restartToUpdate, checkUpdate } = app.update
  const { config } = app.settings
  const close = () => updatePrompt.set(false)
  const btn = (label: string, primaryBtn: boolean, onPress: () => void) => (
    <TextButton
      variant={primaryBtn ? 'default' : 'outline'}
      size="default"
      label={label}
      onPress={onPress}
    />
  )
  return (
    <Modal onClose={close}>
      <DialogContent width={460}>
        <Each of={[update().kind]}>
          {() => {
            const u = untracked(update)
            switch (u.kind) {
              case 'available':
                return (
                  <View style={{ gap: 16 }}>
                    <DialogHeader title={t('settings.about.newVersionTitle')} />
                    <Text style={{ fontSize: 13, lineHeight: 13, color: mutedFg() }}>
                      {`v${appInfo().version ?? ''} → v${u.version}`}
                    </Text>
                    <If when={u.notes !== null && u.notes !== undefined && u.notes.trim() !== ''}>
                      <View
                        style={{
                          maxHeight: 180,
                          padding: 12,
                          borderRadius: 8,
                          backgroundColor: muted(),
                        }}
                      >
                        <Scroll>
                          <ReleaseNotes markdown={u.notes ?? ''} />
                        </Scroll>
                      </View>
                    </If>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                      <View style={{ flex: 1, gap: 4 }}>
                        <Text
                          style={{ fontSize: 14, lineHeight: 14, fontWeight: '500', color: fg() }}
                        >
                          {t('settings.about.autoCheckTitle')}
                        </Text>
                        <Text style={{ fontSize: 12, lineHeight: 12, color: mutedFg() }}>
                          {t('settings.about.autoCheckDialogDesc')}
                        </Text>
                      </View>
                      <Switch
                        checked={config().auto_check_updates}
                        label={t('settings.about.autoCheckTitle')}
                        onChange={(v) => setConfig('auto_check_updates', v)}
                      />
                    </View>
                    <DialogFooter>
                      {btn(t('settings.about.laterBtn'), false, close)}
                      <If
                        when={u.canInstall}
                        else={btn(t('settings.about.openReleasePage'), true, () => {
                          void openUrl(u.url)
                          close()
                        })}
                      >
                        {btn(t('settings.about.downloadInstall'), true, downloadAndInstall)}
                      </If>
                    </DialogFooter>
                  </View>
                )
              case 'downloading':
                return (
                  <View style={{ gap: 16 }}>
                    <DialogHeader title={t('settings.about.dlTitle')} />
                    <ProgressBar
                      received={(update() as { received: number }).received}
                      total={(update() as { total: number | null }).total}
                    />
                    <DialogFooter>
                      {btn(t('settings.about.dlBackground'), false, close)}
                    </DialogFooter>
                  </View>
                )
              case 'ready':
                return (
                  <View style={{ gap: 16 }}>
                    <DialogHeader title={t('settings.about.readyTitle')} />
                    <Text style={{ fontSize: 13, lineHeight: 13, color: mutedFg() }}>
                      {t('settings.about.ready', { version: u.version })}
                    </Text>
                    <DialogFooter>
                      {btn(t('settings.about.restartLater'), false, close)}
                      {btn(t('settings.about.restartUpdate'), true, restartToUpdate)}
                    </DialogFooter>
                  </View>
                )
              case 'error':
                return (
                  <View style={{ gap: 16 }}>
                    <DialogHeader title={t('settings.about.failedTitle')} />
                    <Text style={{ fontSize: 13, lineHeight: 13, color: mutedFg() }}>
                      {u.message}
                    </Text>
                    <DialogFooter>
                      {btn(t('common.close'), false, close)}
                      {btn(t('settings.about.recheck'), true, () => checkUpdate())}
                    </DialogFooter>
                  </View>
                )
              default:
                return (
                  <View style={{ gap: 16 }}>
                    <DialogHeader title={t('settings.about.updateTitle')} />
                    <Text style={{ fontSize: 13, lineHeight: 13, color: mutedFg() }}>
                      {statusText(u)}
                    </Text>
                    <DialogFooter>{btn(t('common.close'), false, close)}</DialogFooter>
                  </View>
                )
            }
          }}
        </Each>
      </DialogContent>
    </Modal>
  )
}
