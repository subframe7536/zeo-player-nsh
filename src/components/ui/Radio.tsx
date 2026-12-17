// Radio: nsh/base `Radio` (keyboard activation, radio role, checked
// state) styled like shadcn/ui RadioGroup: 16 pt circular indicator (`border-input
// shadow-xs`, primary border + 8 pt primary dot when checked), 12 pt gap to label,
// `text-sm font-medium` label. Choice-card variant matches shadcn (`rounded-lg
// border p-3`, `border-primary bg-primary/5` when checked).

import { cleanup, context, keymap, split, View, token, Text } from 'nsh'
import type { JSX, ViewRef } from 'nsh'
import { Radio as BaseRadio } from 'nsh/base'
import type { RadioProps as BaseRadioProps } from 'nsh/base'

import { primary, fg, alpha, hover, mutedFg } from '../../styles/theme'

/** shadcn `rounded-lg` (`--radius` 0.625rem). */
const RADIUS_LG = 10

// NSH 0.10's RadioGroup writes a parent signal while mounting each Radio
// (see upstream.md). Settings groups have a fixed order for their lifetime.
interface Option {
  props: RadioItemProps
  ref?: ViewRef
}

const Options = context<Array<Option>>([])
type GroupProps = { children?: JSX.Element }

function Group(props: GroupProps & { cards?: boolean }) {
  const options: Array<Option> = []
  let unbind: (() => void) | undefined
  const blur = () => {
    unbind?.()
    unbind = undefined
  }
  cleanup(blur)
  const move = (step: number) => {
    const enabled = options.filter((o) => !o.props.disabled)
    const index = enabled.findIndex((o) => o.props.on)
    const next = enabled[(Math.max(0, index) + step + enabled.length) % enabled.length]
    if (next && !next.props.on) {
      next.props.pick()
      next.ref?.focus()
    }
  }
  const previous = () => move(-1)
  const next = () => move(1)
  return (
    <Options.Provider value={options}>
      <View
        role="radiogroup"
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          columnGap: props.cards ? 12 : 24,
          rowGap: 12,
        }}
        onFocusIn={() => {
          unbind = keymap.bind(
            { left: previous, up: previous, right: next, down: next },
            { forFocus: true, repeat: true },
          )
        }}
        onFocusOut={blur}
      >
        {props.children}
      </View>
    </Options.Provider>
  )
}

export function RadioGroupRow(props: GroupProps) {
  return <Group>{props.children}</Group>
}

export function RadioGroupCards(props: GroupProps) {
  return <Group cards>{props.children}</Group>
}

function useOption(props: RadioItemProps) {
  const options = Options()
  const option: Option = { props }
  options.push(option)
  cleanup(() => options.splice(options.indexOf(option), 1))
  return {
    ref: (ref: ViewRef) => (option.ref = ref),
    get focusable() {
      return (
        (options.find((o) => o.props.on && !o.props.disabled) ??
          options.find((o) => !o.props.disabled)) === option
      )
    },
  }
}

/** Circular radio indicator. */
function Indicator(props: { on: boolean }) {
  return (
    <View
      class="shadow-xs transition-colors duration-150"
      style={{
        width: 16,
        height: 16,
        flexShrink: 0,
        borderRadius: 9999,
        borderWidth: 1,
        borderColor: props.on ? primary() : token('input'),
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <View
        class="transition-colors duration-300"
        style={{
          width: 8,
          height: 8,
          borderRadius: 9999,
          backgroundColor: primary(),
          opacity: props.on ? 1 : 0,
        }}
      />
    </View>
  )
}

export interface RadioItemProps extends Omit<BaseRadioProps, 'checked' | 'onChange' | 'children'> {
  /** Whether selected. */
  on: boolean
  /** Label text and accessibility label. */
  label: string
  /** Select this item (press on unselected item or arrow-key focus). */
  pick: () => void
}

const BASE_KEYS = ['on', 'label', 'pick', 'class', 'style', 'disabledStyle'] as const

/** Radio option: indicator + label. */
export function RadioItem(props: RadioItemProps) {
  const option = useOption(props)
  const [own, rest] = split(props, BASE_KEYS)
  return (
    <BaseRadio
      accessibilityLabel={own.label}
      {...rest}
      {...option}
      checked={own.on}
      onChange={() => own.pick()}
      class={['focus-visible:ring-3 focus-visible:ring-ring/50', own.class ?? ''].join(' ')}
      disabledStyle={[{ opacity: 0.5 }, own.disabledStyle]}
      style={[{ flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 4 }, own.style]}
    >
      <Indicator on={own.on} />
      <Text style={{ fontSize: 14, lineHeight: 14, fontWeight: '500', color: fg() }}>
        {own.label}
      </Text>
    </BaseRadio>
  )
}

export interface RadioCardProps extends RadioItemProps {
  /** Description (hidden when empty). */
  hint: string
}

/** Choice card: indicator top-left, title + description on the right. */
export function RadioCard(props: RadioCardProps) {
  const option = useOption(props)
  const [own, rest] = split(props, [...BASE_KEYS, 'hint', 'checkedStyle', 'hoverStyle'] as const)
  return (
    <BaseRadio
      accessibilityLabel={own.label}
      {...rest}
      {...option}
      checked={own.on}
      onChange={() => own.pick()}
      class={[
        'focus-visible:ring-3 focus-visible:ring-ring/50 transition-colors duration-150',
        own.class ?? '',
      ].join(' ')}
      disabledStyle={[{ opacity: 0.5 }, own.disabledStyle]}
      style={[
        {
          flex: 1,
          minWidth: 160,
          flexDirection: 'row',
          alignItems: 'flex-start',
          gap: 12,
          padding: 12,
          borderRadius: RADIUS_LG,
          borderWidth: 1,
          borderColor: token('border'),
          backgroundColor: 'transparent',
        },
        own.style,
      ]}
      checkedStyle={[
        { borderColor: primary(), backgroundColor: alpha(primary(), 0.05) },
        own.checkedStyle,
      ]}
      hoverStyle={[{ backgroundColor: hover() }, own.hoverStyle]}
    >
      <Indicator on={own.on} />
      <View style={{ flex: 1, gap: 6 }}>
        <Text style={{ fontSize: 14, lineHeight: 16, fontWeight: '500', color: fg() }}>
          {own.label}
        </Text>
        <If when={own.hint !== ''}>
          <Text style={{ fontSize: 14, color: mutedFg() }}>{own.hint}</Text>
        </If>
      </View>
    </BaseRadio>
  )
}
