// Line icon rendering: static SVG files recolored with `tintColor`. Reading theme tokens in
// `color` subscribes to appearance changes, so icons follow light/dark switches.

import { Image } from 'nsh'

import { GLYPHS } from './glyphs'
import type { IconName } from './glyphs'

export type { IconName } from './glyphs'

export interface IconProps {
  name: IconName
  size: number
  /** Color (`#rrggbbaa` or any CSS color); reading a token inside a binding tracks appearance. */
  color: string
  testID?: string
}

/** Line icon at `size` pt (does not intercept pointer events). */
export function Icon(props: IconProps) {
  return (
    <Image
      src={GLYPHS[props.name]}
      testID={props.testID}
      style={{
        width: props.size,
        height: props.size,
        tintColor: props.color,
        pointerEvents: 'none',
      }}
    />
  )
}
