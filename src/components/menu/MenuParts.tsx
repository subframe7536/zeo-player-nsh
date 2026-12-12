import { View, Text } from 'nsh'
import { MenuItem, MenuSeparator } from 'nsh/base'

import { border, popover, hover, mutedFg, fg } from '../../styles/theme'
import { Icon } from '../icons/Icon'
import type { IconName } from '../icons/Icon'

/** Shared menu popup style (dropdowns, context menus, submenus). */
export function popupStyle(min: number, maxH = 420) {
  return {
    minWidth: min,
    maxHeight: maxH,
    padding: 4,
    borderRadius: 10,
    overflow: 'hidden' as const,
    borderWidth: 1,
    borderColor: border(),
    backgroundColor: popover(),
  }
}

/** Menu item row: optional icon + label. */
export function RowContent(props: { glyph?: IconName | null; label: string }) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 6,
      }}
      hoverStyle={{ backgroundColor: hover() }}
      activeStyle={{ backgroundColor: hover() }}
    >
      <If when={props.glyph}>{(glyph) => <Icon name={glyph()} size={15} color={mutedFg()} />}</If>
      <Text style={{ flex: 1, numberOfLines: 1, fontSize: 13, lineHeight: 13, color: fg() }}>
        {props.label}
      </Text>
    </View>
  )
}

/** Single menu item. */
export function Item(props: {
  label: string
  glyph?: IconName | null
  onSelect: () => void
  checked?: boolean
}) {
  return (
    <MenuItem
      accessibilityLabel={props.label}
      checked={props.checked}
      onSelect={() => props.onSelect()}
    >
      <RowContent glyph={props.glyph} label={props.label} />
    </MenuItem>
  )
}

export function Separator() {
  return <MenuSeparator style={{ height: 1, marginVertical: 4, backgroundColor: border() }} />
}
