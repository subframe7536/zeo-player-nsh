import { TextView } from 'nsh/base'

import { fg, primary } from '../../styles/theme'

/** The same Markdown that changelogithub publishes on GitHub. */
export function ReleaseNotes(props: { markdown: string }) {
  return (
    <TextView
      markdown={props.markdown}
      selectable
      links="open"
      styles={{
        root: { fontSize: 13, lineHeight: 19, color: fg() },
        heading3: { fontSize: 15, lineHeight: 21 },
        heading5: { fontSize: 13, lineHeight: 19 },
        link: { color: primary() },
      }}
    />
  )
}
