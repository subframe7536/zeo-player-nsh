import { Text, View, signal } from 'nsh'
// Artist link row: clickable artist names shared by track rows, player bar, and
// full-screen player — clicking a name opens the Artist detail page; " / " separator
// is not clickable.

import { useWindowUi } from '../../hooks/useWindowUi'
import { mutedFg, fg, alpha } from '../../styles/theme'

export interface ArtistLinksProps {
  /** Split artist names (empty array renders "Unknown Artist"). */
  artists: Array<string>
  size: number
  /** Line height (defaults to font size; track rows use taller lineHeight so two lines aren't cramped). */
  lineHeight?: number
  /** Text color (defaults to muted; full-screen player uses translucent white). */
  color?: string
  /** Hover color (defaults to foreground). */
  hoverColor?: string
}

/** Artist link row: single-line, horizontal, `minWidth: 0`, clipped overflow;
 * muted names, brightened on hover, navigates to Artist page on press. */
export function ArtistLinks(props: ArtistLinksProps) {
  const { openArtist } = useWindowUi()
  const lh = () => props.lineHeight ?? props.size
  const normal = () => props.color ?? mutedFg()
  const hot = () => props.hoverColor ?? fg()
  return (
    <If
      when={props.artists.length > 0}
      else={
        <Text style={{ fontSize: props.size, lineHeight: lh(), color: normal() }}>
          Unknown Artist
        </Text>
      }
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', minWidth: 0, overflow: 'hidden' }}>
        <Each of={props.artists} key="index">
          {(name, index) => {
            const hov = signal(false)
            return (
              <>
                <If when={index() > 0}>
                  <Text
                    style={{
                      fontSize: props.size,
                      lineHeight: lh(),
                      color: alpha(normal(), 0.45),
                      flexShrink: 0,
                      marginHorizontal: 4,
                    }}
                  >
                    /
                  </Text>
                </If>
                <View
                  role="button"
                  accessibilityLabel={name()}
                  style={{ minWidth: 0, cursor: 'pointer' }}
                  onMouseEnter={() => hov.set(true)}
                  onMouseLeave={() => hov.set(false)}
                  onPress={() => openArtist(name())}
                >
                  <Text
                    style={{
                      numberOfLines: 1,
                      fontSize: props.size,
                      lineHeight: lh(),
                      color: hov() ? hot() : normal(),
                    }}
                  >
                    {name()}
                  </Text>
                </View>
              </>
            )
          }}
        </Each>
      </View>
    </If>
  )
}
