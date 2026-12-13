// Play queue: popover opened from the player bar button (shadcn Popover style), aligned above-right.
// Lists the current queue with the playing track highlighted; clicking a row jumps to it.

import { computed, untracked, View, windowSize, Text, List } from 'nsh'
import type { Signal } from 'nsh'
import { Button } from 'nsh/base'
import { t } from 'nsh/i18n'
import { Library, Player } from 'zeo-core'

import { Icon } from '../../components/icons/Icon'
import { Cover, CoverInitial, initialLetter } from '../../components/media/Cover'
import { IconButton, RADIUS_MD } from '../../components/ui/Button'
import { useApp } from '../../hooks/useApp'
import { formatTime } from '../../lib/format'
import {
  topInset,
  BAR_SPACE,
  STACK_GAP,
  fg,
  mutedFg,
  border,
  faint,
  hover,
  primary,
} from '../../styles/theme'
import { loopIcon } from '../player/loopIcon'

const ROW = 52

/** Last path segment (used as title for queued tracks not in the library). */
function lastSegment(path: string): string {
  return path.split(/[\\/]/).findLast(Boolean) ?? path
}

export function QueuePanel(props: { open: Signal<boolean> }) {
  const { queue, queueIndex, loopMode, cycleLoopMode } = useApp().player
  const count = computed(() => queue().length)
  // Index column width adapts to the digit count of the queue length.
  const numW = computed(() => Math.max(String(Math.max(count(), 1)).length * 8, 24))
  const current = queueIndex
  const start = Math.max(untracked(current), 0)
  return (
    <View
      style={{
        width: '100%',
        height: Math.min(560, Math.max(200, windowSize().height - topInset() - BAR_SPACE - 16)),
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          paddingHorizontal: 16,
          paddingTop: 12,
          paddingBottom: 8,
        }}
      >
        <View style={{ flex: 1, gap: STACK_GAP }}>
          <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: '600', color: fg() }}>
            {t('queue.title')}
          </Text>
          <Text class="tabular-nums" style={{ fontSize: 12, lineHeight: 12, color: mutedFg() }}>
            {count() === 0
              ? t('queue.emptyCount')
              : t('queue.position', { current: Math.max(current(), 0) + 1, total: count() })}
          </Text>
        </View>
        <If when={loopMode() === 'random'}>
          <IconButton
            name="refresh"
            size={14}
            label={t('queue.reshuffle')}
            tip={t('queue.reshuffle')}
            tint={fg()}
            disabled={count() < 2}
            onPress={() => Player.reshuffleQueue()}
          />
        </If>
        <IconButton
          name={loopIcon(loopMode())}
          size={14}
          label={t('player.loopMode')}
          tint={fg()}
          onPress={cycleLoopMode}
        />
        <IconButton
          name="close"
          size={13}
          label={t('queue.close')}
          tint={mutedFg()}
          onPress={() => props.open.set(false)}
        />
      </View>
      <View style={{ height: 1, backgroundColor: border() }} />
      <List
        each={queue()}
        keyExtractor={(_, i) => String(i)}
        estimatedItemSize={ROW}
        initialScrollIndex={start}
        contentStyle={{ paddingHorizontal: 8, paddingBottom: 8 }}
        style={{ flex: 1 }}
        empty={
          <View style={{ height: 160, alignItems: 'center', justifyContent: 'center', gap: 8 }}>
            <Icon name="queue" size={26} color={faint()} />
            <Text style={{ fontSize: 13, lineHeight: 13, color: mutedFg() }}>
              {t('queue.emptyTitle')}
            </Text>
            <Text style={{ fontSize: 12, lineHeight: 12, color: faint() }}>
              {t('queue.emptyHint')}
            </Text>
          </View>
        }
      >
        {(id, index) => <QueueRow id={id} index={index} numW={numW} current={current} />}
      </List>
    </View>
  )
}

function QueueRow(props: {
  id: () => number
  index: () => number
  numW: () => number
  current: () => number
}) {
  const app = useApp()
  const { libraryVersion } = app.library
  const { isPlaying } = app.player
  const { coversOn } = app.settings
  const { coverFor } = app.covers
  const entry = computed(() => {
    libraryVersion()
    return Library.row(props.id())
  })
  const path = computed(() => entry()?.path ?? Library.pathsOf([props.id()])[0] ?? '')
  const isCurrent = computed(() => props.current() === props.index())
  const playing = computed(() => isCurrent() && isPlaying())
  const title = () => entry()?.title ?? lastSegment(path())
  return (
    <Button
      accessibilityLabel={title()}
      selected={isCurrent()}
      selectedStyle={{ backgroundColor: hover() }}
      hoverStyle={{ backgroundColor: hover() }}
      activeStyle={{ opacity: 0.7 }}
      onPress={() => Player.jump(untracked(props.index))}
      style={{
        height: ROW,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingHorizontal: 10,
        borderRadius: RADIUS_MD,
      }}
    >
      <View style={{ width: props.numW(), flexShrink: 0, alignItems: 'center' }}>
        <If
          when={isCurrent()}
          else={
            <Text
              class="tabular-nums"
              style={{ numberOfLines: 1, fontSize: 12, lineHeight: 12, color: faint() }}
            >
              {String(props.index() + 1)}
            </Text>
          }
        >
          <Icon name={playing() ? 'wave' : 'play'} size={13} color={primary()} />
        </If>
      </View>
      <If when={coversOn()} else={<Cover src={null} size={36} radius={6} />}>
        <CoverInitial
          src={coverFor(path(), 36)}
          letter={initialLetter(title(), path())}
          size={36}
          radius={6}
        />
      </If>
      <View style={{ flex: 1, minWidth: 0, gap: STACK_GAP }}>
        <Text
          class="transition-colors duration-300"
          style={{
            numberOfLines: 1,
            fontSize: 13,
            lineHeight: 13,
            fontWeight: '500',
            color: isCurrent() ? primary() : fg(),
          }}
        >
          {title()}
        </Text>
        <Text style={{ numberOfLines: 1, fontSize: 12, lineHeight: 12, color: mutedFg() }}>
          {entry()?.artist ?? ''}
        </Text>
      </View>
      <Text class="tabular-nums" style={{ fontSize: 12, lineHeight: 12, color: mutedFg() }}>
        {entry() ? formatTime(entry()!.duration) : ''}
      </Text>
    </Button>
  )
}
