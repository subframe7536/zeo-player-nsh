import { signal, Text, View } from 'nsh'
import { MenuItem, MenuSeparator } from 'nsh/base'
import type { Placement } from 'nsh/base'

import { border, popover, hover, mutedFg, fg } from '../../styles/theme'
import { Icon } from '../icons/Icon'
import type { IconName } from '../icons/Icon'

function menuOrigin(placement: Placement): string {
  switch (placement) {
    case 'top':
      return 'origin-bottom-left'
    case 'left':
      return 'origin-right'
    case 'right':
      return 'origin-left'
    default:
      return 'origin-top-left'
  }
}

function menuOffset(placement: Placement): string {
  switch (placement) {
    case 'top':
      return 'translate-y-1.5'
    case 'left':
      return 'translate-x-1.5'
    case 'right':
      return '-translate-x-1.5'
    default:
      return '-translate-y-1.5'
  }
}

/** Shared shadcn-style directional popup entrance/exit motion (fade + scale + slide from anchor).
 * Updates origin and slide direction from `onPosition` when the menu flips to another side. */
export function menuMotion() {
  const side = signal<Placement>('bottom')
  return {
    popupClass: () => `shadow-lg transition-all duration-150 ease-out ${menuOrigin(side())}`,
    popupStartingClass: () => `opacity-0 scale-95 ${menuOffset(side())}`,
    popupEndingClass: () => `opacity-0 scale-95 ${menuOffset(side())}`,
    onPosition: (e: { placement: Placement }) => side.set(e.placement),
  }
}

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
