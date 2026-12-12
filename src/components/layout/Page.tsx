// Page scaffold: page header (optional back button, large title, subtitle,
// right actions) and empty state.

import { split, View, Text } from 'nsh'
import type { ViewProps, JSX } from 'nsh'
import { t } from 'nsh/i18n'

import {
  PAGE_X,
  PAGE_HEADER_PB,
  PAGE_TITLE,
  fg,
  mutedFg,
  BAR_SPACE,
  muted,
} from '../../styles/theme'
import { Icon } from '../icons/Icon'
import type { IconName } from '../icons/Icon'
import { ButtonShell } from '../ui/Button'

export interface PageHeaderProps extends Omit<ViewProps, 'children'> {
  title: string
  subtitle: string
  /** Back callback (no back button if omitted). */
  onBack?: (() => void) | null
  /** Right-side actions. */
  actions?: JSX.Element
}

/** Page header: optional back button, large title, subtitle, right actions; entire bar drags the window. */
export function PageHeader(props: PageHeaderProps) {
  const [own, rest] = split(props, [
    'title',
    'subtitle',
    'onBack',
    'actions',
    'style',
    'desktop',
  ] as const)
  // No top padding and leading-none title: top of title aligns with top of sidebar search box.
  return (
    <View
      {...rest}
      desktop={{ windowDrag: true, ...own.desktop }}
      style={[
        {
          flexDirection: 'row',
          alignItems: 'flex-end',
          gap: 16,
          paddingHorizontal: PAGE_X,
          paddingBottom: PAGE_HEADER_PB,
        },
        own.style,
      ]}
    >
      <View style={{ flex: 1, minWidth: 0, gap: 8 }}>
        <If when={own.onBack}>{(onBack) => <BackButton onBack={onBack()} />}</If>
        <Text
          style={{
            numberOfLines: 1,
            fontSize: PAGE_TITLE,
            lineHeight: PAGE_TITLE,
            fontWeight: '700',
            color: fg(),
          }}
        >
          {own.title}
        </Text>
        <Text style={{ numberOfLines: 1, fontSize: 13, lineHeight: 13, color: mutedFg() }}>
          {own.subtitle}
        </Text>
      </View>
      <If when={own.actions !== null && own.actions !== undefined}>
        <View desktop={{ windowDrag: false }} style={{ flexDirection: 'row', gap: 8 }}>
          {own.actions}
        </View>
      </If>
    </View>
  )
}

/** shadcn ghost / sm with tighter left padding for the icon so text aligns left with the title. */
function BackButton(props: { onBack: () => void }) {
  return (
    <View desktop={{ windowDrag: false }} style={{ alignSelf: 'flex-start', marginLeft: -8 }}>
      <ButtonShell
        variant="ghost"
        size="sm"
        style={{ paddingLeft: 6, gap: 2 }}
        accessibilityLabel={t('common.back')}
        onPress={() => props.onBack()}
      >
        <Icon name="chevronLeft" size={16} color={mutedFg()} />
        <Text style={{ fontSize: 13, lineHeight: 13, fontWeight: '500', color: mutedFg() }}>
          {t('common.back')}
        </Text>
      </ButtonShell>
    </View>
  )
}

export interface EmptyStateProps extends ViewProps {
  icon: IconName
  title: string
  body: string
}

/** Empty state (centered icon + title + description). */
export function EmptyState(props: EmptyStateProps) {
  const [own, rest] = split(props, ['icon', 'title', 'body', 'style', 'children'] as const)
  return (
    <View
      {...rest}
      style={[
        {
          flex: 1,
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          padding: 32,
          paddingBottom: BAR_SPACE,
        },
        own.style,
      ]}
    >
      <View
        style={{
          width: 64,
          height: 64,
          borderRadius: 18,
          backgroundColor: muted(),
          alignItems: 'center',
          justifyContent: 'center',
          marginBottom: 8,
        }}
      >
        <Icon name={own.icon} size={28} color={mutedFg()} />
      </View>
      <Text style={{ fontSize: 16, lineHeight: 16, fontWeight: '600', color: fg() }}>
        {own.title}
      </Text>
      <Text style={{ fontSize: 13, color: mutedFg(), textAlign: 'center', maxWidth: 360 }}>
        {own.body}
      </Text>
      {own.children}
    </View>
  )
}
