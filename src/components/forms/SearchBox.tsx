import { View } from 'nsh'

import { faint } from '../../styles/theme'
import { Icon } from '../icons/Icon'
import { TextInput } from '../ui/TextInput'

/** Search input with a magnifying glass icon (native Input has no leading slot: left padding reserves space). */
export function SearchBox(props: {
  label: string
  placeholder: string
  width?: number
  initial?: string
  onChange: (v: string) => void
}) {
  return (
    <View
      style={[
        { height: 32 },
        props.width !== null && props.width !== undefined
          ? { width: props.width }
          : { flex: 1, minWidth: 0 },
      ]}
    >
      <TextInput
        small
        accessibilityLabel={props.label}
        placeholder={props.placeholder}
        defaultValue={props.initial ?? ''}
        desktop={{ windowDrag: false }}
        style={{ width: '100%', height: '100%', paddingLeft: 26 }}
        onChange={(e) => props.onChange(e.value)}
      />
      <View
        style={{
          position: 'absolute',
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
          flexDirection: 'row',
          alignItems: 'center',
          paddingLeft: 9,
          pointerEvents: 'none',
        }}
      >
        <Icon name="search" size={14} color={faint()} />
      </View>
    </View>
  )
}
