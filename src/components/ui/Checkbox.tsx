// Checkbox: nsh/base `Checkbox` (checked / unchecked / indeterminate tri-state,
// keyboard activation, accessibility) styled like shadcn Checkbox: 16 pt square
// (`rounded-[4px] border shadow-xs`), primary fill + check/minus icon (10 pt,
// primary foreground) when checked/indeterminate, 6 pt hit slop around indicator.

import { split, View } from 'nsh'
import { Checkbox as BaseCheckbox } from 'nsh/base'
import type { CheckboxProps as BaseCheckboxProps } from 'nsh/base'

import { border, primary, primaryFg } from '../../styles/theme'
import { Icon } from '../icons/Icon'

export interface CheckboxProps extends Omit<
  BaseCheckboxProps,
  'checked' | 'indeterminate' | 'onChange' | 'indicator'
> {
  /** Whether checked (read from caller state). */
  checked: boolean
  /** Whether indeterminate (takes precedence over `checked`). */
  indeterminate?: boolean
  /** Accessibility label. */
  label: string
  /** Target value requested on press (indeterminate/unchecked -> `true`, checked -> `false`). */
  onChange: (next: boolean) => void
}

/** Tri-state checkbox: `checked` and `indeterminate` are controlled by caller
 * (`indeterminate` takes precedence); `label` is the accessibility label; `onChange`
 * receives the target value on press (indeterminate/unchecked -> `true`, checked -> `false`). */
export function Checkbox(props: CheckboxProps) {
  const [own, rest] = split(props, [
    'checked',
    'indeterminate',
    'label',
    'onChange',
    'style',
    'indicatorClass',
    'indicatorStyle',
  ] as const)
  return (
    <BaseCheckbox
      accessibilityLabel={own.label}
      hitSlop={6}
      {...rest}
      checked={own.checked}
      indeterminate={own.indeterminate ?? false}
      style={[{ alignItems: 'center', justifyContent: 'center' }, own.style]}
      // Primary fill/border for checked/indeterminate applied directly by state
      // (skipped when disabled): indicator `checked:` class variants in TS do not
      // follow controlled state.
      indicatorClass={['shadow-xs transition-colors duration-150', own.indicatorClass ?? ''].join(
        ' ',
      )}
      indicatorStyle={[
        {
          width: 16,
          height: 16,
          borderRadius: 4,
          borderWidth: 1,
          borderColor: border(),
          backgroundColor: 'transparent',
          alignItems: 'center',
          justifyContent: 'center',
        },
        (own.checked || own.indeterminate) && !props.disabled
          ? { backgroundColor: primary(), borderColor: primary() }
          : null,
        own.indicatorStyle,
      ]}
      indicator={
        own.indeterminate ? (
          <Icon name="minus" size={10} color={primaryFg()} />
        ) : own.checked ? (
          <Icon name="check" size={10} color={primaryFg()} />
        ) : (
          <View />
        )
      }
      onChange={(e) => own.onChange(e.checked)}
    />
  )
}
