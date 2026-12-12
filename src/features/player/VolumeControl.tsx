import { signal, View } from 'nsh'
import { Popover } from 'nsh/base'
import { t } from 'nsh/i18n'

import { Icon } from '../../components/icons/Icon'
import { IconButton, RADIUS_MD } from '../../components/ui/Button'
import { Slider, SliderStyle } from '../../components/ui/Slider'
import { useApp } from '../../hooks/useApp'
import { mutedFg, input, fg, border, popover, hover, primary } from '../../styles/theme'

/** Wide window: mute button + 96px volume slider. Local volume tracks drag smoothly; state and media session commit once on release. */
export function VolumeInline() {
  const { volume, toggleMute, setVolumeLive, setVolume } = useApp().player
  const live = signal<number | null>(null)
  const shown = () => live() ?? volume()
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <IconButton
        name={shown() <= 0 ? 'mute' : 'volume'}
        size={16}
        label={t('player.mute')}
        tint={mutedFg()}
        tip={t('player.mute')}
        onPress={toggleMute}
      />
      <Slider
        look={SliderStyle.HORIZONTAL}
        label={t('player.volume')}
        fraction={volume()}
        track={input()}
        fill={mutedFg()}
        thumb={fg()}
        onMove={(f) => {
          live.set(f)
          setVolumeLive(f)
        }}
        onRelease={(f) => {
          setVolume(f)
          live.set(null)
        }}
        style={{ width: 96 }}
      />
    </View>
  )
}

/** Narrow window (volume slider doesn't fit): button opens a popover like Queue with a vertical slider and mute button.
 * Uses a plain View as trigger because nsh/base Button consumes press events before Popover sees them. */
export function VolumePopover() {
  const { volume, setVolumeLive, setVolume, toggleMute } = useApp().player
  const open = signal(false)
  const live = signal<number | null>(null)
  const shown = () => live() ?? volume()
  const glyph = () => (shown() <= 0 ? 'mute' : 'volume')
  return (
    <Popover
      open={open()}
      onOpenChange={(e) => open.set(e.open)}
      placement="top"
      align="center"
      offset={12}
      margin={8}
      popupClass="shadow-md"
      popupStyle={{
        borderRadius: RADIUS_MD,
        borderWidth: 1,
        borderColor: border(),
        backgroundColor: popover(),
        overflow: 'hidden',
      }}
      trigger={
        <View
          role="button"
          accessibilityLabel={t('player.volume')}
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
          <Icon name={glyph()} size={16} color={open() ? primary() : mutedFg()} />
        </View>
      }
    >
      <View style={{ alignItems: 'center', paddingHorizontal: 8, paddingVertical: 10, gap: 8 }}>
        <Slider
          look={SliderStyle.VERTICAL}
          label={t('player.volume')}
          fraction={volume()}
          track={input()}
          fill={mutedFg()}
          thumb={fg()}
          onMove={(f) => {
            live.set(f)
            setVolumeLive(f)
          }}
          onRelease={(f) => {
            setVolume(f)
            live.set(null)
          }}
          style={{ height: 112 }}
        />
        <IconButton
          name={glyph()}
          size={15}
          label={t('player.mute')}
          tint={mutedFg()}
          onPress={toggleMute}
        />
      </View>
    </Popover>
  )
}
