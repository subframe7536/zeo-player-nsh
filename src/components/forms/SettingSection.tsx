import { View, Text } from 'nsh'
import type { JSX } from 'nsh'

import { fg, mutedFg } from '../../styles/theme'
import { Switch } from '../ui/Switch'

import { ControlRow } from './Fields'

/** Settings section: title, description, top-right action, and content (no card wrapper). */
export function SettingSection(props: {
  title: string
  body: string
  action?: JSX.Element
  children?: JSX.Element
  style?: object
}) {
  return (
    <View style={[{ width: '100%', gap: 16 }, props.style ?? null]}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 16 }}>
        <View style={{ flex: 1, minWidth: 240, gap: 6 }}>
          <Text style={{ fontSize: 15, lineHeight: 15, fontWeight: '600', color: fg() }}>
            {props.title}
          </Text>
          <Text style={{ fontSize: 13, color: mutedFg() }}>{props.body}</Text>
        </View>
        {/* `marginLeft: auto`: keeps action right-aligned even when title wraps it onto a second row. */}
        <If when={props.action !== null && props.action !== undefined}>
          <View style={{ flexDirection: 'row', gap: 8, marginLeft: 'auto' }}>{props.action}</View>
        </If>
      </View>
      {props.children}
    </View>
  )
}

/** Single-line note (operation result); hidden when empty. */
export function Note(props: { text: string }) {
  return (
    <If when={props.text !== ''}>
      <Text style={{ fontSize: 12, lineHeight: 12, color: mutedFg() }}>{props.text}</Text>
    </If>
  )
}

/** Switch row: title + description + right-aligned switch. */
export function PrefRow(props: {
  title: string
  desc: string
  checked: boolean
  onChange: (v: boolean) => void
}) {
  return (
    <ControlRow title={props.title} desc={props.desc}>
      <Switch checked={props.checked} label={props.title} onChange={props.onChange} />
    </ControlRow>
  )
}
