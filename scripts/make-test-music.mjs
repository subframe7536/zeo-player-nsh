#!/usr/bin/env node
// Generates the audio test corpus (needs ffmpeg; cross-platform, no sh):
// .nsh/tmp/zeo-player-test-music   — library corpus for ext/zeo-core/src/e2e.rs and tests/*.test.tsx
//   (6 audio files + lrc + png; the file count is asserted, so put new format samples in the formats dir)
// .nsh/tmp/zeo-player-test-formats — one 2s sample per format, for decode / seek / tag / waveform tests
// Usage: node scripts/make-test-music.mjs [corpus dir]
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const dir = path.resolve(process.argv[2] ?? path.join(root, '.nsh/tmp/zeo-player-test-music'))
const fmtDir = path.join(path.dirname(dir), 'zeo-player-test-formats')

if (spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).error) {
  console.error('ffmpeg not found in PATH')
  process.exit(1)
}

/** Runs ffmpeg (args passed as an array, no shell, so no quoting issues). */
const ffmpeg = (...args) =>
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...args], { stdio: 'inherit' })
const lavfi = (src) => ['-f', 'lavfi', '-i', src]
const meta = (k, v) => ['-metadata', `${k}=${v}`]
const reset = (d) => {
  fs.rmSync(d, { recursive: true, force: true })
  fs.mkdirSync(d, { recursive: true })
}
const count = (d) =>
  fs
    .readdirSync(d, { withFileTypes: true })
    .reduce((n, e) => n + (e.isDirectory() ? count(path.join(d, e.name)) : 1), 0)

const tone = 'sine=frequency=440:sample_rate=44100'
const quiet = 'sine=frequency=220:sample_rate=48000,volume=0.2'

reset(dir)
fs.mkdirSync(path.join(dir, 'sub'))
const at = (...p) => path.join(dir, ...p)

// sine.flac embeds a red cover — the "follow cover" accent test needs art_hue.
// Two steps: write 10s of audio first (enough playback window), then mux the cover in as
// attached_pic (doing it in one step truncates the audio stream to the image input's length).
ffmpeg(...lavfi('color=c=0xd0342c:size=64x64'), '-frames:v', '1', at('.cover.png'))
ffmpeg(
  ...lavfi(tone),
  '-t',
  '10',
  '-ac',
  '2',
  ...meta('title', '测试歌曲'),
  ...meta('artist', '测试艺术家 A; 测试艺术家 B'),
  ...meta('album', '测试专辑'),
  ...meta('genre', 'Rock; Indie; Dream Pop'),
  ...meta('track', '1'),
  at('sine.flac'),
)
ffmpeg(
  '-i',
  at('sine.flac'),
  '-i',
  at('.cover.png'),
  '-map',
  '0:a',
  '-map',
  '1:v',
  '-c',
  'copy',
  '-disposition:v:0',
  'attached_pic',
  at('.sine.flac'),
)
fs.renameSync(at('.sine.flac'), at('sine.flac'))
fs.rmSync(at('.cover.png'))
// Sidecar cover sine.png (blue, unlike the embedded red one): used when "prefer local images" is on.
ffmpeg(...lavfi('color=c=0x2c50d0:size=64x64'), '-frames:v', '1', at('sine.png'))
ffmpeg(...lavfi(tone), '-t', '2', '-ac', '2', at('sine.wav'))
ffmpeg(...lavfi(quiet), '-t', '3', '-ac', '2', '-b:a', '128k', at('quiet.mp3'))
ffmpeg(...lavfi(quiet), '-t', '3', '-ac', '2', at('quiet.wav'))
ffmpeg(...lavfi(tone), '-t', '1', '-ac', '1', '-b:a', '96k', at('sub', 'mono.mp3'))
ffmpeg(...lavfi(quiet), '-t', '1', '-ac', '2', at('sub', 'short.flac'))
fs.writeFileSync(
  at('sine.lrc'),
  [
    '\uFEFF[00:00.00]作词：甲',
    '[00:00.00]作曲：乙',
    '[00:00.00]编曲：丙',
    '[00:01.00]第一句歌词',
    '[00:01.00]Dì yī jù gē cí',
    '[00:01.00]First line',
    '[00:05.00]',
    '[00:12.00]间奏后的句子',
    '[00:15.00]最后一句 <00:15.50>呀',
    '',
  ].join('\n'),
  'utf16le',
)

// Format samples: 2s sine waves titled "格式 <stem>". `raw.aac` is a bare ADTS stream with no
// tag container, so its title falls back to the file stem "raw" (asserted by tests).
reset(fmtDir)
const f = (name) => path.join(fmtDir, name)
const enc = (src, codec, name, extra = []) =>
  ffmpeg(...lavfi(src), '-t', '2', '-ac', '2', '-c:a', codec, ...extra, f(name))
enc(tone, 'aac', 'aac.m4a', ['-b:a', '128k', ...meta('title', '格式 aac')])
enc(tone, 'alac', 'alac.m4a', meta('title', '格式 alac'))
for (const [codec, entry] of [
  ['eac3', 'ec-3'],
  ['ac3', 'ac-3'],
]) {
  const file = f(`${codec}.m4a`)
  ffmpeg(...lavfi('anullsrc=r=48000:cl=5.1'), '-t', '2', '-c:a', codec, '-f', 'mp4', file)
  // Reproduce a stereo sample entry with a 5.1 Dolby configuration (#33).
  const bytes = fs.readFileSync(file)
  const offset = bytes.indexOf(entry, bytes.indexOf('stsd'))
  if (offset < 0) throw new Error(`Missing ${entry} sample entry`)
  bytes.writeUInt16BE(2, offset + 20)
  fs.writeFileSync(file, bytes)
}
enc(tone, 'flac', 'flac.m4a', ['-strict', '-2', '-f', 'mp4'])
enc(quiet, 'libopus', 'opus.m4a', ['-strict', '-2', '-f', 'mp4'])
enc(tone, 'libmp3lame', 'mp3.m4a', ['-f', 'mp4'])
enc(tone, 'pcm_mulaw', 'mulaw.wav')
enc(tone, 'pcm_alaw', 'alaw.aiff')
enc(tone, 'adpcm_ima_wav', 'ima.wav', meta('title', 'IMA test'))
enc(tone, 'adpcm_ms', 'ms.wav')
enc(tone, 'libmp3lame', 'padded.mp3', ['-b:a', '128k', ...meta('comment', 'x'.repeat(30000))])
enc(tone, 'mp2', 'layer2.mp3', ['-f', 'mp2'])
enc(tone, 'aac', 'raw.aac', ['-b:a', '128k', '-f', 'adts'])
// Not every ffmpeg build has libvorbis; use the built-in experimental vorbis encoder (-strict -2).
enc(tone, 'vorbis', 'vorbis.ogg', ['-strict', '-2', ...meta('title', '格式 vorbis')])
enc(quiet, 'libopus', 'opus.opus', ['-b:a', '128k', ...meta('title', '格式 opus')])
enc(quiet, 'libopus', 'opus_in_ogg.ogg', [
  '-b:a',
  '128k',
  '-f',
  'ogg',
  ...meta('title', '格式 ogg opus'),
])
enc(tone, 'wavpack', 'lossless.wv', meta('title', '格式 wv'))
// Metadata-only fixture: set HYBRID_FLAG in the first WavPack block.
const hybrid = fs.readFileSync(f('lossless.wv'))
hybrid[24] |= 8
fs.writeFileSync(f('hybrid-header.wv'), hybrid)
enc(tone, 'pcm_s16be', 'pcm.aiff', meta('title', '格式 pcm'))
// APE: ffmpeg has no encoder; only generated when Monkey's Audio `mac` is installed.
// Tests using `lossless.ape` skip themselves when the file is missing.
if (!spawnSync('mac', [], { stdio: 'ignore' }).error) {
  const src = f('.ape-src.wav')
  enc(tone, 'pcm_s16le', '.ape-src.wav')
  spawnSync('mac', [src, f('lossless.ape'), '-c2000'], { stdio: 'ignore' })
  spawnSync('mac', [f('lossless.ape'), '-t', 'Title=格式 ape'], { stdio: 'ignore' })
  fs.rmSync(src, { force: true })
}
// FLAC with ReplayGain tags: used by read_meta / read_replaygain / gain tests.
enc(tone, 'flac', 'rg.flac', [
  ...meta('title', '格式 rg'),
  ...meta('REPLAYGAIN_TRACK_GAIN', '-6.00 dB'),
  ...meta('REPLAYGAIN_TRACK_PEAK', '0.5'),
  ...meta('REPLAYGAIN_ALBUM_GAIN', '-3.00 dB'),
])
console.log(`wrote ${count(dir)} files to ${dir}`)
console.log(`wrote ${count(fmtDir)} files to ${fmtDir}`)
