import { View, Text, Image } from 'nsh'

import { useApp } from '../../hooks/useApp'
import { muted, mutedFg } from '../../styles/theme'

// --- Avatar / Grid Card -------------------------------------------------------

/** Circular avatar: cover or initial letter. Fills width as a square when `size` is omitted. */
export function Avatar(props: {
  cover: string | null
  name: string
  size?: number | null
  class?: string
}) {
  const { coverForAlways } = useApp().covers
  const glyph = () => (props.size !== null && props.size !== undefined ? props.size * 0.4 : 64)
  const src = () =>
    props.cover !== null && props.cover !== undefined
      ? coverForAlways(props.cover, props.size ?? 168)
      : null
  return (
    <View
      class={props.class}
      style={[
        {
          borderRadius: 9999,
          overflow: 'hidden',
          backgroundColor: muted(),
          alignItems: 'center',
          justifyContent: 'center',
        },
        props.size !== null && props.size !== undefined
          ? { width: props.size, height: props.size }
          : { width: '100%', aspectRatio: 1 },
      ]}
    >
      <Text style={{ fontSize: glyph(), lineHeight: glyph(), fontWeight: '600', color: mutedFg() }}>
        {Array.from(props.name)[0] ?? ''}
      </Text>
      <If when={src() !== null && src() !== undefined}>
        <Image
          src={src() ?? ''}
          style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, objectFit: 'cover' }}
        />
      </If>
    </View>
  )
}
