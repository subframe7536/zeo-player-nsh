import { REPO } from '../../lib/project'

type Span = { text: string; url?: string; bold?: boolean }

function inline(line: string) {
  const spans: Array<Span> = []
  const tokens =
    /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|\*\*([^*]+)\*\*|`([^`]+)`|https?:\/\/[^\s<>\])]+/g
  let start = 0
  for (const match of line.matchAll(tokens)) {
    if (match.index > start) {
      spans.push({ text: line.slice(start, match.index) })
    }
    const [raw, label, href, bold, code] = match
    if (bold) {
      spans.push({ text: bold, bold: true })
    } else if (code) {
      spans.push({ text: code })
    } else {
      const url = href || raw.replace(/[.,;:!?]+$/, '')
      const issue = url.startsWith(`${REPO}/`) && url.match(/\/(?:issues|pull)\/(\d+)$/)
      spans.push({ text: label || (issue ? `#${issue[1]}` : url), url })
      if (!href && raw.length > url.length) {
        spans.push({ text: raw.slice(url.length) })
      }
    }
    start = match.index + raw.length
  }
  if (start < line.length) {
    spans.push({ text: line.slice(start) })
  }
  return spans
}

export function parseNotes(markdown: string) {
  return markdown
    .replaceAll('&nbsp;', ' ')
    .replaceAll(/<\/?samp>/g, '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const heading = line.match(/^(#{1,6})\s+/)
      const text = heading ? line.slice(heading[0].length) : line.replace(/^[-*+]\s+/, '• ')
      return {
        heading: !!heading,
        title: !!heading && heading[1]!.length <= 3,
        spans: inline(text),
      }
    })
}
