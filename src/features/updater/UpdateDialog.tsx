import { appInfo, cleanup, Image, openUrl, Scroll, Text, View } from 'nsh'
import { Progress } from 'nsh/base'
import { t } from 'nsh/i18n'

import logo from '../../../resources/icon.svg'
import { TextButton } from '../../components/ui/Button'
import { Modal, DialogContent, DialogHeader, DialogFooter } from '../../components/ui/Dialog'
import { useApp } from '../../hooks/useApp'
import { useWindowUi } from '../../hooks/useWindowUi'
import { REPO } from '../../lib/project'
import { bg, border, fg, muted, mutedFg, likeRed } from '../../styles/theme'

import { ReleaseNotes } from './ReleaseNotes'
import { actionLabel, ProgressBar, statusText } from './UpdateStatus'

/** Keep the release notes mounted, including their scroll position, while the task advances. */
export function UpdateDialog() {
  const { update: u, player } = useApp()
  const current = `v${appInfo().version ?? ''}`
  const title = () => {
    switch (u.phase()) {
      case 'available':
        return t('settings.about.newVersionTitle')
      case 'downloading':
        return t('settings.about.dlTitle')
      case 'ready':
        return t('settings.about.readyTitle')
      default:
        return statusText(u)
    }
  }
  const busy = () => ['checking', 'scheduling', 'installing'].includes(u.phase())
  return (
    <Modal onClose={u.close}>
      <DialogContent width={520}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          <Image src={logo} style={{ width: 48, height: 48 }} />
          <View style={{ flex: 1 }}>
            <DialogHeader
              title={title()}
              description={
                u.info() ? `${current} → v${u.info()?.version}` : `Zeo Player ${current}`
              }
            />
          </View>
        </View>
        <If when={u.info()?.notes?.trim()}>
          {(notes) => (
            <View style={{ height: 224, padding: 12, borderRadius: 8, backgroundColor: muted() }}>
              <Scroll style={{ flex: 1 }}>
                <ReleaseNotes markdown={notes()} />
              </Scroll>
            </View>
          )}
        </If>
        <View style={{ minHeight: u.info() ? 44 : 0, justifyContent: 'center', gap: 4 }}>
          <If when={busy()}>
            <Progress indeterminate accessibilityLabel={title()} />
          </If>
          <If when={u.phase() === 'available'}>
            <Text style={{ fontSize: 13, color: mutedFg() }}>
              {u.info()?.canInstall
                ? t('settings.about.downloadHint')
                : t('settings.about.manualHint')}
            </Text>
          </If>
          <If when={u.phase() === 'downloading'}>
            <ProgressBar received={u.progress().received} total={u.progress().total} />
          </If>
          <If when={u.phase() === 'ready' || u.phase() === 'scheduled'}>
            <Text style={{ fontSize: 13, color: fg() }}>
              {u.phase() === 'ready' ? t('settings.about.verified') : t('settings.about.quitHint')}
            </Text>
            <If when={player.shownPlaying()}>
              <Text style={{ fontSize: 13, color: mutedFg() }}>
                {t('settings.about.playbackWarning')}
              </Text>
            </If>
          </If>
          <If when={u.error()}>
            {(error) => (
              <Scroll style={{ maxHeight: 90 }}>
                <Text style={{ fontSize: 13, color: likeRed() }}>{error().message}</Text>
              </Scroll>
            )}
          </If>
          <If when={u.error() && u.scheduled()}>
            <Text style={{ fontSize: 13, color: mutedFg() }}>
              {t('settings.about.scheduled', { version: u.info()?.version ?? '' })}
            </Text>
          </If>
        </View>
        <UpdateActions />
      </DialogContent>
    </Modal>
  )
}

function UpdateActions() {
  const { update: u } = useApp()
  const ui = useWindowUi()
  const manual = () => void openUrl(u.info()?.url || `${REPO}/releases`)
  const network = () => {
    u.close()
    ui.openSettings('about')
  }
  const button = (
    label: string,
    onPress: () => void,
    variant: 'default' | 'outline' | 'ghost' = 'default',
  ) => <TextButton variant={variant} size="default" label={label} onPress={onPress} />
  return (
    <DialogFooter>
      <Each of={[u.phase()]}>
        {(phase) => {
          switch (phase()) {
            case 'checking':
              return button(t('common.cancel'), u.close, 'outline')
            case 'current':
              return (
                <>
                  {button(
                    t('settings.about.changelog'),
                    () => void openUrl(`${REPO}/releases`),
                    'ghost',
                  )}
                  <View style={{ flex: 1 }} />
                  {button(t('settings.about.done'), u.close)}
                </>
              )
            case 'available':
              return (
                <>
                  {button(t('settings.about.skip'), u.skip, 'ghost')}
                  <View style={{ flex: 1 }} />
                  {button(t('settings.about.laterBtn'), u.close, 'outline')}
                  {u.info()?.canInstall
                    ? button(t('settings.about.download'), u.download)
                    : button(t('settings.about.openReleasePage'), manual)}
                </>
              )
            case 'downloading':
              return (
                <>
                  {button(t('settings.about.cancelDownload'), u.cancelDownload, 'outline')}
                  {button(t('settings.about.dlBackground'), u.close)}
                </>
              )
            case 'ready':
            case 'scheduled':
              return (
                <>
                  {phase() === 'ready'
                    ? button(t('settings.about.installOnQuit'), u.schedule, 'outline')
                    : button(t('settings.about.done'), u.close, 'outline')}
                  {button(t('settings.about.restartUpdate'), u.restart)}
                </>
              )
            case 'error': {
              const operation = u.error()?.operation
              const retry =
                operation === 'checking'
                  ? t('settings.about.recheck')
                  : operation === 'downloading'
                    ? t('settings.about.retryDownload')
                    : operation === 'scheduling'
                      ? t('settings.about.retrySchedule')
                      : t('settings.about.retryInstall')
              return (
                <>
                  {operation === 'checking'
                    ? button(t('settings.about.networkSettings'), network, 'ghost')
                    : button(t('settings.about.manualDownload'), manual, 'ghost')}
                  <View style={{ flex: 1 }} />
                  {button(t('common.close'), u.close, 'outline')}
                  {button(retry, u.retry)}
                </>
              )
            }
            default:
              return button(t('common.close'), u.close, 'outline')
          }
        }}
      </Each>
    </DialogFooter>
  )
}

/** A background download never forces a modal over playback. */
export function UpdateNotice() {
  const { update: u } = useApp()
  const timer = setTimeout(() => u.notice.set(false), 6500)
  cleanup(() => clearTimeout(timer))
  return (
    <View
      class="shadow-lg"
      style={{
        position: 'absolute',
        right: 24,
        bottom: 100,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 16,
        padding: 12,
        borderWidth: 1,
        borderColor: border(),
        backgroundColor: bg(),
        borderRadius: 12,
      }}
    >
      <Text style={{ fontSize: 14, lineHeight: 14, color: fg() }}>{statusText(u)}</Text>
      <TextButton size="sm" variant="outline" label={actionLabel(u.phase())} onPress={u.open} />
    </View>
  )
}
