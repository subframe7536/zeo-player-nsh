import { View } from 'nsh'

import { mutedFg } from '../../styles/theme'
import { Icon } from '../icons/Icon'
import type { IconName } from '../icons/Icon'

import { ButtonShell, IconButton } from './Button'

/** Outlined toolbar icon button (shows tooltip on hover). */
export function ToolButton(props: {
  glyph: IconName
  label: string
  disabled?: boolean
  onPress: () => void
}) {
  return (
    <ButtonShell
      variant="outline"
      size="icon-sm"
      accessibilityLabel={props.label}
      disabled={props.disabled}
      tip={props.label}
      onPress={() => props.onPress()}
    >
      <Icon name={props.glyph} size={14} color={mutedFg()} />
    </ButtonShell>
  )
}

/** Close button in the top-right corner of a dialog: matches EditInfoDialog close icon size. */
export function CornerClose(props: { label: string; onPress: () => void }) {
  return (
    <View style={{ position: 'absolute', top: 12, right: 12 }}>
      <IconButton
        name="close"
        size={16}
        label={props.label}
        tint={mutedFg()}
        onPress={props.onPress}
      />
    </View>
  )
}
