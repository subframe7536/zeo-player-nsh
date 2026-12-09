// Text inputs with shadcn/ui styling: single-line `TextInput` (Input) and
// multi-line `TextArea` (Textarea). Behavior comes from nsh/base `Input`; sizing,
// spacing, and radii match shadcn, with theme colors (light/dark).
import { platform, signal, split, token } from 'nsh'
import type { InputStyle } from 'nsh'
import { Input } from 'nsh/base'
import type { InputProps } from 'nsh/base'

import { fg } from '../theme'

import { RADIUS_MD } from './Button'

/** Shared box chrome: `rounded-md border border-input text-sm shadow-xs`, with
 * `border-ring ring-3 ring-ring/50` on focus. Uses `card` background instead of
 * shadcn's `bg-transparent` / `dark:bg-input/30` so cover-tinted panels don't
 * bleed into input backgrounds. */
function chrome(): InputStyle {
  return {
    paddingHorizontal: 8,
    borderRadius: RADIUS_MD,
    borderWidth: 1,
    borderColor: token('input'),
    fontSize: 14,
    color: fg(),
    backgroundColor: token('card'),
  }
}

const CHROME_CLASS = 'shadow-xs focus:ring-3 focus:ring-ring/50'

function withClass(own: string | null | undefined): string {
  return own ? `${CHROME_CLASS} ${own}` : CHROME_CLASS
}

export interface TextInputProps extends InputProps {
  /** `h-8` (for inline rule rows); defaults to `h-9`. */
  small?: boolean
}

/** shadcn Input: `h-9` (`h-8` when `small` for inline rule rows).
 * Caller supplies horizontal padding, placeholder, submit, and value (`style` layers on top). */
export function TextInput(props: TextInputProps) {
  const [own, rest] = split(props, ['small', 'class', 'style', 'focusStyle'] as const)
  return (
    <Input
      {...rest}
      class={withClass(own.class)}
      style={[
        chrome(),
        { height: own.small ? 32 : 36 },
        // macOS single-line inputs center the line box in the content box while glyph ink
        // sits slightly low: 2 pt bottom padding raises the center ~1 pt to compensate
        // (see upstream.md). Windows RichEdit aligns properly without it.
        platform.os === 'macos' && { paddingBottom: 2 },
        own.style,
      ]}
      focusStyle={[{ borderColor: token('ring') }, own.focusStyle]}
    />
  )
}

/** Height policy for multi-line `TextArea`:
 * - `fixed`: fixed height, scrolls internally when overflowing;
 * - `grow`: grows with text from `min`, locks at `max` once text exceeds it. */
export type TextAreaHeightSpec =
  | { kind: 'fixed'; height: number }
  | { kind: 'grow'; min: number; max: number }

/** Constructors for `TextAreaHeight` (matching Rust `TextAreaHeight::Fixed` / `Grow`). */
export const TextAreaHeight = {
  Fixed: (height: number): TextAreaHeightSpec => ({ kind: 'fixed', height }),
  Grow: (min: number, max: number): TextAreaHeightSpec => ({ kind: 'grow', min, max }),
} as const

export interface TextAreaProps extends InputProps {
  height: TextAreaHeightSpec
}

/** shadcn Textarea: same border/focus ring as `TextInput`, `py-2.5` vertical padding.
 * In `grow` mode, `height: auto` grows intrinsic height with content and `maxHeight`
 * only clips the element box while the host editor viewport expands, preventing
 * internal scroll; locking to `max` constrains the viewport so native scrolling
 * works, while staying `auto` below `max`. 22 = paddingVertical(10)*2 + borderWidth(1)*2. */
export function TextArea(props: TextAreaProps) {
  const [own, rest] = split(props, [
    'height',
    'class',
    'style',
    'focusStyle',
    'onContentSizeChange',
  ] as const)
  const contentH = signal(0)
  const sizing = (): InputStyle => {
    const h = own.height
    if (h.kind === 'fixed') {
      return { height: h.height }
    }
    return { height: contentH() + 22 > h.max ? h.max : 'auto', minHeight: h.min, maxHeight: h.max }
  }
  return (
    <Input
      {...rest}
      multiline
      class={withClass(own.class)}
      style={[chrome(), { paddingVertical: 10 }, sizing(), own.style]}
      focusStyle={[{ borderColor: token('ring') }, own.focusStyle]}
      onContentSizeChange={(e) => {
        contentH.set(e.size.height)
        own.onContentSizeChange?.(e)
      }}
    />
  )
}
