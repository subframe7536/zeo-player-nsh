// Form and dialog shadcn/ui styling: Select trigger, Dialog content, Tabs strip.
// Behavior comes from nsh/base `Select` / `Tabs` / `Tab` / `Dialog`; sizing,
// spacing, and radii match shadcn, with theme colors (light/dark).
// Text inputs live in `./TextInput` (`TextInput` / `TextArea`).

import { split, colorScheme, token, Text } from 'nsh'
import { Tabs, Tab } from 'nsh/base'
import type { TabsProps, TabProps } from 'nsh/base'

import { RADIUS_LG, cx } from '../../styles/control'
import { muted, border, fg, mutedFg } from '../../styles/theme'
import { Icon } from '../icons/Icon'
import type { IconName } from '../icons/Icon'

import { RADIUS_MD } from './Button'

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
