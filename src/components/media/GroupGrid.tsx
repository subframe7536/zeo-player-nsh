import { View, Text, List } from 'nsh'
import type { ListRef, StyleProp, ViewStyle } from 'nsh'
import { Button } from 'nsh/base'
import type { GroupJs } from 'zeo-core'

import {
  PAGE_X,
  CARD_PAD,
  hover,
  CARD_ART_GAP,
  CARD_RADIUS,
  STACK_GAP,
  fg,
  mutedFg,
  BAR_SPACE,
} from '../../styles/theme'
import { PageHeader } from '../layout/Page'
import { contentBreak } from '../tracks/columns'

/** Shared column count for Artists / Albums grids: 184px card cadence with `CARD_PAD` spacing. */
function gridColumns(): number {
  const width = contentBreak() - 2 * (PAGE_X - CARD_PAD)
  return Math.min(10, Math.max(2, Math.floor((width + CARD_PAD) / (184 + CARD_PAD))))
}

export function GridCard(props: { label: string; onPress: () => void; children: unknown }) {
  return (
    <Button
      accessibilityLabel={props.label}
      onPress={() => props.onPress()}
      hoverStyle={{ backgroundColor: hover() }}
      style={{ padding: CARD_PAD, gap: CARD_ART_GAP, borderRadius: CARD_RADIUS }}
    >
      {props.children as never}
    </Button>
  )
}

export function CardText(props: {
  title: string
  subtitle: string
  center?: boolean
  style?: StyleProp<ViewStyle>
}) {
  return (
    <View
      style={[
        {
          gap: STACK_GAP,
          paddingHorizontal: 2,
          alignItems: props.center ? 'center' : undefined,
        },
        props.style,
      ]}
    >
      <Text
        style={{ numberOfLines: 1, fontSize: 14, lineHeight: 14, fontWeight: '600', color: fg() }}
      >
        {props.title}
      </Text>
      <Text style={{ numberOfLines: 1, fontSize: 12, lineHeight: 12, color: mutedFg() }}>
        {props.subtitle}
      </Text>
    </View>
  )
}

export function GroupGrid(props: {
  groups: () => Array<GroupJs>
  testID?: string
  title: string
  subtitle: string
  hideHeader?: boolean
  headerStyle?: StyleProp<ViewStyle>
  card: (g: () => GroupJs) => unknown
  gridRef?: (ref: ListRef) => void
}) {
  return (
    <View testID={props.testID} style={{ flex: 1 }}>
      <List
        each={props.groups()}
        keyExtractor={(g) => g.key}
        numColumns={gridColumns()}
        estimatedItemSize={240}
        header={
          props.hideHeader ? undefined : (
            <PageHeader
              title={props.title}
              subtitle={props.subtitle}
              style={[{ marginHorizontal: -(PAGE_X - CARD_PAD) }, props.headerStyle]}
            />
          )
        }
        contentStyle={{ paddingHorizontal: PAGE_X - CARD_PAD, paddingBottom: BAR_SPACE }}
        style={{ flex: 1 }}
        ref={(list) => props.gridRef?.(list)}
      >
        {(g) => props.card(g) as never}
      </List>
    </View>
  )
}
