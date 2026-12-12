import { Text } from 'nsh'

import { fg } from '../../styles/theme'

export function SectionTitle(props: { title: string }) {
  return (
    <Text style={{ fontSize: 20, lineHeight: 20, fontWeight: '700', color: fg() }}>
      {props.title}
    </Text>
  )
}
