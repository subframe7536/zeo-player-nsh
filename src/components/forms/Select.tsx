// Form and dialog shadcn/ui styling: Select trigger, Dialog content, Tabs strip.
// Behavior comes from nsh/base `Select` / `Tabs` / `Tab` / `Dialog`; sizing,
// spacing, and radii match shadcn, with theme colors (light/dark).
// Text inputs live in `./TextInput` (`TextInput` / `TextArea`).

import { View, token, Text, split } from 'nsh'
import type { JSX, TextStyle } from 'nsh'
import { Select as BaseSelect } from 'nsh/base'
import type { SelectProps as BaseSelectProps, SelectItem, SelectEntry } from 'nsh/base'

import { cx } from '../../styles/control'
import { hover, fg, faint, mutedFg, border } from '../../styles/theme'
import { Icon } from '../icons/Icon'
import type { IconName } from '../icons/Icon'
import { RADIUS_MD } from '../ui/Button'

// --- Select trigger -----------------------------------------------------------

/** Trigger shell box (`h-8 rounded-md border border-input px-3 shadow-xs`, hover
 * `bg-hover`, button role & accessibility label). Fixed width when `width > 0`,
 * otherwise min-width 80 — `Select`'s root is a column container so horizontal
 * stretch is handled by `Select` itself (`flex: 1` inside a column grows vertically). */
function SelectShell(props: { label: string; width: number; children?: JSX.Element }) {
  return (
    <View
      class="shadow-xs"
      role="button"
      accessibilityLabel={props.label}
      style={[
        {
          height: 32,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          // Tighter on the chevron side: the 16 pt icon already carries its own inset.
          gap: 4,
          paddingLeft: 12,
          paddingRight: 8,
          borderRadius: RADIUS_MD,
          borderWidth: 1,
          borderColor: token('input'),
          backgroundColor: token('card'),
        },
        props.width > 0 ? { width: props.width } : { minWidth: 80 },
      ]}
      hoverStyle={{ backgroundColor: hover() }}
    >
      {props.children}
    </View>
  )
}

export interface SelectTriggerProps {
  /** Current value text (shows `placeholder` when empty). */
  current: string
  /** Optional leading icon for current value (updates with `current`). */
  glyph?: IconName | null
  /** Accessibility label. */
  label: string
  /** Width; flexes with parent (min 80) when `<= 0`. */
  width: number
  /** Muted placeholder shown when `current` is empty. */
  placeholder?: string
}

/** shadcn SelectTrigger (`size="sm"`): `h-8 rounded-md border border-input pl-3 pr-2
 * text-sm shadow-xs`, translucent 16 pt chevron on the right (4 pt from the value). Flexes with parent
 * (min 80) when `width <= 0`; shows muted `placeholder` when empty. */
export function SelectTrigger(props: SelectTriggerProps) {
  return (
    <SelectShell label={props.label} width={props.width}>
      <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <If when={props.glyph}>{(glyph) => <Icon name={glyph()} size={14} color={fg()} />}</If>
        <Text
          style={{
            flex: 1,
            minWidth: 0,
            numberOfLines: 1,
            fontSize: 14,
            lineHeight: 14,
            color: props.current === '' ? faint() : fg(),
          }}
        >
          {props.current === '' ? (props.placeholder ?? '') : props.current}
        </Text>
      </View>
      <TriggerChevron />
    </SelectShell>
  )
}

/** Right-hand chevron for SelectTrigger (16 pt, translucent). */
export function TriggerChevron() {
  return (
    <View style={{ opacity: 0.5 }}>
      <Icon name="chevronDown" size={16} color={mutedFg()} />
    </View>
  )
}

// --- Select -----------------------------------------------------------------

/** Select option descriptor: label, callback, optional section heading and leading icon. */
export interface SelectOption {
  /** Section heading (adjacent options with the same heading are grouped). */
  heading?: string | null
  /** Leading icon. */
  glyph?: IconName | null
  /** Label text (also matched against `current` for active item). */
  label: string
  /** Selection callback. */
  pick: () => void
}

export interface SelectWithTriggerProps extends Omit<
  BaseSelectProps,
  'items' | 'value' | 'onChange' | 'trigger' | 'accessibilityLabel'
> {
  /** Current value (matched against option `label`). */
  current: string
  /** Accessibility label. */
  label: string
  options: Array<SelectOption>
  /** Width; flexes with parent (`flex: 1`, popup min 120) when `<= 0`. */
  width: number
  /** Custom trigger; falls back to `SelectTrigger` when omitted (caller sets width on custom trigger). */
  trigger?: JSX.Element
}

const ITEM_STYLE: TextStyle = {
  paddingHorizontal: 8,
  paddingVertical: 5,
  borderRadius: 5,
  fontSize: 13,
  lineHeight: 13,
}

/** Select dropdown with optional custom trigger (defaults to `SelectTrigger`);
 * popup appearance, spacing, and keyboard focus are unified here. */
export function SelectWithTrigger(props: SelectWithTriggerProps) {
  const [own, rest] = split(props, [
    'current',
    'label',
    'options',
    'width',
    'trigger',
    'style',
    'popupClass',
    'popupStyle',
    'itemClass',
    'itemStyle',
    'groupStyle',
  ] as const)
  const items = (): Array<SelectItem> =>
    own.options.map((o, i) => ({ value: String(i), title: o.label, group: o.heading ?? null }))
  const value = (): string | null => {
    const i = own.options.findIndex((o) => o.label === own.current)
    return i >= 0 ? String(i) : null
  }
  const hasGlyph = () => own.options.some((o) => o.glyph !== null && o.glyph !== undefined)
  const renderItem = (e: SelectEntry) => {
    const glyph = own.options[e.index]?.glyph
    const label = own.options[e.index]?.label ?? ''
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <If when={glyph}>{(g) => <Icon name={g()} size={14} color={mutedFg()} />}</If>
        <Text style={{ flex: 1, numberOfLines: 1, fontSize: 13, lineHeight: 13, color: fg() }}>
          {label}
        </Text>
      </View>
    )
  }
  // Group headings are text: `groupStyle` only accepts ViewStyle in types, so pass text keys via TextStyle.
  const groupStyle = (): TextStyle => ({
    fontSize: 11,
    lineHeight: 11,
    fontWeight: '600',
    color: faint(),
    paddingHorizontal: 8,
    paddingTop: 6,
    paddingBottom: 2,
  })
  return (
    <BaseSelect
      {...rest}
      items={items()}
      value={value()}
      accessibilityLabel={own.label}
      placement="bottom"
      align="start"
      offset={4}
      margin={8}
      onChange={(e) => {
        if (e.value === null || e.value === undefined) {
          return
        }
        const i = Number.parseInt(e.value, 10)
        own.options[i]?.pick()
      }}
      popupClass={cx('shadow-lg', own.popupClass)}
      popupStyle={[
        own.width > 0 ? null : { minWidth: 120 },
        {
          padding: 4,
          borderRadius: 8,
          overflow: 'hidden',
          borderWidth: 1,
          borderColor: border(),
          backgroundColor: token('popover'),
        },
        own.popupStyle,
      ]}
      itemClass={cx('focus:bg-hover', own.itemClass)}
      itemStyle={[ITEM_STYLE, { color: fg() }, own.itemStyle]}
      groupStyle={[groupStyle(), own.groupStyle]}
      renderItem={hasGlyph() ? renderItem : undefined}
      trigger={
        own.trigger ?? (
          <SelectTrigger current={own.current} label={own.label} width={own.width} placeholder="" />
        )
      }
      style={[own.width > 0 ? null : { flex: 1, minWidth: 0 }, own.style]}
    />
  )
}

export type SelectProps = Omit<SelectWithTriggerProps, 'trigger'>

/** Select dropdown: nsh/base `Select` (keyboard nav, typeahead, accessibility, virtualized list)
 * with shadcn trigger & popup styling; `options` may include group headings and icons. */
export function Select(props: SelectProps) {
  return <SelectWithTrigger {...props} />
}

/** 16x16 checkbox indicator for multi-select combobox dropdown rows. */
export function ComboboxCheckIndicator(props: { checked: () => boolean }) {
  return (
    <View
      style={{
        width: 16,
        height: 16,
        borderRadius: 4,
        borderWidth: 1,
        borderColor: border(),
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <If when={props.checked()}>
        <Icon name="check" size={10} color={fg()} />
      </If>
    </View>
  )
}
