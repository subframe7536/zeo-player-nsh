// Shared Settings page widgets (formerly ui-view-settings's widgets.rs, nav.rs search field,
// and playback.rs numeric input): section header, switch row, draft numeric input, status note.
import { computed, effect, signal, Text, untracked, View } from 'nsh'
import type { JSX } from 'nsh'
import { Input } from 'nsh/base'
import { t } from 'nsh/i18n'

import { IconButton } from '../../ui/components/Button'
import { Switch } from '../../ui/components/Form'
import { TextInput } from '../../ui/components/TextInput'
import { Icon } from '../../ui/icons/Icon'
import { alpha, bg, border, faint, fg, mutedFg, primary } from '../../ui/theme'

/** Settings section: title, description, top-right action, and content (no card wrapper). */
export function SettingSection(props: {
  title: string
  body: string
  action?: JSX.Element
  children?: JSX.Element
  style?: object
}) {
  return (
    <View style={[{ width: '100%', gap: 16 }, props.style ?? null]}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 16 }}>
        <View style={{ flex: 1, minWidth: 240, gap: 6 }}>
          <Text style={{ fontSize: 15, lineHeight: 15, fontWeight: '600', color: fg() }}>
            {props.title}
          </Text>
          <Text style={{ fontSize: 13, color: mutedFg() }}>{props.body}</Text>
        </View>
        {/* `marginLeft: auto`: keeps action right-aligned even when title wraps it onto a second row. */}
        <If when={props.action !== null && props.action !== undefined}>
          <View style={{ flexDirection: 'row', gap: 8, marginLeft: 'auto' }}>{props.action}</View>
        </If>
      </View>
      {props.children}
    </View>
  )
}

/** Single-line note (operation result); hidden when empty. */
export function Note(props: { text: string }) {
  return (
    <If when={props.text !== ''}>
      <Text style={{ fontSize: 12, lineHeight: 12, color: mutedFg() }}>{props.text}</Text>
    </If>
  )
}

/** Row with title + description on the left and control (switch, inputs) on the right. */
export function ControlRow(props: {
  title: string
  desc: string
  descColor?: string
  children: JSX.Element
}) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 16 }}>
      <View style={{ flex: 1, minWidth: 200, gap: 6 }}>
        <Text style={{ fontSize: 14, lineHeight: 14, fontWeight: '500', color: fg() }}>
          {props.title}
        </Text>
        <Text style={{ fontSize: 12, color: props.descColor ?? mutedFg() }}>{props.desc}</Text>
      </View>
      {props.children}
    </View>
  )
}

/** Switch row: title + description + right-aligned switch. */
export function PrefRow(props: {
  title: string
  desc: string
  checked: boolean
  onChange: (v: boolean) => void
}) {
  return (
    <ControlRow title={props.title} desc={props.desc}>
      <Switch checked={props.checked} label={props.title} onChange={props.onChange} />
    </ControlRow>
  )
}

/** Draft-backed numeric input + unit: edits draft while typing, commits on Enter/blur
 * (`commit` returning `null` reverts to current value); syncs draft when external value changes. */
export function DraftField(props: {
  label: string
  unit: string
  get: () => string
  commit: (raw: string) => string | null
}) {
  const draft = signal(untracked(props.get))
  // Sync draft when external config changes; computed ignores unrelated config writes so typing isn't clobbered.
  const saved = computed(props.get)
  effect(() => draft.set(saved()))
  const commit = () => {
    const next = props.commit(untracked(draft))
    draft.set(next ?? untracked(props.get))
  }
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <TextInput
        small
        accessibilityLabel={props.label}
        keyboardType="number-pad"
        value={draft()}
        style={{ width: 88 }}
        onChange={(e) => draft.set(e.value)}
        onSubmit={commit}
        onBlur={commit}
      />
      <Text style={{ fontSize: 13, lineHeight: 13, color: mutedFg() }}>{props.unit}</Text>
    </View>
  )
}

/** Integer input (reverts invalid values, clamps commit to `max`). */
export function IntField(props: {
  label: string
  unit: string
  max: number
  get: () => number
  set: (v: number) => void
}) {
  return (
    <DraftField
      label={props.label}
      unit={props.unit}
      get={() => String(props.get())}
      commit={(raw) => {
        const t = raw.trim()
        if (!/^\d+$/.test(t)) {
          return null
        }
        const v = Math.min(Number.parseInt(t, 10), props.max)
        props.set(v)
        return String(v)
      }}
    />
  )
}

/** Top-left Settings search field (matches main sidebar search style; shows clear button when non-empty).
 * `trailing` renders at the far right (e.g. key search in Shortcuts); `accent` highlights border/fill when recording. */
export function SearchField(props: {
  query: () => string
  setQuery: (q: string) => void
  trailing?: JSX.Element
  accent?: () => boolean
  style?: object
}) {
  const accent = () => props.accent?.() ?? false
  return (
    <View
      class="transition-colors duration-150"
      style={[
        {
          height: 28,
          flexDirection: 'row',
          alignItems: 'center',
          paddingLeft: 10,
          paddingRight: 4,
          borderRadius: 14,
          borderWidth: 1,
          borderColor: accent() ? primary() : border(),
          backgroundColor: accent() ? alpha(primary(), 0.12) : bg(),
        },
        props.style ?? null,
      ]}
    >
      <View style={{ flexShrink: 0 }}>
        <Icon name="search" size={13} color={accent() ? primary() : faint()} />
      </View>
      <Input
        accessibilityLabel={t('settings.searchLabel')}
        placeholder={t('settings.searchPlaceholder')}
        value={props.query()}
        onChange={(e) => props.setQuery(e.value)}
        style={{
          flex: 1,
          minWidth: 0,
          height: 26,
          paddingHorizontal: 6,
          fontSize: 13,
          color: fg(),
        }}
      />
      <If when={props.query() !== ''}>
        <View style={{ flexShrink: 0 }}>
          <IconButton
            name="close"
            size={10}
            label={t('settings.clearSearch')}
            tint={faint()}
            onPress={() => props.setQuery('')}
          />
        </View>
      </If>
      {props.trailing}
    </View>
  )
}
