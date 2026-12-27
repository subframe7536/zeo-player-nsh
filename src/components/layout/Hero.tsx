import { View, Text } from 'nsh'
import type { JSX, StyleProp, ViewStyle } from 'nsh'
import { Button } from 'nsh/base'
import { t } from 'nsh/i18n'

import { PAGE_X, PAGE_HEADER_PB, hover, mutedFg, primary, fg } from '../../styles/theme'
import { Icon } from '../icons/Icon'
import { OutlineButton, PillButton } from '../ui/Button'

export interface HeroProps {
  eyebrow: string
  /** Cover or avatar (omitted when "Show covers in lists" is off). */
  art?: JSX.Element
  title: string
  subtitle: string
  meta: string
  onBack: () => void
  onPlay: () => void
  onShuffle?: () => void
  actions?: JSX.Element
  /** Style applied to non-art header elements (back button, text column, children)
   * so a `sharedElement` cover in `art` stays at full opacity during transitions. */
  contentStyle?: StyleProp<ViewStyle>
  /** Below the header (column headers). */
  children?: JSX.Element
}

/** Large detail page header: cover/avatar, eyebrow, title, subtitle, meta, and play button. */
export function Hero(props: HeroProps) {
  return (
    <View
      desktop={{ windowDrag: true }}
      style={{ paddingHorizontal: PAGE_X, paddingBottom: PAGE_HEADER_PB, gap: 16 }}
    >
      <View
        desktop={{ windowDrag: false }}
        style={[{ alignSelf: 'flex-start', marginLeft: -8 }, props.contentStyle]}
      >
        <Button
          accessibilityLabel={t('common.back')}
          onPress={() => props.onBack()}
          hoverStyle={{ backgroundColor: hover() }}
          activeStyle={{ opacity: 0.6 }}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 2,
            height: 28,
            paddingLeft: 4,
            paddingRight: 10,
            borderRadius: 8,
          }}
        >
          <Icon name="chevronLeft" size={16} color={mutedFg()} />
          <Text style={{ fontSize: 13, lineHeight: 13, color: mutedFg() }}>{t('common.back')}</Text>
        </Button>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 24 }}>
        {props.art}
        <View style={[{ flex: 1, minWidth: 0 }, props.contentStyle]}>
          <Text
            class="transition-colors duration-300"
            style={{
              fontSize: 11,
              lineHeight: 11,
              fontWeight: '600',
              letterSpacing: 0.8,
              color: primary(),
            }}
          >
            {props.eyebrow}
          </Text>
          <Text
            style={{ numberOfLines: 2, fontSize: 32, fontWeight: '700', color: fg(), marginTop: 8 }}
          >
            {props.title}
          </Text>
          <Text
            style={{
              numberOfLines: 1,
              fontSize: 15,
              lineHeight: 15,
              fontWeight: '500',
              color: fg(),
              marginTop: 8,
            }}
          >
            {props.subtitle}
          </Text>
          <Text
            style={{
              numberOfLines: 1,
              fontSize: 13,
              lineHeight: 13,
              color: mutedFg(),
              marginTop: 6,
            }}
          >
            {props.meta}
          </Text>
          <View
            desktop={{ windowDrag: false }}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 16 }}
          >
            <PillButton glyph="play" label={t('common.play')} onPress={() => props.onPlay()} />
            <If when={props.onShuffle}>
              <OutlineButton
                glyph="shuffle"
                label={t('browse.shuffle')}
                onPress={() => props.onShuffle?.()}
              />
            </If>
            {props.actions}
          </View>
        </View>
      </View>
      <If when={props.children !== undefined}>
        <View style={props.contentStyle}>{props.children}</View>
      </If>
    </View>
  )
}
