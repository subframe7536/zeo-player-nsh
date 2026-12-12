// Slider: nsh/base `Slider` (gestures, keyboard, accessibility, local drag tracking)
// with three shadcn-styled presets — horizontal thin track / vertical / EQ bipolar fader.
//
// EQ faders have a bipolar fill (centered at 0 dB, growing up/down): upstream range
// only fills from start to thumb (or between two thumbs), so FADER draws its own
// track/fill/thumb with a transparent `Slider` overlaid for gestures, keyboard, and
// accessibility. Same for waveform scrub — canvas draws all visuals, and `Scrub`
// overlays a transparent `Slider` (giving keyboard stepping and Adjustable semantics).

import { split, View, signal } from 'nsh'
import type { ViewStyle, ViewProps, JSX } from 'nsh'
import { Slider as BaseSlider } from 'nsh/base'
import type { SliderValue } from 'nsh/base'

/** Thumb visibility: `onHover` shows only on hover/drag/focus (thin sliders); `always` stays visible (faders). */
export type ThumbMode = 'onHover' | 'always'

/** `Thumb` enum values (matching Rust `Thumb::OnHover` / `Thumb::Always`). */
export const Thumb = { OnHover: 'onHover', Always: 'always' } as const

/** Visual configuration for `Slider`: orientation, fill mode, and dimensions. */
export interface SliderLook {
  /** Vertical (0 at bottom); defaults to horizontal (0 at left). */
  vertical: boolean
  /** Fill grows from center (0.5) toward thumb (bipolar: up for positive, down for negative,
   * empty at 0); defaults to growing from start. */
  bipolar: boolean
  /** Thumb visibility mode. */
  thumb: ThumbMode
  /** Track thickness (height for horizontal, width for vertical). */
  track: number
  /** Thumb diameter. */
  thumbD: number
  /** Hit target thickness on the thin axis; `null` lets caller's `width` / `height`
   * control both axes (EQ faders use the whole area as drag target). */
  hit: number | null
  /** Upstream `step` controls both pointer snapping and keyboard/a11y stepping: 0 lets
   * the pointer move smoothly (thumb tracks pixel-for-pixel without snapping to 1% ticks),
   * while keyboard stepping falls back to upstream's 1% default — matching our 0..1 sliders.
   * Set non-zero only for discrete steps (e.g. 0.5 dB on EQ faders). */
  step: number
}

const HORIZONTAL: SliderLook = {
  vertical: false,
  bipolar: false,
  thumb: 'onHover',
  track: 4,
  thumbD: 12,
  hit: 18,
  step: 0,
}

/** Three presets (matching Rust `SliderStyle::HORIZONTAL` / `VERTICAL` / `FADER`). */
export const SliderStyle = {
  /** Thin horizontal track with hover thumb (progress bar, volume, offset). */
  HORIZONTAL,
  /** Vertical slider filling from the bottom (volume popover). */
  VERTICAL: { ...HORIZONTAL, vertical: true } as SliderLook,
  /** Bipolar vertical fader (EQ +-12 dB in 0.5 dB steps); both dimensions sized by caller. */
  FADER: {
    ...HORIZONTAL,
    vertical: true,
    bipolar: true,
    thumb: 'always',
    hit: null,
    step: 0.5 / 24,
  } as SliderLook,
} as const

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))

/** Percentage length (Rust `relative(f)`). */
const pct = (f: number): `${number}%` => `${f * 100}%`

/** Unwrap single-value callback from nsh/base `Slider` (all sliders here are single-valued). */
function onSingle(f: (v: number) => void) {
  return (e: { value: SliderValue }) => {
    if (typeof e.value === 'number') {
      f(e.value)
    }
  }
}

const FILL: ViewStyle = { width: '100%', height: '100%' }

const INSET_0: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }

interface OverlayProps {
  vertical: boolean
  step: number
  label: string
  fraction: number
  onMove: (f: number) => void
  onRelease: (f: number) => void
}

/** Transparent `Slider` handling gestures, keyboard, and accessibility (track and
 * indicator fill self so position math aligns; thumb keeps a 24 pt invisible hit
 * area because zero-sized views don't mount and lose a11y/label matching and thumb hit).
 * Positioned to fill parent. */
function OverlaySlider(props: OverlayProps) {
  return (
    <BaseSlider
      axis={props.vertical ? 'vertical' : 'horizontal'}
      min={0}
      max={1}
      step={props.step}
      value={clamp01(props.fraction)}
      onChange={onSingle((f) => props.onMove(f))}
      onChangeEnd={onSingle((f) => props.onRelease(f))}
      accessibilityLabel={props.label}
      trackStyle={FILL}
      indicatorStyle={FILL}
      thumbStyle={{ width: 24, height: 24 }}
      style={INSET_0}
    />
  )
}

export interface ScrubProps extends Omit<ViewProps, 'children'> {
  /** Vertical (0 at bottom). */
  vertical: boolean
  /** Accessibility label (placed on the thumb). */
  label: string
  /** Current position (0..1). */
  fraction: number
  /** Press / drag / keyboard step callback. */
  onMove: (f: number) => void
  /** Gesture end callback. */
  onRelease: (f: number) => void
  /** Custom visual content (e.g. waveform). */
  children?: JSX.Element
}

/** Invisible slider overlaid on custom content (e.g. waveform): `children` renders
 * all visuals, `fraction` is current position (0..1), `onMove` fires on press/drag/step,
 * and `onRelease` fires on gesture end. */
export function Scrub(props: ScrubProps) {
  const [own, rest] = split(props, [
    'vertical',
    'label',
    'fraction',
    'onMove',
    'onRelease',
    'children',
  ] as const)
  // Label lives only on the thumb (`accessibilityLabel`): after matching `label:` in
  // tests, drag gestures walk the hit view's self + ancestor chain; the overlay slider
  // is a child of the outer view, not in that chain, so it wouldn't receive gestures.
  return (
    <View {...rest}>
      {own.children}
      <OverlaySlider
        vertical={own.vertical}
        step={0}
        label={own.label}
        fraction={own.fraction}
        onMove={(f) => own.onMove(f)}
        onRelease={(f) => own.onRelease(f)}
      />
    </View>
  )
}

export interface SliderProps extends Omit<ViewProps, 'children'> {
  /** Orientation and look (`SliderStyle.HORIZONTAL` / `VERTICAL` / `FADER` or custom). */
  look: SliderLook
  /** Accessibility label. */
  label: string
  /** Current position (0..1). */
  fraction: number
  /** Track color. */
  track: string
  /** Fill color. */
  fill: string
  /** Thumb color. */
  thumb: string
  /** Press / drag / keyboard step (called live while dragging). */
  onMove: (f: number) => void
  /** Gesture end (commit on release). */
  onRelease: (f: number) => void
}

const SLIDER_KEYS = [
  'look',
  'label',
  'fraction',
  'track',
  'fill',
  'thumb',
  'onMove',
  'onRelease',
  'style',
] as const

/** General-purpose slider: `look` sets orientation & style, `fraction` is 0..1,
 * `onMove` fires on press/drag/step, `onRelease` on gesture end. Long-axis size
 * comes from caller `style` (`width`/`height`); `look.hit` sizes only the thin axis. */
export function Slider(props: SliderProps) {
  if (props.look.bipolar) {
    return <Fader {...props} />
  }
  const [own, rest] = split(props, SLIDER_KEYS)
  // Track is `group`: show thumb only on hover / press / focus-within.
  const thumbClass = () =>
    own.look.thumb === 'onHover'
      ? 'shadow-sm opacity-0 group-hover:opacity-100 group-active:opacity-100 group-focus-within:opacity-100 transition-opacity duration-100'
      : 'shadow-sm'
  const hit = (): ViewStyle | null => {
    const { vertical, hit } = own.look
    if (hit === null || hit === undefined) {
      return null
    }
    return vertical ? { width: hit } : { height: hit }
  }
  return (
    <View {...rest} style={[hit(), own.style]}>
      <BaseSlider
        axis={own.look.vertical ? 'vertical' : 'horizontal'}
        min={0}
        max={1}
        step={own.look.step}
        value={clamp01(own.fraction)}
        onChange={onSingle((f) => own.onMove(f))}
        onChangeEnd={onSingle((f) => own.onRelease(f))}
        accessibilityLabel={own.label}
        trackStyle={[
          FILL,
          own.look.vertical ? { alignItems: 'center' } : { justifyContent: 'center' },
        ]}
        indicatorStyle={[
          { borderRadius: 9999, backgroundColor: own.track },
          own.look.vertical
            ? { width: own.look.track, height: '100%' }
            : { height: own.look.track, width: '100%' },
        ]}
        rangeStyle={{ borderRadius: 9999, backgroundColor: own.fill }}
        thumbClass={thumbClass()}
        thumbStyle={{
          width: own.look.thumbD,
          height: own.look.thumbD,
          borderRadius: 9999,
          backgroundColor: own.thumb,
        }}
        style={FILL}
      />
    </View>
  )
}

/** EQ bipolar fader: draws its own track, center-out fill, and always-visible thumb,
 * with a transparent `Slider` overlaid for gestures, keyboard (0.5 dB steps), and a11y. */
function Fader(props: SliderProps) {
  const [own, rest] = split(props, SLIDER_KEYS)
  // Live position while dragging: local signal renders immediately; hands back to `fraction` on release.
  const drag = signal<number | null>(null)
  const pos = () => drag() ?? clamp01(own.fraction)
  return (
    <View {...rest} style={[{ alignItems: 'center' }, own.style]}>
      <View
        style={{
          width: own.look.track,
          height: '100%',
          borderRadius: 9999,
          backgroundColor: own.track,
          overflow: 'hidden',
          pointerEvents: 'none',
        }}
      >
        <View
          style={{
            position: 'absolute',
            width: '100%',
            borderRadius: 9999,
            backgroundColor: own.fill,
            bottom: pct(Math.min(pos(), 0.5)),
            height: pct(Math.abs(pos() - 0.5)),
          }}
        />
      </View>
      <View
        class="shadow-sm"
        style={{
          position: 'absolute',
          width: own.look.thumbD,
          height: own.look.thumbD,
          borderRadius: 9999,
          backgroundColor: own.thumb,
          pointerEvents: 'none',
          left: '50%',
          marginLeft: -own.look.thumbD / 2,
          bottom: pct(pos()),
          marginBottom: -own.look.thumbD / 2,
        }}
      />
      <OverlaySlider
        vertical
        step={own.look.step}
        label={own.label}
        fraction={own.fraction}
        onMove={(f) => {
          drag.set(f)
          own.onMove(f)
        }}
        onRelease={(f) => {
          own.onRelease(f)
          drag.set(null)
        }}
      />
    </View>
  )
}
