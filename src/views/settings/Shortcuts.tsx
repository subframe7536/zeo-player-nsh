// Settings -> Shortcuts (formerly ui-view-settings's shortcuts.rs): customizable in-window keybinds
// (overrides stored in `library.json` `keybinds`) and global hotkeys (`global_keybinds`, active outside window /
// when hidden to tray; all unbound by default), applied immediately. Clicking a key pill enters capture mode;
// next key combo becomes the new binding. Conflicts don't overwrite — both stay disabled and pinned in red at top.
import { cleanup, effect, signal, Text, untracked, View } from 'nsh'
import type { ViewRef } from 'nsh'
import { AlertDialog, Button } from 'nsh/base'
import { t } from 'nsh/i18n'

import {
  ALL_ACTIONS,
  actionGroup,
  actionTitle,
  captureTable,
  GLOBAL_ACTIONS,
  isPlain,
  keyLabel,
  lookupCapture,
  strokeOfKeyEvent,
  defaultKey,
} from '../../keybinds'
import type { BindScope, KeyAction } from '../../keybinds'
import {
  conflicted,
  globalConflicted,
  globalKeybinds,
  keyCapture,
  keybinds,
  keyRecording,
  setConfig,
} from '../../store'
import { IconButton, TextButton } from '../../ui/components/Button'
import { alpha, bg, border, faint, fg, hover, likeRed, primary } from '../../ui/theme'

import { SearchField } from './widgets'

const keyOf = (scope: BindScope, a: KeyAction) =>
  (scope === 'local' ? keybinds() : globalKeybinds()).get(a) ?? ''
const labelOf = (scope: BindScope, a: KeyAction) => {
  const k = keyOf(scope, a)
  return k === '' ? '' : keyLabel(k)
}

function setBind(scope: BindScope, action: KeyAction, key: string | null): void {
  setConfig(scope === 'local' ? 'keybind' : 'global_keybind', { action, key })
}

/** Search match: case/separator-insensitive title substring; keys match by equality — quoted `"..."`
 * matches whole chord only, unquoted also matches trailing key. Recognizes raw key, platform label, and `mod` aliases. */
function actionMatches(scope: BindScope, action: KeyAction, q: string): boolean {
  const norm = (s: string) => s.replaceAll(/[ +\-_/]/g, '').toLowerCase()
  const t = q.trim()
  if (t === '') {
    return true
  }
  const exact = t.length > 2 && t.startsWith('"') && t.endsWith('"')
  const nq = norm(t.replaceAll(/^"+|"+$/g, ''))
  if (nq === '') {
    return true
  }
  if (!exact && norm(actionTitle(action)).includes(nq)) {
    return true
  }
  const key = keyOf(scope, action)
  if (key === '') {
    return false
  }
  const hay = [
    key,
    labelOf(scope, action),
    ...['cmd', 'ctrl', 'command', '⌘'].map((a) => key.replace('mod', a)),
  ]
  return hay.some((h) => {
    if (norm(h) === nq) {
      return true
    }
    if (exact) {
      return false
    }
    const tail = h.split(/[+\- ]/).pop() ?? ''
    return tail !== '' && norm(tail) === nq
  })
}

/** Key pill for an action: shows current binding (or "Unbound"), "Press key..." while capturing,
 * or red border/text when conflicted. */
function KeyPill(props: { scope: BindScope; action: KeyAction; conflicted: boolean }) {
  const capturing = () => {
    const c = keyCapture()
    return c !== null && c !== undefined && c[0] === props.scope && c[1] === props.action
  }
  const label = () =>
    capturing()
      ? t('settings.shortcuts.pressKey')
      : labelOf(props.scope, props.action) || t('settings.shortcuts.unbound')
  const unbound = () => !capturing() && labelOf(props.scope, props.action) === ''
  return (
    <Button
      accessibilityLabel={t('settings.shortcuts.rebindLabel', {
        action: actionTitle(props.action),
      })}
      onPress={() => {
        keyRecording.set(false)
        keyCapture.set(untracked(capturing) ? null : [props.scope, props.action])
      }}
      class="transition-colors duration-150"
      hoverStyle={{ backgroundColor: hover() }}
      activeStyle={{ opacity: 0.7 }}
      style={{
        minWidth: 64,
        height: 26,
        paddingHorizontal: 10,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 6,
        borderWidth: 1,
        borderColor: capturing() ? primary() : props.conflicted ? likeRed() : border(),
        backgroundColor: capturing() ? alpha(primary(), 0.12) : bg(),
      }}
    >
      <Text
        style={{
          fontSize: 12,
          lineHeight: 12,
          fontWeight: '500',
          color: capturing()
            ? primary()
            : props.conflicted
              ? likeRed()
              : unbound()
                ? faint()
                : fg(),
        }}
      >
        {label()}
      </Text>
    </Button>
  )
}

function ActionRow(props: { scope: BindScope; action: KeyAction; conflicted: boolean }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', height: 32, gap: 12 }}>
      <Text
        style={{
          flex: 1,
          minWidth: 0,
          numberOfLines: 1,
          fontSize: 13,
          lineHeight: 13,
          color: props.conflicted ? likeRed() : fg(),
        }}
      >
        {actionTitle(props.action)}
      </Text>
      <KeyPill scope={props.scope} action={props.action} conflicted={props.conflicted} />
    </View>
  )
}

const GroupHead = (props: { name: string }) => (
  <Text
    style={{ fontSize: 11, lineHeight: 11, fontWeight: '600', color: faint(), paddingBottom: 4 }}
  >
    {props.name}
  </Text>
)

/** Key recorder view: mounted only while capturing or recording; grabs focus to receive the next key
 * (`captureKeys: all` suppresses platform defaults like Esc). Esc cancels; plain Backspace/Delete unbinds
 * (or clears search in recording mode); keys outside the capture table are ignored. */
function KeyRecorder(props: { setQuery: (q: string) => void }) {
  const table = captureTable()
  return (
    <If when={(keyCapture() !== null && keyCapture() !== undefined) || keyRecording()}>
      {(() => {
        let ref: ViewRef | undefined
        setTimeout(() => ref?.focus(), 16)
        return (
          <View
            ref={(r) => (ref = r)}
            focusable
            accessibilityLabel={t('settings.shortcuts.recordLabel')}
            captureKeys="all"
            style={{ position: 'absolute', width: 1, height: 1, opacity: 0 }}
            onKeyDown={(e) => {
              if (e.repeat) {
                return
              }
              const stroke = strokeOfKeyEvent(e)
              if (stroke === null || stroke === undefined) {
                return
              }
              const plain = isPlain(stroke.modifiers)
              const clear = plain && (stroke.key === 'backspace' || stroke.key === 'delete')
              const cancel = plain && stroke.key === 'escape'
              const text = cancel ? undefined : lookupCapture(table, stroke)
              const cap = untracked(keyCapture)
              if (cap !== null && cap !== undefined) {
                if (clear) {
                  setBind(cap[0], cap[1], '')
                } else if (text !== null && text !== undefined) {
                  setBind(cap[0], cap[1], text)
                } else if (!cancel) {
                  return
                }
                keyCapture.set(null)
              } else if (untracked(keyRecording)) {
                if (clear) {
                  props.setQuery('')
                } else if (text !== null && text !== undefined) {
                  props.setQuery(`"${keyLabel(text)}"`)
                } else if (!cancel) {
                  return
                }
                keyRecording.set(false)
              }
            }}
          />
        )
      })()}
    </If>
  )
}

export function ShortcutsSection() {
  const query = signal('')
  // Exit capture mode when search query changes (modifiers still fire capture while input is focused, risking accidental rebind).
  effect(() => {
    query()
    untracked(() => keyCapture.set(null))
  })
  // Clear capture/recording on unmount so shortcuts aren't left suspended.
  cleanup(() => {
    keyCapture.set(null)
    keyRecording.set(false)
  })
  const dirty = () =>
    [...globalKeybinds().values()].some((k) => k !== '') ||
    ALL_ACTIONS.some((a) => (keybinds().get(a) ?? '') !== defaultKey(a))
  const reset = () =>
    void AlertDialog.show({
      title: t('settings.shortcuts.resetTitle'),
      description: t('settings.shortcuts.resetDesc'),
      actions: [
        { id: 'cancel', label: t('common.cancel'), role: 'cancel' },
        { id: 'reset', label: t('settings.shortcuts.resetConfirm'), role: 'destructive' },
      ],
    }).then((r) => {
      if (r.action === 'reset') {
        setConfig('reset_keybinds', null)
      }
    })
  const conflictRows = (): Array<[BindScope, KeyAction]> => [
    ...ALL_ACTIONS.filter((a) => conflicted().has(a)).map(
      (a) => ['local', a] as [BindScope, KeyAction],
    ),
    ...GLOBAL_ACTIONS.filter((a) => globalConflicted().has(a)).map(
      (a) => ['global', a] as [BindScope, KeyAction],
    ),
  ]
  const hits = () => conflictRows().filter(([s, a]) => actionMatches(s, a, query()))
  const groups = () =>
    (['playback', 'ui', 'window', 'fullPlayer'] as const)
      .map((g) => t(`keybinds.groups.${g}`))
      .map((g) => ({
        name: g,
        rows: ALL_ACTIONS.filter(
          (a) => actionGroup(a) === g && !conflicted().has(a) && actionMatches('local', a, query()),
        ),
      }))
      .filter((g) => g.rows.length > 0)
  const globals = () =>
    GLOBAL_ACTIONS.filter((a) => !globalConflicted().has(a) && actionMatches('global', a, query()))
  const none = () =>
    query().trim() !== '' && hits().length === 0 && groups().length === 0 && globals().length === 0
  return (
    <View style={{ width: '100%', gap: 16 }}>
      <View style={{ gap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <SearchField
            style={{ flex: 1, minWidth: 0 }}
            query={query}
            setQuery={(q) => query.set(q)}
            accent={keyRecording}
            trailing={
              <IconButton
                name="keyboard"
                size={12}
                label={t('settings.shortcuts.searchKey')}
                tint={keyRecording() ? primary() : faint()}
                onPress={() => {
                  keyCapture.set(null)
                  keyRecording.update((r) => !r)
                }}
              />
            }
          />
          <View style={{ opacity: dirty() ? 1 : 0.4 }}>
            <TextButton
              variant="outline"
              size="sm"
              label={t('settings.shortcuts.resetBtn')}
              onPress={reset}
            />
          </View>
        </View>
        <Text style={{ fontSize: 12, lineHeight: 12, color: faint() }}>
          {t('settings.shortcuts.hint')}
        </Text>
      </View>
      <View style={{ gap: 16 }}>
        <If when={hits().length > 0}>
          <View style={{ gap: 2 }}>
            <Each of={hits()}>
              {(item) => <ActionRow scope={item()[0]} action={item()[1]} conflicted />}
            </Each>
          </View>
        </If>
        <Each of={groups()}>
          {(g) => (
            <View style={{ gap: 2 }}>
              <GroupHead name={g().name} />
              <Each of={g().rows}>
                {(a) => <ActionRow scope="local" action={a()} conflicted={false} />}
              </Each>
            </View>
          )}
        </Each>
        <If when={globals().length > 0}>
          <View style={{ gap: 2 }}>
            <GroupHead name={t('settings.shortcuts.globalGroup')} />
            <Text style={{ fontSize: 11, lineHeight: 15, color: faint(), paddingBottom: 6 }}>
              {t('settings.shortcuts.globalHint')}
            </Text>
            <Each of={globals()}>
              {(a) => <ActionRow scope="global" action={a()} conflicted={false} />}
            </Each>
          </View>
        </If>
        <If when={none()}>
          <Text style={{ width: '100%', textAlign: 'center', fontSize: 13, color: faint() }}>
            {t('settings.shortcuts.empty')}
          </Text>
        </If>
      </View>
      <KeyRecorder setQuery={(q) => query.set(q)} />
    </View>
  )
}
