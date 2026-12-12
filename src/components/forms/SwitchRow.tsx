import { View, Text } from 'nsh'
import { Switch as BaseSwitch } from 'nsh/base'

import { muted, border, primary, fg } from '../../styles/theme'

/** Compact form switch (30x18 track + 12x12 thumb) + label. */
export function SwitchRow(props: {
  label: string
  checked: boolean
  onChange: (v: boolean) => void
}) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <BaseSwitch
        checked={props.checked}
        accessibilityLabel={props.label}
        onChange={(e) => props.onChange(e.checked)}
        trackClass="transition-colors duration-150 checked:bg-app-primary checked:border-app-primary"
        trackStyle={{
          width: 30,
          height: 18,
          padding: 2,
          borderRadius: 9999,
          backgroundColor: muted(),
          borderWidth: 1,
          borderColor: border(),
          ...(props.checked ? { backgroundColor: primary(), borderColor: primary() } : {}),
        }}
        thumbClass="shadow-sm transition-transform duration-150 checked:translate-x-[12px]"
        thumbStyle={[{ width: 12, height: 12, borderRadius: 9999, backgroundColor: '#ffffff' }]}
      />
      <Text style={{ fontSize: 13, lineHeight: 14, color: fg() }}>{props.label}</Text>
    </View>
  )
}
