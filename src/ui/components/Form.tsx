// Form and dialog shadcn/ui styling: Select trigger, Dialog content, Tabs strip.
// Behavior comes from nsh/base `Select` / `Tabs` / `Tab` / `Dialog`; sizing,
// spacing, and radii match shadcn, with theme colors (light/dark).
// Text inputs live in `./TextInput` (`TextInput` / `TextArea`).
import { colorScheme, keymap, split, Text, token, View, windowSize } from 'nsh'
import type { JSX, TextStyle, ViewProps } from 'nsh'
import { Dialog, Select as BaseSelect, Switch as BaseSwitch, Tab, Tabs } from 'nsh/base'
import type {
  SelectEntry,
  SelectItem,
  SelectProps as BaseSelectProps,
  SwitchProps as BaseSwitchProps,
  TabProps,
  TabsProps,
} from 'nsh/base'

import { Icon } from '../icons/Icon'
import type { IconName } from '../icons/Icon'
import { bg, blackA, border, faint, fg, hover, muted, mutedFg, primary } from '../theme'

import { RADIUS_MD } from './Button'

/** shadcn `rounded-lg`. */
export const RADIUS_LG = 10

const cx = (...parts: Array<string | null | undefined | false>) => parts.filter(Boolean).join(' ')

// --- Switch -----------------------------------------------------------------

export interface SwitchProps extends Omit<BaseSwitchProps, 'checked' | 'onChange'> {
  /** Whether switched on. */
  checked: boolean
  /** Accessibility label. */
  label: string
  /** Target value requested on press. */
  onChange: (next: boolean) => void
}

/** shadcn Switch: `w-[42px] h-[24px]` track (`rounded-full bg-muted border border-border`,
 * `bg-primary border-primary` when on), `size-[18px]` white thumb (`rounded-full shadow-sm`,
 * translated 18 pt right when on). */
export function Switch(props: SwitchProps) {
  const [own, rest] = split(props, [
    'checked',
    'label',
    'onChange',
    'trackClass',
    'trackStyle',
    'thumbClass',
    'thumbStyle',
  ] as const)
  return (
    <BaseSwitch
      accessibilityLabel={own.label}
      {...rest}
      checked={own.checked}
      onChange={(e) => own.onChange(e.checked)}
      // Active state via track/thumb `checked:` classes (mirrors Rust `.checked(..)`).
      trackClass={cx(
        'transition-colors duration-150 checked:bg-app-primary checked:border-app-primary',
        own.trackClass,
      )}
      trackStyle={[
        {
          width: 42,
          height: 24,
          padding: 2,
          borderRadius: 9999,
          backgroundColor: muted(),
          borderWidth: 1,
          borderColor: border(),
        },
        // Primary fill applied directly from `checked`: track `checked:` variants don't follow controlled state in TS.
        own.checked ? { backgroundColor: primary(), borderColor: primary() } : null,
        own.trackStyle,
      ]}
      thumbClass={cx(
        'shadow-sm transition-transform duration-150 checked:translate-x-[18px]',
        own.thumbClass,
      )}
      thumbStyle={[
        { width: 18, height: 18, borderRadius: 9999, backgroundColor: '#ffffffff' },
        own.thumbStyle,
      ]}
    />
  )
}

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

// --- Dialog -----------------------------------------------------------------

export interface DialogContentProps extends ViewProps {
  /** Width (shadcn default `sm:max-w-lg` = 512). */
  width: number
}

/** shadcn DialogContent: `rounded-lg border bg-background p-6 gap-4 shadow-lg`,
 * `width` wide (shadcn default `sm:max-w-lg` = 512). Clicks inside don't propagate to backdrop. */
export function DialogContent(props: DialogContentProps) {
  const [own, rest] = split(props, ['width', 'class', 'style', 'children'] as const)
  return (
    <View
      onPress={() => {}}
      {...rest}
      class={cx('transition-colors duration-300 shadow-lg', own.class)}
      style={[
        {
          width: own.width,
          maxWidth: Math.max(windowSize().width - 32, 240),
          maxHeight: Math.max(windowSize().height - 80, 240),
          padding: 24,
          gap: 16,
          borderRadius: RADIUS_LG,
          borderWidth: 1,
          borderColor: border(),
          backgroundColor: bg(),
        },
        own.style,
      ]}
    >
      {own.children}
    </View>
  )
}

export interface DialogHeaderProps {
  title: string
  description?: string | null
}

/** shadcn DialogHeader: title `text-lg font-semibold leading-none`, description `text-sm text-muted-foreground`, gap 8. */
export function DialogHeader(props: DialogHeaderProps) {
  return (
    <View style={{ gap: 8 }}>
      <Text style={{ fontSize: 18, lineHeight: 18, fontWeight: '600', color: fg() }}>
        {props.title}
      </Text>
      <If when={props.description !== null && props.description !== undefined}>
        <Text style={{ fontSize: 14, color: mutedFg() }}>{props.description}</Text>
      </If>
    </View>
  )
}

/** shadcn DialogFooter: right-aligned row, gap 8. */
export function DialogFooter(props: ViewProps) {
  const [own, rest] = split(props, ['style', 'children'] as const)
  return (
    <View
      {...rest}
      style={[{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8 }, own.style]}
    >
      {own.children}
    </View>
  )
}

const BACKDROP = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  alignItems: 'center',
  justifyContent: 'center',
} as const

export interface ModalProps {
  /** Close callback (Esc, backdrop press). */
  onClose: () => void
  /** Content (typically `DialogContent`). */
  children?: JSX.Element
}

/** Modal dialog (nsh/base `Dialog`, floats above everything; Esc closes):
 * translucent backdrop (shadcn `bg-black/50`), backdrop press closes, centered content. */
export function Modal(props: ModalProps) {
  // Components taking keyboard focus (like `data_table`) bind their own Esc (clear
  // selection -> blur), so `Dialog`'s `onCancel` only runs after they yield.
  // Register an `overFocused` passThrough binding (#2755) on the modal: checked
  // before focused-component bindings so the component stops consuming Esc, while
  // passThrough lets the key fall through to `onCancel` — closing on a single Esc
  // (see upstream.md). Empty handler: `onCancel` handles closing and lower
  // listeners (like key recording) still receive the key. Cleaned up on unmount.
  keymap.bind('escape', () => {}, { passThrough: true, overFocused: true })
  return (
    <Dialog animation="fade" style={{ flex: 1 }} onCancel={() => props.onClose()}>
      <View style={[BACKDROP, { backgroundColor: blackA(0.5) }]} onPress={() => props.onClose()}>
        {props.children}
      </View>
    </Dialog>
  )
}

/** Alert dialog (`Dialog` with `role: alertdialog`): same visuals as `Modal`, but
 * neither Esc nor backdrop press can dismiss it — alerts require an explicit choice
 * via buttons that clear its mount condition. */
export function AlertDialog(props: { children?: JSX.Element }) {
  return (
    <Dialog
      animation="fade"
      role="alertdialog"
      closeOnEscape={false}
      closeOnBackdropPress={false}
      style={{ flex: 1 }}
    >
      <View style={[BACKDROP, { backgroundColor: blackA(0.5) }]} onPress={() => {}}>
        {props.children}
      </View>
    </Dialog>
  )
}

// --- Tabs -------------------------------------------------------------------

/** shadcn TabsList: `h-9 rounded-lg bg-muted p-[3px]`. Active pill (fill, border,
 * `shadow-sm`) is drawn on the list indicator, sliding with native spring inside
 * the 3 pt padding. Light mode uses `card` (white pill on muted list, unaffected
 * by cover tint); dark mode uses brighter `input` surface since `card` is darker. */
export function TabList(props: TabsProps) {
  const [own, rest] = split(props, ['style', 'indicatorClass', 'indicatorStyle'] as const)
  return (
    <Tabs
      {...rest}
      style={[
        {
          flexDirection: 'row',
          height: 36,
          padding: 3,
          borderRadius: RADIUS_LG,
          backgroundColor: muted(),
        },
        own.style,
      ]}
      indicatorClass={cx('shadow-sm', own.indicatorClass)}
      indicatorStyle={[
        {
          top: 3,
          bottom: 3,
          borderRadius: RADIUS_MD,
          borderWidth: 1,
          borderColor: border(),
          backgroundColor: colorScheme() === 'dark' ? token('input') : token('card'),
        },
        own.indicatorStyle,
      ]}
    />
  )
}

export interface TabTriggerProps extends Omit<TabProps, 'selected' | 'onPress' | 'children'> {
  /** Whether selected. */
  on: boolean
  /** Optional leading icon (matches text color). */
  glyph?: IconName | null
  /** Label text and accessibility label. */
  label: string
  /** Press handler (including arrow-key focus move). */
  press: () => void
}

/** shadcn TabsTrigger: `rounded-md px-2 py-1 text-sm font-medium`. Active pill
 * is drawn by `TabList`'s indicator; the tab manages only its content and text color. */
export function TabTrigger(props: TabTriggerProps) {
  const [own, rest] = split(props, ['on', 'glyph', 'label', 'press', 'class', 'style'] as const)
  return (
    <Tab
      accessibilityLabel={own.label}
      {...rest}
      selected={own.on}
      onPress={() => own.press()}
      class={cx('transition-colors duration-150', own.class)}
      style={[
        {
          height: '100%',
          paddingHorizontal: 8,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 6,
          borderRadius: RADIUS_MD,
        },
        own.style,
      ]}
    >
      <If when={own.glyph}>
        {(glyph) => <Icon name={glyph()} size={14} color={own.on ? fg() : mutedFg()} />}
      </If>
      <Text
        style={{
          fontSize: 14,
          lineHeight: 14,
          fontWeight: '500',
          color: own.on ? fg() : mutedFg(),
        }}
      >
        {own.label}
      </Text>
    </Tab>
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
