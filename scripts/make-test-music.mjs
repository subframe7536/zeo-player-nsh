#!/usr/bin/env node
// 生成测试用音频语料(需要 ffmpeg,跨平台,无需 sh):
// .nsh/tmp/zeo-player-test-music   — 曲库语料,供 ext/zeo-native/src/e2e.rs 与 tests/*.test.tsx 使用
//   (6 个音频文件 + lrc + png;文件数量会被断言,新增格式样例请放到 formats 目录)
// .nsh/tmp/zeo-player-test-formats — 每种格式一个 2s 样例,供编解码 / seek / 标签 / 波形测试使用
// 用法: node scripts/make-test-music.mjs [语料目录]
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

/** 运行 ffmpeg(参数数组直传,不经过 shell,无引号转义问题)。 */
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

// sine.flac 内嵌红色封面 ——「跟随封面」强调色测试需要 art_hue。
// 分两步:先写 10s 音频(留足播放窗口),再把封面作为 attached_pic 封装进去
// (一步完成会让音频流被截断到图片输入的长度)。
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
// 旁路封面 sine.png(蓝色,区别于内嵌的红色):开启「优先本地图片」时使用。
ffmpeg(...lavfi('color=c=0x2c50d0:size=64x64'), '-frames:v', '1', at('sine.png'))
ffmpeg(...lavfi(tone), '-t', '2', '-ac', '2', at('sine.wav'))
ffmpeg(...lavfi(quiet), '-t', '3', '-ac', '2', '-b:a', '128k', at('quiet.mp3'))
ffmpeg(...lavfi(quiet), '-t', '3', '-ac', '2', at('quiet.wav'))
ffmpeg(...lavfi(tone), '-t', '1', '-ac', '1', '-b:a', '96k', at('sub', 'mono.mp3'))
ffmpeg(...lavfi(quiet), '-t', '1', '-ac', '2', at('sub', 'short.flac'))
fs.writeFileSync(
  at('sine.lrc'),
  [
    '[00:00.00]作词：甲',
    '[00:00.00]作曲：乙',
    '[00:00.00]编曲：丙',
    '[00:01.00]第一句歌词',
    '[00:01.00]First line',
    '[00:05.00]',
    '[00:12.00]间奏后的句子',
    '[00:15.00]最后一句 <00:15.50>呀',
    '',
  ].join('\n'),
)

// 新格式样例:2s 正弦波,标题为「格式 <stem>」。`raw.aac` 是不带标签容器的裸 ADTS 流,
// 标题回退为文件名 stem「raw」(测试有断言)。
reset(fmtDir)
const f = (name) => path.join(fmtDir, name)
const enc = (src, codec, name, extra = []) =>
  ffmpeg(...lavfi(src), '-t', '2', '-ac', '2', '-c:a', codec, ...extra, f(name))
enc(tone, 'aac', 'aac.m4a', ['-b:a', '128k', ...meta('title', '格式 aac')])
enc(tone, 'alac', 'alac.m4a', meta('title', '格式 alac'))
enc(tone, 'aac', 'raw.aac', ['-b:a', '128k', '-f', 'adts'])
// 不是所有 ffmpeg 构建都带 libvorbis;使用内置实验性 vorbis 编码器(-strict -2)。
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
enc(tone, 'pcm_s16be', 'pcm.aiff', meta('title', '格式 pcm'))
// APE:ffmpeg 没有编码器;仅当安装了 Monkey's Audio `mac` 时生成,
// 用到 `lossless.ape` 的测试缺文件会自行跳过。
if (!spawnSync('mac', [], { stdio: 'ignore' }).error) {
  const src = f('.ape-src.wav')
  enc(tone, 'pcm_s16le', '.ape-src.wav')
  spawnSync('mac', [src, f('lossless.ape'), '-c2000'], { stdio: 'ignore' })
  spawnSync('mac', [f('lossless.ape'), '-t', 'Title=格式 ape'], { stdio: 'ignore' })
  fs.rmSync(src, { force: true })
}
// 带 ReplayGain 标签的 FLAC:read_meta / read_replaygain / 增益测试使用。
enc(tone, 'flac', 'rg.flac', [
  ...meta('title', '格式 rg'),
  ...meta('REPLAYGAIN_TRACK_GAIN', '-6.00 dB'),
  ...meta('REPLAYGAIN_TRACK_PEAK', '0.5'),
  ...meta('REPLAYGAIN_ALBUM_GAIN', '-3.00 dB'),
])
console.log(`wrote ${count(dir)} files to ${dir}`)
console.log(`wrote ${count(fmtDir)} files to ${fmtDir}`)
