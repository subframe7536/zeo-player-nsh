import { expect, test } from 'nsh/test'

import { REPO } from '../../lib/project'

import { parseNotes } from './notes'

test('release notes render changelogithub headings, scopes and links', () => {
  const issue = `${REPO}/issues/34`
  const commit = `${REPO}/commit/c16e8b9`
  const compare = `${REPO}/compare/v0.3.5...v0.3.6`
  const lines = parseNotes(
    `### &nbsp;&nbsp;🚀 Features\r\n\r\n` +
      `- **browse**: Albums in ${issue} [<samp>(c16e8)</samp>](${commit})\n` +
      `##### &nbsp;[View changes on GitHub](${compare})`,
  )
  expect(lines.length).toBe(3)
  expect(lines[0]).toEqual({ heading: true, title: true, spans: [{ text: '🚀 Features' }] })
  expect(lines[1]!.spans).toEqual([
    { text: '• ' },
    { text: 'browse', bold: true },
    { text: ': Albums in ' },
    { text: '#34', url: issue },
    { text: ' ' },
    { text: '(c16e8)', url: commit },
  ])
  expect(lines[2]!.spans).toEqual([{ text: 'View changes on GitHub', url: compare }])
})

test('release notes keep plain text and only link web URLs', () => {
  const lines = parseNotes('修复播放问题\n[local](file:///tmp/test)\nSee https://example.org.')
  expect(lines[0]!.spans).toEqual([{ text: '修复播放问题' }])
  expect(lines[1]!.spans).toEqual([{ text: '[local](file:///tmp/test)' }])
  expect(lines[2]!.spans).toEqual([
    { text: 'See ' },
    { text: 'https://example.org', url: 'https://example.org' },
    { text: '.' },
  ])
})
