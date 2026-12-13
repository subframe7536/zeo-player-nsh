/**
 * 演示用本地曲库数据：覆盖首页推荐、音乐库列表、24 字段元数据表与全屏歌词/波形。
 * 所有封面统一用占位图标替代，不依赖外部图片资源。
 */

function makeWave(seed, count = 64) {
  let s = seed >>> 0
  const out = []
  for (let i = 0; i < count; i++) {
    s = (s * 1_664_525 + 1_013_904_223) >>> 0
    const base = 0.22 + ((s & 0xff_ff) / 0xff_ff) * 0.68
    const env = Math.sin((i / (count - 1)) * Math.PI)
    const val = Math.max(0.14, Math.min(0.92, base * (0.45 + 0.55 * env)))
    out.push(Number(val.toFixed(3)))
  }
  return out
}

import { t } from './i18n.js'

export const INITIAL_TRACKS = [
  {
    id: 't1',
    fileName: '01 - 晴空微风.flac',
    title: '晴空微风',
    artist: '林间回声',
    album: '午后窗台',
    albumArtist: '林间回声',
    genre: 'Indie Folk',
    year: '2024',
    trackNumber: '1',
    trackTotal: '10',
    discNumber: '1',
    discsTotal: '1',
    composer: '陈予安',
    conductor: '',
    lyricist: '陈予安',
    publisher: '静海唱片',
    comment: '24-bit 母带压制',
    copyright: '© 2024 静海唱片',
    rating: '5',
    pictures: '内嵌 (1024×1024)',
    trackReplayGain: '-6.42 dB',
    trackReplayPeak: '0.941',
    albumReplayGain: '-6.18 dB',
    albumReplayPeak: '0.968',
    quality: 'Hi-Res',
    isCue: false,
    codec: 'FLAC',
    bitDepth: 24,
    sampleRate: 96_000,
    bitRate: 2816,
    channels: 2,
    sizeBytes: 58_420_110,
    duration: 248,
    liked: true,
    plays: 34,
    waveform: makeWave(101),
    lyrics: [
      {
        time: 0,
        text: '推开窗 午后的风轻轻吹过',
        trans: 'Opening the window, the afternoon breeze drifts by',
      },
      {
        time: 12,
        text: '树影在木地板上慢慢移动',
        trans: 'Tree shadows slowly wander across the wooden floor',
      },
      {
        time: 24,
        text: '茶杯里还留着一点温热',
        trans: 'A trace of warmth still lingers in the teacup',
      },
      {
        time: 37,
        text: '耳机里响起熟悉的吉他和弦',
        trans: 'Familiar guitar chords ring out in my headphones',
      },
      {
        time: 51,
        text: '不用赶去哪里 也不用急着回答',
        trans: 'Nowhere to rush, no hurry to reply',
      },
      {
        time: 65,
        text: '把此刻折进晴空与微风之间',
        trans: 'Folding this moment between clear skies and gentle wind',
      },
      {
        time: 80,
        text: '云朵在远山上方停了一会儿',
        trans: 'Clouds pause for a while above the distant hills',
      },
      {
        time: 96,
        text: '街角的电车缓缓驶过站台',
        trans: 'The streetcar glides slowly past the corner platform',
      },
      {
        time: 112,
        text: '所有的喧嚣都被关在门外',
        trans: 'All the clamor stays quietly outside the door',
      },
      {
        time: 128,
        text: '只剩下指尖与旋律轻轻合拍',
        trans: 'Only fingertips tapping softly along with the melody',
      },
      {
        time: 146,
        text: '如果黄昏愿意晚一点到来',
        trans: 'If twilight would kindly arrive a little later',
      },
      {
        time: 164,
        text: '就让这首歌再循环一遍吧',
        trans: 'Let this song loop around one more time',
      },
    ],
  },
  {
    id: 't2',
    fileName: '02 - 海岸线电台.flac',
    title: '海岸线电台',
    artist: '白昼旅人',
    album: '蓝调潮汐',
    albumArtist: '白昼旅人',
    genre: 'City Pop',
    year: '2023',
    trackNumber: '2',
    trackTotal: '9',
    discNumber: '1',
    discsTotal: '1',
    composer: '周屿',
    conductor: '',
    lyricist: '周屿 / 林禾',
    publisher: '南湾独立音乐',
    comment: '无损直录',
    copyright: '© 2023 南湾独立音乐',
    rating: '5',
    pictures: '内嵌 (800×800)',
    trackReplayGain: '-7.15 dB',
    trackReplayPeak: '0.982',
    albumReplayGain: '-7.02 dB',
    albumReplayPeak: '0.985',
    quality: 'SQ',
    isCue: false,
    codec: 'FLAC',
    bitDepth: 16,
    sampleRate: 44_100,
    bitRate: 1024,
    channels: 2,
    sizeBytes: 31_840_220,
    duration: 231,
    liked: true,
    plays: 28,
    waveform: makeWave(207),
    lyrics: [
      { time: 0, text: '收音机调到 98.4 兆赫', trans: 'Tuning the radio dial to 98.4 MHz' },
      {
        time: 14,
        text: '沿着滨海公路一直往南开',
        trans: 'Driving south along the coastal highway',
      },
      {
        time: 28,
        text: '夕阳把挡风玻璃染成橘色',
        trans: 'Sunset paints the windshield in amber glow',
      },
      {
        time: 43,
        text: '合成器贝斯踩着海浪的节拍',
        trans: 'Synth basslines ride the rhythm of the tide',
      },
      {
        time: 58,
        text: '电台主持人轻声读着来信',
        trans: "The late-afternoon DJ reads a listener's note",
      },
      {
        time: 74,
        text: '夏天的尾巴就藏在副歌里',
        trans: 'The tail end of summer hides inside the chorus',
      },
      {
        time: 92,
        text: '灯塔在远处一明一灭地闪烁',
        trans: 'The lighthouse blinks softly in the distance',
      },
      {
        time: 110,
        text: '晚风吹散白天的疲惫与尘埃',
        trans: 'Evening breeze carries away the dust of the day',
      },
    ],
  },
  {
    id: 't3',
    fileName: '03 - 深夜便利店.flac',
    title: '深夜便利店',
    artist: '雾岛电波',
    album: '凌晨两点半',
    albumArtist: '雾岛电波',
    genre: 'Lo-Fi / Ambient',
    year: '2025',
    trackNumber: '3',
    trackTotal: '8',
    discNumber: '1',
    discsTotal: '1',
    composer: '陆沉',
    conductor: '',
    lyricist: '陆沉',
    publisher: '夜航计划',
    comment: 'Hi-Res 24bit/48kHz',
    copyright: '© 2025 夜航计划',
    rating: '4',
    pictures: '同名封面 (cover.jpg)',
    trackReplayGain: '-5.80 dB',
    trackReplayPeak: '0.876',
    albumReplayGain: '-5.95 dB',
    albumReplayPeak: '0.901',
    quality: 'Hi-Res',
    isCue: false,
    codec: 'FLAC',
    bitDepth: 24,
    sampleRate: 48_000,
    bitRate: 1640,
    channels: 2,
    sizeBytes: 42_190_800,
    duration: 205,
    liked: false,
    plays: 22,
    waveform: makeWave(319),
    lyrics: [
      { time: 0, text: '自动门叮咚一声缓缓打开', trans: 'The sliding door chimes gently open' },
      {
        time: 15,
        text: '冷柜发出低沉而安心的嗡鸣',
        trans: 'The chiller hums a low, comforting drone',
      },
      {
        time: 30,
        text: '窗外的雨滴打在玻璃橱窗上',
        trans: 'Raindrops tap lightly against the glass front',
      },
      {
        time: 46,
        text: '热可可的香气在空气里散开',
        trans: 'The scent of hot cocoa spreads through the air',
      },
      {
        time: 62,
        text: '城市睡着之后 只有霓虹还醒着',
        trans: 'After the city sleeps, only neon signs stay awake',
      },
      {
        time: 80,
        text: '慢慢走回家 也不算太晚',
        trans: "Walking slowly home, it's never too late",
      },
    ],
  },
  {
    id: 't4',
    fileName: '04 - 玻璃温室.m4a',
    title: '玻璃温室',
    artist: '林间回声',
    album: '午后窗台',
    albumArtist: '林间回声',
    genre: 'Indie Folk',
    year: '2024',
    trackNumber: '4',
    trackTotal: '10',
    discNumber: '1',
    discsTotal: '1',
    composer: '陈予安',
    conductor: '',
    lyricist: '陈予安',
    publisher: '静海唱片',
    comment: 'ALAC 无损',
    copyright: '© 2024 静海唱片',
    rating: '5',
    pictures: '内嵌 (1024×1024)',
    trackReplayGain: '-6.11 dB',
    trackReplayPeak: '0.912',
    albumReplayGain: '-6.18 dB',
    albumReplayPeak: '0.968',
    quality: 'SQ',
    isCue: false,
    codec: 'ALAC',
    bitDepth: 16,
    sampleRate: 44_100,
    bitRate: 932,
    channels: 2,
    sizeBytes: 28_610_400,
    duration: 245,
    liked: true,
    plays: 19,
    waveform: makeWave(412),
    lyrics: [
      {
        time: 0,
        text: '阳光穿过玻璃屋顶落在蕨叶上',
        trans: 'Sunlight filters through the glass roof onto fern leaves',
      },
      {
        time: 18,
        text: '细小水雾在空气里慢慢升起',
        trans: 'Fine mist rises gently into the warm air',
      },
      { time: 36, text: '木吉他拨动着安静的三拍子', trans: 'Acoustic strings pluck a quiet waltz' },
      {
        time: 54,
        text: '时间在温室里放慢了脚步',
        trans: 'Time slows its footsteps inside the conservatory',
      },
      {
        time: 74,
        text: '每一片新叶都在认真生长',
        trans: 'Every young leaf grows in quiet earnest',
      },
    ],
  },
  {
    id: 't5',
    fileName: '05 - 银河列车.cue#1',
    title: '银河列车 (Live)',
    artist: '星野室内乐团',
    album: '东京冬夜音乐会',
    albumArtist: '星野室内乐团',
    genre: 'Classical / Acoustic',
    year: '2022',
    trackNumber: '1',
    trackTotal: '6',
    discNumber: '1',
    discsTotal: '1',
    composer: '星野悠',
    conductor: '佐伯明',
    lyricist: '',
    publisher: '北极星现场',
    comment: '整轨 CUE 分轨',
    copyright: '© 2022 北极星现场',
    rating: '5',
    pictures: '同名封面 (folder.jpg)',
    trackReplayGain: '-8.30 dB',
    trackReplayPeak: '0.965',
    albumReplayGain: '-8.10 dB',
    albumReplayPeak: '0.990',
    quality: 'Hi-Res',
    isCue: true,
    codec: 'FLAC',
    bitDepth: 24,
    sampleRate: 96_000,
    bitRate: 2680,
    channels: 2,
    sizeBytes: 64_120_000,
    duration: 294,
    liked: false,
    plays: 16,
    waveform: makeWave(523),
    lyrics: [
      {
        time: 0,
        text: '纯音乐演奏 · 东京冬夜音乐会现场',
        trans: 'Instrumental Live · Tokyo Winter Night Concert',
      },
      {
        time: 20,
        text: '大提琴与钢琴在雪夜中对话',
        trans: 'Cello and piano converse in the snowy night',
      },
      {
        time: 45,
        text: '弦乐渐强，仿佛列车驶入星海',
        trans: 'Strings swell as the train enters a sea of stars',
      },
    ],
  },
  {
    id: 't6',
    fileName: '06 - 雨后石板路.mp3',
    title: '雨后石板路',
    artist: '青石巷',
    album: '旧城拾光',
    albumArtist: '青石巷',
    genre: 'Folk',
    year: '2021',
    trackNumber: '6',
    trackTotal: '12',
    discNumber: '1',
    discsTotal: '1',
    composer: '沈青',
    conductor: '',
    lyricist: '沈青',
    publisher: '青石音乐',
    comment: '320kbps MP3',
    copyright: '© 2021 青石音乐',
    rating: '4',
    pictures: '内嵌 (600×600)',
    trackReplayGain: '-6.88 dB',
    trackReplayPeak: '0.954',
    albumReplayGain: '-6.90 dB',
    albumReplayPeak: '0.960',
    quality: 'HQ',
    isCue: false,
    codec: 'MP3',
    bitDepth: 0,
    sampleRate: 44_100,
    bitRate: 320,
    channels: 2,
    sizeBytes: 8_940_000,
    duration: 218,
    liked: false,
    plays: 14,
    waveform: makeWave(641),
    lyrics: [
      {
        time: 0,
        text: '阵雨刚停 屋檐还在滴水',
        trans: 'The shower just stopped, eaves still dripping',
      },
      { time: 16, text: '石板路映出浅浅的云影', trans: 'Flagstones mirror pale cloud reflections' },
      {
        time: 32,
        text: '巷口飘来桂花与栀子香',
        trans: 'Osmanthus and gardenia drift from the alley corner',
      },
      {
        time: 48,
        text: '旧单车的铃声清脆地响起',
        trans: 'An old bicycle bell rings crisp and clear',
      },
    ],
  },
  {
    id: 't7',
    fileName: '07 - 霓虹慢跑.flac',
    title: '霓虹慢跑',
    artist: '白昼旅人',
    album: '蓝调潮汐',
    albumArtist: '白昼旅人',
    genre: 'Synthwave',
    year: '2023',
    trackNumber: '7',
    trackTotal: '9',
    discNumber: '1',
    discsTotal: '1',
    composer: '周屿',
    conductor: '',
    lyricist: '周屿',
    publisher: '南湾独立音乐',
    comment: '',
    copyright: '© 2023 南湾独立音乐',
    rating: '4',
    pictures: '内嵌 (800×800)',
    trackReplayGain: '-7.44 dB',
    trackReplayPeak: '0.991',
    albumReplayGain: '-7.02 dB',
    albumReplayPeak: '0.985',
    quality: 'SQ',
    isCue: false,
    codec: 'FLAC',
    bitDepth: 16,
    sampleRate: 44_100,
    bitRate: 998,
    channels: 2,
    sizeBytes: 27_450_300,
    duration: 214,
    liked: true,
    plays: 12,
    waveform: makeWave(755),
    lyrics: [
      {
        time: 0,
        text: '夜风掠过江边跑道的路灯',
        trans: 'Night wind sweeps past the riverside lamps',
      },
      {
        time: 15,
        text: '鼓点推着脚步往前轻轻加速',
        trans: 'Drumbeats gently push each stride ahead',
      },
      {
        time: 31,
        text: '对岸的高楼倒映在黑亮江面',
        trans: 'Skyscrapers across the river shimmer on dark water',
      },
    ],
  },
  {
    id: 't8',
    fileName: '08 - 云端纸飞机.opus',
    title: '云端纸飞机',
    artist: '雾岛电波',
    album: '凌晨两点半',
    albumArtist: '雾岛电波',
    genre: 'Electronic',
    year: '2025',
    trackNumber: '8',
    trackTotal: '8',
    discNumber: '1',
    discsTotal: '1',
    composer: '陆沉',
    conductor: '',
    lyricist: '',
    publisher: '夜航计划',
    comment: 'Opus 256kbps',
    copyright: '© 2025 夜航计划',
    rating: '4',
    pictures: '无',
    trackReplayGain: '-6.05 dB',
    trackReplayPeak: '0.920',
    albumReplayGain: '-5.95 dB',
    albumReplayPeak: '0.901',
    quality: 'HQ',
    isCue: false,
    codec: 'Opus',
    bitDepth: 0,
    sampleRate: 48_000,
    bitRate: 256,
    channels: 2,
    sizeBytes: 6_320_100,
    duration: 196,
    liked: false,
    plays: 10,
    waveform: makeWave(868),
    lyrics: [
      {
        time: 0,
        text: '折一架纸飞机 迎着晚风轻轻掷出',
        trans: 'Folding a paper plane, launching it into the evening breeze',
      },
      {
        time: 18,
        text: '它掠过天台与橘色云层之间',
        trans: 'It glides between the rooftop and amber clouds',
      },
      {
        time: 36,
        text: '电子节拍在云端缓慢回响',
        trans: 'Electronic beats echo softly above the clouds',
      },
      {
        time: 54,
        text: '把未说完的心事寄往远方',
        trans: 'Sending unspoken thoughts toward the horizon',
      },
    ],
  },
  {
    id: 't9',
    fileName: '09 - 冬日暖炉.wav',
    title: '冬日暖炉',
    artist: '星野室内乐团',
    album: '雪国素描',
    albumArtist: '星野室内乐团',
    genre: 'Jazz / Piano',
    year: '2024',
    trackNumber: '2',
    trackTotal: '8',
    discNumber: '1',
    discsTotal: '1',
    composer: '星野悠',
    conductor: '',
    lyricist: '',
    publisher: '北极星现场',
    comment: '未压缩 PCM',
    copyright: '© 2024 北极星现场',
    rating: '5',
    pictures: '无',
    trackReplayGain: '-5.12 dB',
    trackReplayPeak: '0.884',
    albumReplayGain: '-5.30 dB',
    albumReplayPeak: '0.910',
    quality: 'SQ',
    isCue: false,
    codec: 'WAV',
    bitDepth: 16,
    sampleRate: 44_100,
    bitRate: 1411,
    channels: 2,
    sizeBytes: 44_710_000,
    duration: 252,
    liked: true,
    plays: 9,
    waveform: makeWave(979),
    lyrics: [
      {
        time: 0,
        text: '炉火噼啪作响 窗外飘着细雪',
        trans: 'The fireplace crackles softly while fine snow falls outside',
      },
      {
        time: 20,
        text: '钢琴键敲出柔和的爵士七和弦',
        trans: 'Piano keys voice warm jazz seventh chords',
      },
      {
        time: 42,
        text: '这一刻只想窝在沙发里听完一整张专辑',
        trans: 'In this moment, just curled up for the whole album',
      },
    ],
  },
  {
    id: 't10',
    fileName: '10 - 南风与稻浪.flac',
    title: '南风与稻浪',
    artist: '青石巷',
    album: '旧城拾光',
    albumArtist: '青石巷',
    genre: 'Indie Folk',
    year: '2021',
    trackNumber: '10',
    trackTotal: '12',
    discNumber: '1',
    discsTotal: '1',
    composer: '沈青',
    conductor: '',
    lyricist: '沈青',
    publisher: '青石音乐',
    comment: '',
    copyright: '© 2021 青石音乐',
    rating: '4',
    pictures: '内嵌 (1024×1024)',
    trackReplayGain: '-6.70 dB',
    trackReplayPeak: '0.935',
    albumReplayGain: '-6.90 dB',
    albumReplayPeak: '0.960',
    quality: 'SQ',
    isCue: false,
    codec: 'FLAC',
    bitDepth: 16,
    sampleRate: 44_100,
    bitRate: 910,
    channels: 2,
    sizeBytes: 26_180_900,
    duration: 229,
    liked: false,
    plays: 8,
    waveform: makeWave(1091),
    lyrics: [
      {
        time: 0,
        text: '南风吹过山坡 稻浪翻起金色波纹',
        trans: 'South wind sweeps the hillside, golden rice waves ripple',
      },
      {
        time: 18,
        text: '远处的白鹭掠过清澈溪水',
        trans: 'Distant egrets skim over the clear creek',
      },
      { time: 36, text: '夏末的蝉鸣渐渐轻了下来', trans: 'Late-summer cicadas gradually hush' },
    ],
  },
]

export const PLAYLISTS = [
  { id: 'liked', nameKey: 'demo.sidebar.plLiked', smart: false, icon: 'heart' },
  { id: 'hires', nameKey: 'demo.sidebar.plHires', smart: true, icon: 'smart' },
  { id: 'night', nameKey: 'demo.sidebar.plNight', smart: false, icon: 'playlist' },
]

export const METADATA_COLUMNS = [
  { key: 'fileName', width: 196, align: 'left', fixed: true, groupKey: 'demo.meta.groupBasic' },
  { key: 'title', width: 160, align: 'left', groupKey: 'demo.meta.groupBasic' },
  { key: 'artist', width: 136, align: 'left', groupKey: 'demo.meta.groupBasic' },
  { key: 'album', width: 148, align: 'left', groupKey: 'demo.meta.groupBasic' },
  { key: 'albumArtist', width: 128, align: 'left', groupKey: 'demo.meta.groupBasic' },
  { key: 'genre', width: 118, align: 'left', groupKey: 'demo.meta.groupBasic' },
  { key: 'year', width: 72, align: 'right', numeric: true, groupKey: 'demo.meta.groupBasic' },
  {
    key: 'trackNumber',
    width: 68,
    align: 'right',
    numeric: true,
    groupKey: 'demo.meta.groupBasic',
  },
  { key: 'trackTotal', width: 72, align: 'right', numeric: true, groupKey: 'demo.meta.groupBasic' },
  { key: 'discNumber', width: 62, align: 'right', numeric: true, groupKey: 'demo.meta.groupBasic' },
  { key: 'discsTotal', width: 66, align: 'right', numeric: true, groupKey: 'demo.meta.groupBasic' },
  { key: 'composer', width: 112, align: 'left', groupKey: 'demo.meta.groupCredits' },
  { key: 'conductor', width: 100, align: 'left', groupKey: 'demo.meta.groupCredits' },
  { key: 'lyricist', width: 112, align: 'left', groupKey: 'demo.meta.groupCredits' },
  { key: 'publisher', width: 120, align: 'left', groupKey: 'demo.meta.groupCredits' },
  { key: 'copyright', width: 132, align: 'left', groupKey: 'demo.meta.groupCredits' },
  {
    key: 'rating',
    width: 82,
    align: 'center',
    numeric: true,
    groupKey: 'demo.meta.groupCoverLyrics',
  },
  { key: 'pictures', width: 116, align: 'center', groupKey: 'demo.meta.groupCoverLyrics' },
  { key: 'lyricsPreview', width: 150, align: 'left', groupKey: 'demo.meta.groupCoverLyrics' },
  { key: 'comment', width: 136, align: 'left', groupKey: 'demo.meta.groupCoverLyrics' },
  {
    key: 'trackReplayGain',
    width: 88,
    align: 'right',
    numeric: true,
    groupKey: 'demo.meta.groupReplayGain',
  },
  {
    key: 'trackReplayPeak',
    width: 82,
    align: 'right',
    numeric: true,
    groupKey: 'demo.meta.groupReplayGain',
  },
  {
    key: 'albumReplayGain',
    width: 88,
    align: 'right',
    numeric: true,
    groupKey: 'demo.meta.groupReplayGain',
  },
  {
    key: 'albumReplayPeak',
    width: 82,
    align: 'right',
    numeric: true,
    groupKey: 'demo.meta.groupReplayGain',
  },
]

export const DEFAULT_VISIBLE_COLUMNS = new Set(
  METADATA_COLUMNS.filter(
    (c) => c.groupKey === 'demo.meta.groupBasic' || c.groupKey === 'demo.meta.groupCoverLyrics',
  ).map((c) => c.key),
)

export const HOME_STATS = {
  weekHours: '14.6',
  weekLikes: '18',
  streakDays: '12',
}

export function formatTime(sec) {
  const s = Math.max(0, Math.floor(sec || 0))
  const m = Math.floor(s / 60)
  const rem = s % 60
  return `${m}:${String(rem).padStart(2, '0')}`
}

export function formatTotalDuration(totalSec) {
  const mins = Math.round(totalSec / 60)
  if (mins >= 60) {
    const h = Math.floor(mins / 60)
    const m = mins % 60
    return t('demo.duration.hoursMinutes', { h, m })
  }
  return t('demo.duration.minutes', { m: mins })
}

export function formatBytes(bytes) {
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
  }
  if (bytes >= 1024 * 1024) {
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  }
  return `${Math.round(bytes / 1024)} KB`
}

export function formatAudioSpecs(t) {
  const parts = []
  if (t.bitDepth > 0) {
    parts.push(`${t.bitDepth}-bit`)
  }
  if (t.sampleRate) {
    const khz = t.sampleRate / 1000
    parts.push(Number.isInteger(khz) ? `${khz}kHz` : `${khz.toFixed(1)}kHz`)
  }
  if (t.bitRate) {
    parts.push(`${t.bitRate}kbps`)
  }
  if (t.channels === 1) {
    parts.push('Mono')
  } else if (t.channels === 2) {
    parts.push('Stereo')
  }
  return parts.join(' / ')
}

export function audioSpec(track) {
  const label = track.codec || ''
  let detail = ''
  if (track.bitDepth > 0) {
    if (track.sampleRate > 0) {
      const khz = track.sampleRate / 1000
      const sr = Number.isInteger(khz) ? `${khz} kHz` : `${khz.toFixed(1)} kHz`
      detail = `${track.bitDepth}-bit / ${sr}`
    } else {
      detail = `${track.bitDepth}-bit`
    }
  } else if (track.bitRate > 0) {
    detail = `${track.bitRate} kbps`
  } else if (track.sampleRate > 0) {
    const khz = track.sampleRate / 1000
    detail = Number.isInteger(khz) ? `${khz} kHz` : `${khz.toFixed(1)} kHz`
  }
  return [label, detail].filter(Boolean).join(' · ')
}
