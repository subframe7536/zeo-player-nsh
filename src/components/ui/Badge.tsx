import { View, Text } from 'nsh'

import { alpha, primary, muted, mutedFg } from '../../styles/theme'

/** Small badge inside a card (source, best match, duration match). */
export function Badge(props: { label: string; accent?: boolean }) {
  return (
    <View
      style={{
        paddingHorizontal: 5,
        paddingVertical: 1,
        borderRadius: 4,
        backgroundColor: props.accent ? alpha(primary(), 0.14) : muted(),
      }}
    >
      <Text
        style={{
          fontSize: 10,
          lineHeight: 12,
          fontWeight: '500',
          color: props.accent ? primary() : mutedFg(),
        }}
      >
        {props.label}
      </Text>
    </View>
  )
}
