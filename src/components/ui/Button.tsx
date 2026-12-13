// Buttons: nsh/base `Button` (press, disabled, selected, accessibility role) styled
// with shadcn/ui Button variants and sizes (matching height, padding, gap, radius,
// font size). Colors come from the theme in `nsh.json`, switching with light/dark mode.
//
// Shadow presets, focus rings, and color transitions have no style keys, so
// equivalent Tailwind classes (`shadow-xs`, `focus-visible:ring-3`,
// `transition-colors duration-150`) are used on the same native widget.

import { token, Text, split } from 'nsh'
import type { ViewStyle } from 'nsh'
import { Tooltip, Button as BaseButton } from 'nsh/base'
import type { ButtonProps } from 'nsh/base'

import { primaryFg, primary, bg, alpha, hover, whiteA } from '../../styles/theme'
import { Icon } from '../icons/Icon'
import type { IconName } from '../icons/Icon'

/** shadcn `rounded-md` (`--radius` 0.625rem minus 2px). */
export const RADIUS_MD = 8

/** shadcn `variant`:
 * - `default`: primary background (`bg-primary`);
 * - `secondary`: secondary background (`bg-secondary`);
 * - `outline`: bordered (`border bg-background shadow-xs`);
 * - `ghost`: transparent, background on hover;
 * - `destructive`: destructive action (`bg-destructive text-white`). */
export type Variant = 'default' | 'secondary' | 'outline' | 'ghost' | 'destructive'

/** Button sizes:
 * - `xs`: `h-6 px-2 gap-1 text-xs`;
 * - `compact`: like `xs`, with a 28pt height and 14pt text line height;
 * - `sm`: `h-8 px-3 gap-1.5`;
 * - `default`: `h-9 px-4 gap-2`;
 * - `lg`: `h-10 px-6 gap-2`;
 * - `icon-xs`: `size-6`; `icon-sm`: `size-8`; `icon`: `size-9`; `icon-lg`: `size-10`. */
export type Size =
  | 'xs'
  | 'compact'
  | 'sm'
  | 'default'
  | 'lg'
  | 'icon-xs'
  | 'icon-sm'
  | 'icon'
  | 'icon-lg'

function sizeHeight(size: Size): number {
  switch (size) {
    case 'xs':
    case 'icon-xs':
      return 24
    case 'compact':
      return 28
    case 'sm':
    case 'icon-sm':
      return 32
    case 'default':
    case 'icon':
      return 36
    case 'lg':
    case 'icon-lg':
      return 40
  }
}

function isIcon(size: Size): boolean {
  return size === 'icon-xs' || size === 'icon-sm' || size === 'icon' || size === 'icon-lg'
}

function isSmallText(size: Size): boolean {
  return size === 'xs' || size === 'compact'
}

/** Icon side length (shadcn `[&_svg]:size-4`, `size-3` for small buttons). */
export function glyphSize(size: Size): number {
  return isSmallText(size) || size === 'icon-xs' ? 12 : 16
}

function textSize(size: Size): number {
  return isSmallText(size) ? 12 : 14
}

/** Text / icon color for a variant (reading subscribes to appearance). */
export function foreground(variant: Variant): string {
  switch (variant) {
    case 'default':
      return primaryFg()
    case 'secondary':
      return token('secondary-foreground')
    case 'outline':
    case 'ghost':
      return token('foreground')
    case 'destructive':
      return '#ffffffff'
  }
}

/** Join class names, skipping falsy values. */
function cx(...parts: Array<string | null | undefined | false>): string {
  return parts.filter(Boolean).join(' ')
}

/** Shell classes: color transition (300ms for `default`/`outline`, 150ms otherwise),
 * focus ring (`ring-3`, 50% `ring`), plus `shadow-xs` for `outline`. */
function shellClass(variant: Variant): string {
  const slow = variant === 'default' || variant === 'outline'
  return cx(
    'transition-colors',
    slow ? 'duration-300' : 'duration-150',
    'focus-visible:ring-3 focus-visible:ring-ring/50',
    variant === 'outline' && 'shadow-xs',
  )
}

/** Shell box: size, border radius, and variant background (reads tokens, reacts to appearance). */
function shellStyle(variant: Variant, size: Size): ViewStyle {
  const h = sizeHeight(size)
  const box: ViewStyle = {
    flexDirection: 'row',
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    height: h,
    borderRadius: RADIUS_MD,
  }
  if (isIcon(size)) {
    box.width = h
  } else {
    const [pad, gap] = isSmallText(size)
      ? [8, 4]
      : size === 'sm'
        ? [12, 6]
        : size === 'lg'
          ? [24, 8]
          : [16, 8]
    box.paddingHorizontal = pad
    box.gap = gap
  }
  switch (variant) {
    case 'default':
      box.backgroundColor = primary()
      break
    case 'secondary':
      box.backgroundColor = token('secondary')
      break
    case 'outline':
      box.borderWidth = 1
      box.borderColor = token('border')
      box.backgroundColor = bg()
      break
    case 'ghost':
      break
    case 'destructive':
      box.backgroundColor = token('destructive')
      break
  }
  return box
}

/** Variant hover background. */
function shellHover(variant: Variant): ViewStyle {
  switch (variant) {
    case 'default':
      return { backgroundColor: alpha(primary(), 0.9) }
    case 'secondary':
      return { backgroundColor: alpha(token('secondary'), 0.8) }
    case 'outline':
    case 'ghost':
      return { backgroundColor: hover() }
    case 'destructive':
      return { backgroundColor: alpha(token('destructive'), 0.9) }
  }
}

const ACTIVE: ViewStyle = { opacity: 0.8 }

const DISABLED: ViewStyle = { opacity: 0.5 }

export interface TipProps {
  /** Tooltip text. */
  text: string
}

/** Tooltip bubble (nsh/base `Tooltip`, appears above after 500ms hover on desktop).
 * Styled like shadcn TooltipContent: `rounded-md bg-foreground px-3 py-1.5 text-xs
 * text-background`. Attach to a View via `tooltip={<Tip text="..." />}`. */
export function Tip(props: TipProps) {
  return (
    <Tooltip
      offset={6}
      style={{
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: RADIUS_MD,
        backgroundColor: token('foreground'),
      }}
    >
      <Text style={{ fontSize: 12, lineHeight: 12, color: token('background') }}>{props.text}</Text>
    </Tooltip>
  )
}

/** Shared optional tooltip prop for buttons. */
export interface TipOption {
  /** Tooltip text (like Rust `tipped(button, text)`): attaches a [`Tip`]. */
  tip?: string | null
}

export interface ButtonShellProps extends ButtonProps, TipOption {
  variant: Variant
  size: Size
}

const SHELL_KEYS = [
  'variant',
  'size',
  'tip',
  'tooltip',
  'class',
  'style',
  'hoverStyle',
  'activeStyle',
  'disabledStyle',
] as const

/** Styled button shell (size, background, state styles) with caller-provided children.
 * Remaining `Button` props pass through; `style` / `class` / state styles layer on top. */
export function ButtonShell(props: ButtonShellProps) {
  const [own, rest] = split(props, SHELL_KEYS)
  return (
    <BaseButton
      {...rest}
      class={cx(shellClass(own.variant), own.class)}
      style={[shellStyle(own.variant, own.size), own.style]}
      hoverStyle={[shellHover(own.variant), own.hoverStyle]}
      activeStyle={[ACTIVE, own.activeStyle]}
      disabledStyle={[DISABLED, own.disabledStyle]}
      tooltip={own.tip !== null && own.tip !== undefined ? <Tip text={own.tip} /> : own.tooltip}
    />
  )
}

export interface TextButtonProps extends Omit<ButtonProps, 'children'>, TipOption {
  variant: Variant
  size: Size
  /** Optional leading icon. */
  glyph?: IconName | null
  /** Button text and accessibility label. */
  label: string
}

/** Text button with optional leading icon (shadcn `<Button><Icon />Text</Button>`). */
export function TextButton(props: TextButtonProps) {
  const [own, rest] = split(props, ['glyph', 'label'] as const)
  return (
    <ButtonShell accessibilityLabel={own.label} {...rest}>
      <If when={own.glyph}>
        {(glyph) => (
          <Icon name={glyph()} size={glyphSize(props.size)} color={foreground(props.variant)} />
        )}
      </If>
      <Text
        style={{
          fontSize: textSize(props.size),
          lineHeight: props.size === 'compact' ? 14 : textSize(props.size),
          fontWeight: '500',
          color: foreground(props.variant),
        }}
      >
        {own.label}
      </Text>
    </ButtonShell>
  )
}

export interface OnDarkButtonProps extends ButtonProps, TipOption {
  /** Side length. */
  side: number
}

/** Ghost button for the full-screen player (white icons on dark background): 8% white
 * on hover, square with [`RADIUS_MD`] corners like other buttons; `side` is the length. */
export function OnDarkButton(props: OnDarkButtonProps) {
  const [own, rest] = split(props, [
    'side',
    'tip',
    'tooltip',
    'class',
    'style',
    'hoverStyle',
    'activeStyle',
  ] as const)
  return (
    <BaseButton
      {...rest}
      class={cx(
        'transition-colors duration-150 focus-visible:ring-3 focus-visible:ring-white/40',
        own.class,
      )}
      style={[
        {
          width: own.side,
          height: own.side,
          flexShrink: 0,
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: RADIUS_MD,
        },
        own.style,
      ]}
      hoverStyle={[{ backgroundColor: whiteA(0.08) }, own.hoverStyle]}
      activeStyle={[{ opacity: 0.6 }, own.activeStyle]}
      tooltip={own.tip !== null && own.tip !== undefined ? <Tip text={own.tip} /> : own.tooltip}
    />
  )
}

export interface IconButtonProps extends Omit<ButtonProps, 'children'>, TipOption {
  /** Icon name (may vary with state). */
  name: IconName
  /** Icon side length: <= 12 -> `icon-xs` (24), <= 16 -> `icon-sm` (32), larger -> `icon` (36). */
  size: number
  /** Accessibility label. */
  label: string
  /** Icon color (reading a token tracks appearance). */
  tint: string
}

function iconShape(size: number): Size {
  return size <= 12 ? 'icon-xs' : size <= 16 ? 'icon-sm' : 'icon'
}

/** Icon button (ghost, background only on hover). `size` is the icon side length;
 * button size follows shadcn: <= 12 -> `icon-xs` (24), <= 16 -> `icon-sm` (32),
 * larger -> `icon` (36). */
export function IconButton(props: IconButtonProps) {
  const [own, rest] = split(props, ['name', 'size', 'label', 'tint'] as const)
  return (
    <ButtonShell
      variant="ghost"
      size={iconShape(own.size)}
      accessibilityLabel={own.label}
      {...rest}
    >
      <Icon name={own.name} size={own.size} color={own.tint} />
    </ButtonShell>
  )
}

export interface PillButtonProps extends Omit<ButtonProps, 'children'>, TipOption {
  glyph: IconName
  label: string
}

/** Primary action button (shadcn `default`), e.g. "Play". */
export function PillButton(props: PillButtonProps) {
  return <TextButton variant="default" size="default" {...props} />
}

/** Secondary action button (shadcn `outline`). */
export function OutlineButton(props: PillButtonProps) {
  return <TextButton variant="outline" size="default" {...props} />
}
