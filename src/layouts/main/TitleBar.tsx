// Title bar: transparent, floating over the sidebar and content area, centering icon and title
// across the full window with equal horizontal padding (max of macOS traffic lights and Windows
// caption buttons) so narrow windows don't overlap them. Remaining area drags the window.

import { View, Image, Text } from 'nsh'
import { titleBar } from 'nsh/desktop'

import logo from '../../../resources/icon.svg'
import { controlsRight, topInset, fg } from '../../styles/theme'

export function TitleBar() {
  const inset = () => Math.max(titleBar().left, controlsRight()) + 12
  return (
    <View
      desktop={{ windowDrag: true }}
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        height: topInset(),
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: inset(),
      }}
    >
      <View style={{ flexDirection: 'row', flexShrink: 0, alignItems: 'center', gap: 8 }}>
        <Image src={logo} style={{ width: 18, height: 18, pointerEvents: 'none' }} />
        <Text
          style={{ flexShrink: 0, fontSize: 14, lineHeight: 14, fontWeight: '600', color: fg() }}
        >
          Zeo Player
        </Text>
      </View>
    </View>
  )
}
