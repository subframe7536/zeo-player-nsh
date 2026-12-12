// Settings -> About sections (formerly ui-view-settings's about.rs): app info, app updates
// (check / download / install / restart via `nsh/updater`), update mirror, proxy server, welcome guide;
// and the "New Version Available" dialog shown when auto-check finds an update on startup.
import { appInfo, computed, effect, openUrl, Scroll, signal, Text, untracked, View } from 'nsh'
import { Progress } from 'nsh/base'
import { t } from 'nsh/i18n'
import { Updater } from 'zeo-desktop'

import {
  checkUpdate,
  config,
  downloadAndInstall,
  openWelcome,
  restartToUpdate,
  setConfig,
  setSettingsOpen,
  update,
  updatePrompt,
  updatesSupported,
} from '../../store'
import type { UpdateState } from '../../store'
import { TextButton } from '../../ui/components/Button'
import {
  DialogContent,
  DialogFooter,
  DialogHeader,
  Modal,
  Select,
  Switch,
} from '../../ui/components/Form'
import { TextInput } from '../../ui/components/TextInput'
import { fg, likeRed, muted, mutedFg, primary } from '../../ui/theme'

import { PrefRow, SettingSection } from './widgets'

/** Project homepage (same source as `updater.github` in `nsh.json`). */
const REPO = 'https://github.com/subframe7536/zeo-player-nsh'

/** Human-readable byte count. */
function bytes(n: number): string {
  return n >= 1 << 20 ? `${(n / 1_048_576).toFixed(1)} MB` : `${(n / 1024).toFixed(0)} KB`
}

function statusText(u: UpdateState): string {
  switch (u.kind) {
    case 'idle':
      return t('settings.about.neverChecked')
    case 'checking':
      return t('settings.about.checking')
    case 'current':
      return t('settings.about.upToDate')
    case 'available':
      return t('settings.about.available', { version: u.version })
    case 'downloading':
      return u.total !== null && u.total !== undefined && u.total > 0
        ? t('settings.about.downloadingPct', {
            pct: Math.min(100, (u.received / u.total) * 100).toFixed(0),
            total: bytes(u.total),
          })
        : t('settings.about.downloadingBytes', { received: bytes(u.received) })
    case 'ready':
      return t('settings.about.ready', { version: u.version })
    case 'error':
      return t('settings.about.failed', { msg: u.message })
  }
}

/** "App Info": name, version, bundle id, homepage. */
export function AppSection() {
  const info = appInfo()
  return (
    <SettingSection
      title={t('settings.about.appTitle')}
      body={t('settings.about.appBody')}
      action={
        <TextButton
          variant="outline"
          size="sm"
          label={t('settings.about.homepage')}
          onPress={() => void openUrl(REPO)}
        />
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
  const supported = updatesSupported()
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
          <If
            when={
              update().kind === 'available' &&
              (update() as { notes: string | null }).notes !== null &&
              (update() as { notes: string | null }).notes !== undefined
            }
          >
            <Text style={{ numberOfLines: 3, fontSize: 12, color: mutedFg() }}>
              {(update() as { notes: string | null }).notes ?? ''}
            </Text>
          </If>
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
  const current = () => config().update_mirror ?? ''
  const draft = signal(untracked(current))
  const saved = computed(current)
  effect(() => draft.set(saved()))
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
  const proxy = () => config().proxy
  const draft = signal(untracked(proxy).url ?? '')
  const savedUrl = computed(() => proxy().url ?? '')
  effect(() => draft.set(savedUrl()))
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

/** Download progress: percentage + progress bar. */
function ProgressBar(props: { received: number; total: number | null }) {
  const fraction = () =>
    props.total !== null && props.total !== undefined && props.total > 0
      ? props.received / props.total
      : 0
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Text
          class="tabular-nums"
          style={{ fontSize: 13, lineHeight: 13, fontWeight: '500', color: fg() }}
        >
          {props.total !== null && props.total !== undefined && props.total > 0
            ? t('settings.about.dlProgress', {
                received: bytes(props.received),
                total: bytes(props.total),
              })
            : t('settings.about.dlProgressBytes', { received: bytes(props.received) })}
        </Text>
        <View style={{ flex: 1 }} />
        <Text class="tabular-nums" style={{ fontSize: 12, lineHeight: 12, color: mutedFg() }}>
          {`${(fraction() * 100).toFixed(0)}%`}
        </Text>
      </View>
      <Progress
        accessibilityLabel={t('settings.about.dlProgressLabel')}
        value={fraction() * 100}
        trackStyle={{
          height: 6,
          width: '100%',
          borderRadius: 9999,
          backgroundColor: muted(),
          overflow: 'hidden',
        }}
        indicatorClass="transition-all duration-150"
        indicatorStyle={{ height: '100%', borderRadius: 9999, backgroundColor: primary() }}
      />
    </View>
  )
}

/** "New Version Available" dialog: shown when startup auto-check finds an update; dismissing stops prompting, while About can continue. */
export function UpdateDialog() {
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
                          <Text style={{ fontSize: 13, color: fg() }}>{u.notes}</Text>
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
