import { View, Text } from 'nsh'

import { mutedFg } from '../../styles/theme'

/** Right-aligned numeric value cell. */
export function ValueCell(props: { width: number; value: string }) {
  return (
    <View style={{ width: props.width, alignItems: 'flex-end' }}>
      <Text
        class="tabular-nums"
        style={{ numberOfLines: 1, fontSize: 13, lineHeight: 13, color: mutedFg() }}
      >
        {props.value}
      </Text>
    </View>
  )
}
