import { View, Text } from 'nsh'

import { border, mutedFg, qualityColor } from '../../styles/theme'
import { W_FORMAT } from '../tracks/columns'

/** Format pill (left-aligned in fixed column); renders nothing if empty. */
export function FormatCell(props: { value: string }) {
  return (
    <View style={{ width: W_FORMAT, alignItems: 'flex-start' }}>
      <If when={props.value !== ''}>
        <View
          style={{
            height: 18,
            paddingHorizontal: 5,
            justifyContent: 'center',
            borderRadius: 4,
            borderWidth: 1,
            borderColor: border(),
          }}
        >
          <Text
            style={{
              fontSize: 10,
              lineHeight: 10,
              fontWeight: '600',
              letterSpacing: 0.4,
              color: mutedFg(),
            }}
          >
            {props.value}
          </Text>
        </View>
      </If>
    </View>
  )
}

function Badge(props: { text: string; color: string }) {
  return (
    <View
      style={{
        height: 14,
        paddingHorizontal: 4,
        flexShrink: 0,
        justifyContent: 'center',
        borderRadius: 3,
        borderWidth: 1,
        borderColor: props.color,
      }}
    >
      <Text
        style={{
          fontSize: 9,
          lineHeight: 9,
          fontWeight: '600',
          letterSpacing: 0.3,
          color: props.color,
        }}
      >
        {props.text}
      </Text>
    </View>
  )
}

/** CUE track badge: 14 pt outlined pill matching quality badges. */
export function CueBadge() {
  return <Badge text="CUE" color={mutedFg()} />
}

/** Audio quality badge (HQ green / SQ blue / Hi-Res amber). */
export function QualityBadge(props: { tag: string }) {
  return <Badge text={props.tag} color={qualityColor(props.tag)} />
}
