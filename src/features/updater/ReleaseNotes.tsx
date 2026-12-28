import { computed, openUrl, Text, View } from 'nsh'

import { fg, primary } from '../../styles/theme'

import { parseNotes } from './notes'

/** Render changelogithub's subset without linking syntax highlighting and math. */
export function ReleaseNotes(props: { markdown: string }) {
  const lines = computed(() => parseNotes(props.markdown))
  return (
    <View selectable style={{ gap: 6 }}>
      <Each of={lines()}>
        {(line, index) => (
          <Text
            style={{
              color: fg(),
              fontSize: line().title ? 15 : 13,
              lineHeight: line().title ? 21 : 19,
              fontWeight: line().heading ? '600' : '400',
              marginTop: line().heading && index() > 0 ? 6 : 0,
            }}
          >
            <Each of={line().spans}>
              {(span) => (
                <Text
                  style={{
                    color: span().url ? primary() : fg(),
                    fontWeight: span().bold || line().heading ? '600' : '400',
                    textDecorationLine: span().url ? 'underline' : 'none',
                  }}
                  onPress={span().url ? () => void openUrl(span().url!) : undefined}
                >
                  {span().text}
                </Text>
              )}
            </Each>
          </Text>
        )}
      </Each>
    </View>
  )
}
