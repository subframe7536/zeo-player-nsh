// Form and dialog shadcn/ui styling: Select trigger, Dialog content, Tabs strip.
// Behavior comes from nsh/base `Select` / `Tabs` / `Tab` / `Dialog`; sizing,
// spacing, and radii match shadcn, with theme colors (light/dark).
// Text inputs live in `./TextInput` (`TextInput` / `TextArea`).

import { split, View, windowSize, Text, keymap } from 'nsh'
import type { ViewProps, JSX } from 'nsh'
import { Dialog } from 'nsh/base'

import { cx, RADIUS_LG } from '../../styles/control'
import { border, bg, fg, mutedFg, blackA } from '../../styles/theme'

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
