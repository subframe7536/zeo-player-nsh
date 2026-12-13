// Sidebar navigation row: icon + label, shared by navigation, settings, and playlists.

import { split, View, Text } from 'nsh'
import type { ViewProps } from 'nsh'

import { alpha, primary, sidebarFg, fg } from '../../styles/theme'
import { Icon } from '../icons/Icon'
import type { IconName } from '../icons/Icon'

export interface NavRowProps extends Omit<ViewProps, 'children' | 'onPress'> {
  glyph: IconName
  /** Label text and accessibility label (static string for nav, playlist name for playlists). */
  label: string
  /** Label line height in points. */
  labelLineHeight?: number
  /** Whether this is the active route. */
  selected: boolean
  onPress: () => void
}

/** A row in the sidebar: icon + label. Not a button — only indicates the active
 * route: no press feedback, and repeat clicks on the same item do not flicker. */
export function NavRow(props: NavRowProps) {
  const [own, rest] = split(props, [
    'glyph',
    'label',
    'labelLineHeight',
    'selected',
    'onPress',
    'style',
    'hoverStyle',
  ] as const)
  return (
    <View
      role="link"
      accessibilityLabel={own.label}
      {...rest}
      accessibilityState={{ selected: own.selected }}
      onPress={() => own.onPress()}
      style={[
        {
          width: '100%',
          height: 34,
          flexDirection: 'row',
          alignItems: 'center',
          // Icon center fixed at 30 pt (10 outer margin + 10 row padding + half of 20 pt
          // icon box), aligning with the left edge of the Library section heading.
          paddingLeft: 10,
          paddingRight: 10,
          gap: 10,
          borderRadius: 8,
          overflow: 'hidden',
          cursor: 'pointer',
          backgroundColor: own.selected ? alpha(primary(), 0.12) : 'transparent',
        },
        own.style,
      ]}
      hoverStyle={[{ backgroundColor: alpha(primary(), 0.08) }, own.hoverStyle]}
    >
      <View
        style={{
          width: 20,
          height: 20,
          flexShrink: 0,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Icon name={own.glyph} size={17} color={own.selected ? primary() : sidebarFg()} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text
          style={{
            numberOfLines: 1,
            fontSize: 14,
            lineHeight: own.labelLineHeight ?? 14,
            fontWeight: '500',
            color: own.selected ? fg() : sidebarFg(),
          }}
        >
          {own.label}
        </Text>
      </View>
    </View>
  )
}
