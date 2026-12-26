import { appInfo, openUrl, View, Text, untracked, signal, computed } from 'nsh'
// Settings -> About sections (formerly ui-view-settings's about.rs): app info, app updates
// (check / download / install / restart via `nsh/updater`), update mirror, proxy server, welcome guide;
// and the "New Version Available" dialog shown when auto-check finds an update on startup.
import { t } from 'nsh/i18n'
import { Updater } from 'zeo-desktop'

import { Select } from '../../components/forms/Select'
import { SettingSection, PrefRow } from '../../components/forms/SettingSection'
import { TextButton } from '../../components/ui/Button'
import { TextInput } from '../../components/ui/TextInput'
import { useApp } from '../../hooks/useApp'
import { useDraft } from '../../hooks/useDraft'
import { useWindowUi } from '../../hooks/useWindowUi'
import { REPO } from '../../lib/project'
import { setConfig } from '../../stores/settings'
import { fg, mutedFg, likeRed } from '../../styles/theme'
import { updatesSupported } from '../updater/model'
import { ReleaseNotes } from '../updater/ReleaseNotes'
import { statusText } from '../updater/UpdateStatus'

/** "App Info": name, version, bundle id, homepage. */
export function AppSection() {
  const info = appInfo()
  return (
    <SettingSection
      title={t('settings.about.appTitle')}
      body={t('settings.about.appBody')}
      action={
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <TextButton
            variant="outline"
            size="sm"
            label={t('settings.about.changelog')}
            onPress={() => void openUrl(`${REPO}/releases`)}
          />
          <TextButton
            variant="outline"
            size="sm"
            label={t('settings.about.homepage')}
            onPress={() => void openUrl(REPO)}
          />
        </View>
      }
    >
      <View style={{ gap: 4 }}>
        <Text style={{ fontSize: 15, lineHeight: 15, fontWeight: '600', color: fg() }}>
          {`${info.name ?? 'ZeoPlayer'}  v${info.version ?? ''}`}
        </Text>
        <Text style={{ fontSize: 12, lineHeight: 12, color: mutedFg() }}>
          {t('settings.about.buildMeta', { version: info.version ?? '', id: info.id ?? '' })}
        </Text>
      </View>
    </SettingSection>
  )
}

/** "App Update" action button (varies with update state). */
function UpdateAction() {
  const { update, downloadAndInstall, restartToUpdate, checkUpdate } = useApp().update
  return (
    <Each of={[update().kind]}>
      {() => {
        const u = untracked(update)
        switch (u.kind) {
          case 'checking':
            return (
              <TextButton
                variant="outline"
                size="sm"
                label={t('settings.about.checkingBtn')}
                disabled
                onPress={() => {}}
              />
            )
          case 'downloading':
            return (
              <TextButton
                variant="outline"
                size="sm"
                label={
                  u.total !== null && u.total !== undefined && u.total > 0
                    ? t('settings.about.downloadingBtnPct', {
                        pct: (
                          ((update() as { received: number }).received / u.total) *
                          100
                        ).toFixed(0),
                      })
                    : t('settings.about.downloadingBtn')
                }
                disabled
                onPress={() => {}}
              />
            )
          case 'available':
            return u.canInstall ? (
              <TextButton
                variant="default"
                size="sm"
                label={t('settings.about.downloadInstall')}
                onPress={downloadAndInstall}
              />
            ) : (
              <TextButton
                variant="outline"
                size="sm"
                label={t('settings.about.openReleasePage')}
                onPress={() => void openUrl(u.url)}
              />
            )
          case 'ready':
            return (
              <TextButton
                variant="default"
                size="sm"
                label={t('settings.about.restartUpdate')}
                onPress={restartToUpdate}
              />
            )
          default:
            return (
              <TextButton
                variant="outline"
                size="sm"
                label={t('settings.about.checkUpdate')}
                onPress={() => checkUpdate()}
              />
            )
        }
      }}
    </Each>
  )
}

/** "App Update": status, release notes, auto-check toggle, update URL. */
export function UpdateSection() {
  const app = useApp()
  const { update } = app.update
  const { config } = app.settings
  const supported = updatesSupported()
  const notes = computed(() => {
    const state = update()
    return state.kind === 'available' ? state.notes?.trim() : undefined
  })
  return (
    <SettingSection
      title={t('settings.about.updateTitle')}
      body={t('settings.about.updateBody')}
      action={supported ? <UpdateAction /> : undefined}
    >
      <If
        when={supported}
        else={
          <Text style={{ fontSize: 13, color: mutedFg() }}>{t('settings.about.devNotice')}</Text>
        }
      >
        <>
          <Text class="tabular-nums" style={{ fontSize: 13, lineHeight: 13, color: mutedFg() }}>
            {statusText(update())}
          </Text>
          <If when={notes()}>{(markdown) => <ReleaseNotes markdown={markdown()} />}</If>
          <PrefRow
            title={t('settings.about.autoCheckTitle')}
            desc={t('settings.about.autoCheckDesc')}
            checked={config().auto_check_updates}
            onChange={(v) => setConfig('auto_check_updates', v)}
          />
        </>
      </If>
      <MirrorBlock />
    </SettingSection>
  )
}

/** Custom update URL (full GitHub mirror prefix); live preview of the resolved URL below. */
function MirrorBlock() {
  const { config } = useApp().settings
  const current = () => config().update_mirror ?? ''
  const draft = useDraft(current)
  const error = signal<string | null>(null)
  const commit = () => {
    const raw = untracked(draft)
    try {
      const norm = Updater.validateMirror(raw)
      error.set(null)
      const normalized = norm ?? ''
      if (normalized !== raw) {
        draft.set(normalized)
      }
      if (normalized !== untracked(current)) {
        setConfig('update_mirror', norm)
      }
    } catch (error_) {
      error.set(String(error_ instanceof Error ? error_.message : error_))
    }
  }
  const reset = () => {
    error.set(null)
    draft.set('')
    if (untracked(current) !== '') {
      setConfig('update_mirror', null)
    }
  }
  const preview = computed(() => Updater.mirrorPreview(draft()))
  return (
    <View style={{ gap: 8 }}>
      <View style={{ gap: 4 }}>
        <Text style={{ fontSize: 14, lineHeight: 14, fontWeight: '500', color: fg() }}>
          {t('settings.about.mirrorTitle')}
        </Text>
        <Text style={{ fontSize: 12, color: mutedFg() }}>{t('settings.about.mirrorDesc')}</Text>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <TextInput
          small
          accessibilityLabel={t('settings.about.mirrorLabel')}
          placeholder="https://github.com"
          value={draft()}
          style={{ flex: 1, minWidth: 200 }}
          onChange={(e) => {
            draft.set(e.value)
            if (untracked(error) !== null && untracked(error) !== undefined) {
              error.set(null)
            }
          }}
          onSubmit={commit}
          onBlur={commit}
        />
        <TextButton
          variant="outline"
          size="sm"
          label={t('settings.about.mirrorReset')}
          disabled={draft().trim() === '' && current() === ''}
          onPress={reset}
        />
      </View>
      <If
        when={error() !== null && error() !== undefined}
        else={
          <If when={preview() !== null && preview() !== undefined}>
            <Text style={{ numberOfLines: 1, fontSize: 12, lineHeight: 12, color: mutedFg() }}>
              {t('settings.about.mirrorExample', { url: preview() ?? '' })}
            </Text>
          </If>
        }
      >
        <Text style={{ fontSize: 12, lineHeight: 12, color: likeRed() }}>{error() ?? ''}</Text>
      </If>
    </View>
  )
}

const PROXY_MODES: Array<[string, () => string]> = [
  ['system', () => t('settings.about.proxySystem')],
  ['custom', () => t('settings.about.proxyCustom')],
  ['direct', () => t('settings.about.proxyDirect')],
]

/** Proxy server: used only for app updates — system proxy / custom / direct. */
export function ProxySection() {
  const { config } = useApp().settings
  const proxy = () => config().proxy
  const draft = useDraft(() => proxy().url ?? '')
  const error = signal<string | null>(null)
  // System proxy probe: undefined = detecting.
  const detected = signal<string | null | undefined>(undefined)
  const detect = () => {
    detected.set(undefined)
    void Updater.detectSystemProxy().then((r) => detected.set(r))
  }
  detect()
  const commitUrl = () => {
    const raw = untracked(draft)
    const t = raw.trim()
    if (t === '') {
      error.set(null)
      if (raw !== '') {
        draft.set('')
      }
      if ((untracked(proxy).url ?? '') !== '') {
        setConfig('proxy', { mode: 'custom', url: '' })
      }
      return
    }
    try {
      const normalized = Updater.validateProxy(t)
      error.set(null)
      if (normalized !== raw) {
        draft.set(normalized)
      }
      if (normalized !== (untracked(proxy).url ?? '') || untracked(proxy).mode !== 'custom') {
        setConfig('proxy', { mode: 'custom', url: normalized })
      }
    } catch (error_) {
      error.set(String(error_ instanceof Error ? error_.message : error_))
    }
  }
  return (
    <SettingSection
      title={t('settings.about.proxyTitle')}
      body={t('settings.about.proxyBody')}
      action={
        <Select
          current={(PROXY_MODES.find(([m]) => m === proxy().mode)?.[1] ?? PROXY_MODES[0]![1])()}
          label={t('settings.about.proxyModeLabel')}
          width={120}
          options={PROXY_MODES.map(([mode, label]) => ({
            label: label(),
            pick: () => {
              error.set(null)
              const cfg = untracked(proxy)
              if (cfg.mode !== mode) {
                setConfig('proxy', { ...cfg, mode })
                if (mode === 'system') {
                  detect()
                }
              }
            },
          }))}
        />
      }
    >
      <Each of={[proxy().mode]}>
        {(mode) =>
          mode() === 'system' ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 12, color: mutedFg() }}>
                  {detected() === undefined
                    ? t('settings.about.proxyDetecting')
                    : detected() !== null && detected() !== undefined
                      ? t('settings.about.proxyDetected', { url: detected() ?? '' })
                      : t('settings.about.proxyNone')}
                </Text>
              </View>
              <TextButton
                variant="outline"
                size="sm"
                label={t('settings.about.proxyRedetect')}
                onPress={detect}
              />
            </View>
          ) : mode() === 'custom' ? (
            <View style={{ gap: 6 }}>
              <TextInput
                small
                accessibilityLabel={t('settings.about.proxyUrlLabel')}
                placeholder={t('settings.about.proxyPlaceholder')}
                value={draft()}
                style={{ width: '100%' }}
                onChange={(e) => {
                  draft.set(e.value)
                  if (untracked(error) !== null && untracked(error) !== undefined) {
                    error.set(null)
                  }
                }}
                onSubmit={commitUrl}
                onBlur={commitUrl}
              />
              <If
                when={error() !== null && error() !== undefined}
                else={
                  <Text style={{ fontSize: 12, color: mutedFg() }}>
                    {t('settings.about.proxyUrlHint')}
                  </Text>
                }
              >
                <Text style={{ fontSize: 12, lineHeight: 12, color: likeRed() }}>
                  {error() ?? ''}
                </Text>
              </If>
            </View>
          ) : (
            <Text style={{ fontSize: 12, color: mutedFg() }}>
              {t('settings.about.proxyDirectDesc')}
            </Text>
          )
        }
      </Each>
    </SettingSection>
  )
}

/** "Welcome Guide": closes Settings and reopens the first-launch onboarding page. */
export function WelcomeSection() {
  const { setSettingsOpen, openWelcome } = useWindowUi()
  return (
    <SettingSection
      title={t('settings.about.welcomeTitle')}
      body={t('settings.about.welcomeBody')}
      action={
        <TextButton
          variant="outline"
          size="sm"
          label={t('settings.about.welcomeBtn')}
          onPress={() => {
            setSettingsOpen(false)
            openWelcome()
          }}
        />
      }
    />
  )
}
