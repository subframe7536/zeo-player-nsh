// Play queue: popover opened from the player bar button (shadcn Popover style), aligned above-right.
// Lists the current queue with the playing track highlighted; clicking a row jumps to it.

import { windowSize, View } from 'nsh'
import type { Signal } from 'nsh'
import { Popover } from 'nsh/base'
import { t } from 'nsh/i18n'

import { Icon } from '../../components/icons/Icon'
import { RADIUS_MD, Tip } from '../../components/ui/Button'
import { border, popover, hover, primary, mutedFg } from '../../styles/theme'

import { QueuePanel } from './QueuePanel'

/** Queue button and its popover. `open` is owned by the caller (also read for button highlight). */
export function QueueButton(props: { open: Signal<boolean> }) {
  const open = props.open
  // Plain View trigger because Popover handles presses (nsh/base Button consumes press events).
  return (
    <Popover
      open={open()}
      onOpenChange={(e) => open.set(e.open)}
      placement="top"
      align="end"
      offset={12}
      margin={8}
      popupStyle={{
        // Width tracks window width so narrow windows don't clip horizontal margins.
        width: Math.min(340, Math.max(240, windowSize().width - 40)),
        borderRadius: RADIUS_MD,
        borderWidth: 1,
        borderColor: border(),
        backgroundColor: popover(),
        overflow: 'hidden',
      }}
      popupClass="shadow-md"
      trigger={
        <View
          role="button"
          accessibilityLabel={t('queue.title')}
          tooltip={<Tip text={t('queue.title')} />}
          class="transition-colors duration-150"
          style={{
            width: 32,
            height: 32,
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: RADIUS_MD,
            backgroundColor: open() ? hover() : undefined,
          }}
          hoverStyle={{ backgroundColor: hover() }}
          activeStyle={{ opacity: 0.8 }}
        >
          <Icon name="queue" size={16} color={open() ? primary() : mutedFg()} />
        </View>
      }
    >
      <If when={open()}>
        <QueuePanel open={open} />
      </If>
    </Popover>
  )
}
