// Form and dialog shadcn/ui styling: Select trigger, Dialog content, Tabs strip.
// Behavior comes from nsh/base `Select` / `Tabs` / `Tab` / `Dialog`; sizing,
// spacing, and radii match shadcn, with theme colors (light/dark).
// Text inputs live in `./TextInput` (`TextInput` / `TextArea`).

import { split } from 'nsh'
import { Switch as BaseSwitch } from 'nsh/base'
import type { SwitchProps as BaseSwitchProps } from 'nsh/base'

import { cx } from '../../styles/control'
import { muted, border, primary } from '../../styles/theme'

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
