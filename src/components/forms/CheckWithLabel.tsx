import { View, Text } from 'nsh'

import { fg } from '../../styles/theme'
import { Checkbox } from '../ui/Checkbox'

/** Labeled checkbox (toggled by the box; the text is descriptive only). */
export function CheckWithLabel(props: {
  label: string
  checked: boolean
  onChange: (v: boolean) => void
  size?: number
}) {
  const size = props.size ?? 12
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Checkbox checked={props.checked} label={props.label} onChange={props.onChange} />
      <Text style={{ fontSize: size, lineHeight: size, color: fg() }}>{props.label}</Text>
    </View>
  )
}
