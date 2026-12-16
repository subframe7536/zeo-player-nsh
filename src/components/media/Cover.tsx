// Cover: image or placeholder (icon / initial letter + muted background).

import { split, Text, computed, linkedSignal, View, Image } from 'nsh'
import type { ViewProps, JSX, ViewStyle } from 'nsh'

import { fileStem } from '../../lib/paths'
import { faint, mutedFg, muted } from '../../styles/theme'
import { Icon } from '../icons/Icon'

export interface CoverProps extends Omit<ViewProps, 'children'> {
  /** Cover image URL (passed by parent from `coverFor`, etc.; `null` shows placeholder). */
  src: string | null | undefined
  /** Side length; omits to fill width as a square when `null`/undefined. */
  size?: number | null
  /** Border radius. */
  radius: number
}

/** Cover: image or placeholder (music note + muted background). Fills width as a square when `size` is omitted. */
export function Cover(props: CoverProps) {
  const [own, rest] = split(props, ['src', 'size', 'radius', 'style'] as const)
  return (
    <CoverFrame {...rest} src={own.src} size={own.size} radius={own.radius} style={own.style}>
      {(g) => <Icon name="note" size={g} color={faint()} />}
    </CoverFrame>
  )
}

export interface CoverInitialProps extends CoverProps {
  /** Initial letter for placeholder (`initialLetter(title, path)`). */
  letter: string
}

/** Cover: image or initial-letter placeholder (`letter` from title/filename first char).
 * Fills width as a square when `size` is omitted. */
export function CoverInitial(props: CoverInitialProps) {
  const [own, rest] = split(props, ['src', 'size', 'radius', 'style', 'letter'] as const)
  return (
    <CoverFrame {...rest} src={own.src} size={own.size} radius={own.radius} style={own.style}>
      {(g) => (
        <Text style={{ fontSize: g, lineHeight: g, fontWeight: '600', color: mutedFg() }}>
          {own.letter}
        </Text>
      )}
    </CoverFrame>
  )
}

/** Pick initial character for placeholder: first char of title, falling back to filename stem. */
export function initialLetter(title: string, path: string): string {
  const first = (s: string) => {
    for (const ch of s) {
      return ch
    }
    return ''
  }
  return first(title) || first(fileStem(path) ?? '')
}

interface FrameProps extends Omit<ViewProps, 'children'> {
  src: string | null | undefined
  size?: number | null
  radius: number
  /** Placeholder renderer taking glyph/icon side length. */
  children: (glyph: number) => JSX.Element
}

function CoverFrame(props: FrameProps) {
  const [own, rest] = split(props, ['src', 'size', 'radius', 'style', 'children'] as const)
  const box = (): ViewStyle =>
    own.size !== null && own.size !== undefined
      ? { width: own.size, height: own.size }
      : { width: '100%', aspectRatio: 1 }
  const glyph = () =>
    own.size !== null && own.size !== undefined ? Math.min(96, Math.max(14, own.size * 0.38)) : 40
  // Consolidate `src` into one derived value to avoid redundant reads across condition, trail, and Image.
  const resolved = computed(() =>
    own.src !== null && own.src !== undefined && own.src !== '' ? own.src : null,
  )
  const failed = linkedSignal(() => {
    resolved()
    return false
  })
  return (
    <View
      testID="cover"
      {...rest}
      style={[
        {
          borderRadius: own.radius,
          overflow: 'hidden',
          backgroundColor: muted(),
          alignItems: 'center',
          justifyContent: 'center',
        },
        box(),
        own.style,
      ]}
    >
      {own.children(glyph())}
      <If when={resolved() !== null && !failed()}>
        <CoverImage src={resolved} onError={() => failed.set(true)} />
      </If>
    </View>
  )
}

/** Image layered over placeholder: uses previous image as placeholder during swap to avoid flashing. */
function CoverImage(props: { src: () => string | null; onError: () => void }) {
  let last: string | null = null
  const trail = computed<string | undefined>(() => {
    const now = props.src()
    const prev = last
    last = now
    return prev !== null && prev !== '' ? prev : undefined
  })
  return (
    <Image
      src={props.src() ?? ''}
      placeholder={trail()}
      onError={props.onError}
      testID="cover-img"
      style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, objectFit: 'cover' }}
    />
  )
}
