/**
 * 官网与交互演示的双语（zh-CN / en）支持。
 * 优先级：URL `?lang=` > localStorage("zeo-lang") > navigator.language。
 */

const TRANSLATIONS = {
  'zh-CN': {
    page: {
      title: 'Zeo Player — 原生本地音乐播放器',
      description:
        'Zeo Player 是纯 Rust 编写的本地音乐播放器，里面没有浏览器，也不用登录账号。支持 24 字段标签大表、在线自动补全、乱码修复、无缝播放与 10 段均衡器。',
      ogLocale: 'zh_CN',
      ogTitle: 'Zeo Player — 原生本地音乐播放器',
      ogDescription:
        '纯 Rust 编写的本地音乐播放器，没有浏览器，不用登录账号。开源免费，支持 macOS 和 Windows。',
      twitterDescription: '纯 Rust 编写的本地音乐播放器，开源免费，支持 macOS 和 Windows。',
    },
    nav: {
      aria: '主导航',
      preview: '体验',
      features: '功能',
      download: '下载',
      repoTitle: 'GitHub 仓库',
      themeLight: '切换到浅色模式',
      themeDark: '切换到深色模式',
      langLabel: 'EN',
      langTitle: 'Switch to English',
    },
    hero: {
      pill: '开源免费 · 纯 Rust 原生 · macOS & Windows',
      titleHtml: '原生、轻快的<span class="gradient-text">本地音乐播放器</span>',
      desc: '纯 Rust 编写，没有浏览器，不用登录账号。播放淡入淡出、10 段均衡器、音量均衡；播放随机算法优化，歌词大屏；多维表格用于整理曲库，支持在线自动补全和模板批量改名等功能。',
      downloadBtn: '下载',
      repoBtn: 'GitHub 仓库',
      quickTabsAria: '快捷切换演示视图',
      tabHome: '首页',
      tabLibrary: '音乐库',
      tabMetadata: '元数据',
      tabNowPlaying: '全屏播放',
      hint: '可直接操作：切页、点播、拖拽进度、编辑元数据、点左下角封面打开全屏',
    },
    features: {
      title: '好听，也好管',
      subtitle: '把存放音乐的文件夹加进来，听歌和整理标签都在这一处。',
      matchTitle: '缺标签？在线搜一下就好',
      matchDesc:
        '老曲库缺封面、缺歌词或者信息不全，不用再切去别的软件。编辑单曲时搜一下就能回填；选中一批曲目也能自动匹配——先预览微调，确认后再写回文件，改错了随时能还原。',
      matchMultiSource: '多源智能聚合',
      matchDurationCheck: '时长校验',
      matchFillMode: '仅补空字段 / 覆盖',
      tableTitle: '一张大表，管好整个曲库',
      tableDesc:
        '24 个元数据字段摆在一张表里，几万首歌滚起来也不卡。列可自由显隐、拖宽、排序，单选或批量修改，正在播的歌改完照常续播。',
      tableItem1Html:
        '<strong>乱码修复</strong>：自动认出 GBK、Big5、Shift-JIS、EUC-KR 等误读乱码，认不准的原样保留',
      tableItem2Html:
        '<strong>模板批量改名</strong>：按 <code>{track:02d} - {artist} - {title}</code> 整理文件名，同名 <code>.lrc</code> 和封面跟着改',
      tableItem3Html:
        '<strong>导出与回滚</strong>：内嵌歌词和封面可批量导出；最近 30 次修改都有快照，随时撤回',
      audioTitle: '听起来顺耳',
      audioItem1Html: '<strong>曲间无缝</strong>：自然播完前预载下一首，现场和概念专辑不停顿',
      audioItem2Html: '<strong>10 段均衡器</strong>：31 Hz–16 kHz，拖动平滑不爆音，自带防削波',
      audioItem3Html:
        '<strong>温柔音量</strong>：暂停与切歌时淡出淡入，ReplayGain 统一不同专辑的响度',
      audioItem4Html:
        '<strong>贴心细节</strong>：随机播放摊开同一艺术家，避免连着撞车；拔耳机或断蓝牙自动暂停',
      lyricsTitle: '全屏听歌，看歌词',
      lyricsItem1Html:
        '<strong>封面主色背景</strong>：提取当前封面色调平滑过渡，底下配一条能拖动的波形进度条',
      lyricsItem2Html:
        '<strong>逐行歌词</strong>：支持同名 <code>.lrc</code> 和内嵌歌词，点哪一句就跳到哪一句',
      lyricsItem3Html:
        '<strong>单曲偏移微调</strong>：歌词对不上拍？按单曲在 ±30 秒内微调，以后都会记住',
      libraryTitle: '文件夹动了，曲库跟着变',
      libraryItem1Html:
        '<strong>自动同步</strong>：监听音乐文件夹，外部增删改名即时生效；文件挪了位置，播放记录和歌单都还在',
      libraryItem2Html:
        '<strong>智能歌单</strong>：按艺术家、专辑、流派、采样率等条件筛选，曲库变了自动更新',
      libraryItem3Html:
        '<strong>顺手浏览</strong>：悬停序号直接播，点专辑名进专辑页，列表太长也能一键回到正在播的那首',
      desktopTitle: '顺手的桌面体验',
      desktopItem1Html:
        '<strong>命令面板</strong>：按 <code>⌘K</code> / <code>Ctrl+K</code> 搜歌、切页面、跳设置，手不用离开键盘',
      desktopItem2Html: '<strong>快捷键全可改</strong>：应用内和全局快捷键随便重绑，撞键了会提醒你',
      desktopItem3Html:
        '<strong>随你喜欢的样子</strong>：浅色、深色或跟随系统，主题色可选黑白、跟随封面或自己挑颜色，字体也能换',
      desktopItem4Html:
        '<strong>融入系统</strong>：菜单栏 / 托盘常驻，支持 macOS Now Playing 和 Windows SMTC 封面通知，新版本在应用里直接更新',
    },
    download: {
      title: '下载',
      subtitle: '开源免费，通过 GitHub Releases 发布，装好之后在应用里直接更新。',
      macosDesc: 'AppKit 原生界面，支持菜单栏播控、Now Playing 和键盘媒体键。',
      macosBtn: '下载 macOS 版 (.dmg)',
      macosSub: '去 GitHub Releases 看全部版本',
      winDesc: 'Win32 + Direct2D 原生渲染，支持 SMTC 媒体通知封面和任务栏托盘。',
      winBtn: '下载 Windows 安装包 (.exe)',
      winSub: '去 GitHub Releases 下便携压缩包',
      formatsAria: '支持的音频格式',
      formatsLabel: '支持格式',
    },
    footer: {
      tagline: '纯 Rust 编写的本地音乐播放器，开源免费。',
      links: '链接',
      repo: 'GitHub 仓库',
      releases: 'Releases',
      issues: '问题反馈',
      platforms: '支持平台',
      macosPlat: 'macOS 12+（Apple Silicon）',
      winPlat: 'Windows 10 / 11（x64）',
    },
    demo: {
      sidebar: {
        aria: '应用侧栏',
        searchAria: '搜索',
        searchPlaceholder: '搜索...',
        libraryGroup: '曲库',
        playlistsHeading: '歌单',
        newPlaylist: '新建歌单',
        settings: '设置',
        home: '首页',
        library: '音乐库',
        artists: '艺术家',
        albums: '专辑',
        metadata: '元数据',
        plLiked: '我喜欢的音乐',
        plHires: 'Hi-Res 无损精选',
        plNight: '深夜工作学习',
        toastPreview: '交互预览重点展示首页、音乐库、元数据与全屏播放',
        toastSwitchedLib: '已切换到曲库列表',
        toastSearch: '全局搜索：桌面端按 ⌘K / Ctrl+K 快速检索曲目、专辑与艺术家',
        toastTheme: '点击页面右上角主题按钮可实时切换应用深浅色模式',
        toastPlaylist: '支持本地歌单、智能筛选歌单、标签与文件夹目录树',
      },
      home: {
        greetMorning: '早上好',
        greetMorningSub: '新的一天，从一首喜欢的歌开始',
        greetNoon: '中午好',
        greetNoonSub: '歇一会儿，听点轻松的',
        greetAfternoon: '下午好',
        greetAfternoonSub: '下午困倦的时候，来点提神的',
        greetEvening: '晚上好',
        greetEveningSub: '戴上耳机，让世界安静一会儿',
        greetNight: '夜深了',
        greetNightSub: '适合听点慢的，别熬太晚',
        artistTracks: '%{count} 首',
        likeAria: '喜欢',
        weekHoursLbl: '本周时长',
        weekLikesUnit: '首',
        weekLikesLbl: '新增收藏',
        streakUnit: '天',
        streakLbl: '连续收听',
        localLibrary: '本地曲库',
        pickedTitle: '随机翻到了「%{title}」',
        playNow: '立即播放',
        addToQueue: '添加到队列',
        reroll: '换一批',
        recentPlayed: '最近播放',
        hotArtists: '热门艺术家',
        newAdded: '新添加',
        colTitle: '标题',
        colAlbum: '专辑',
        colDuration: '时长',
        toastPlayingArtist: '正在播放 %{name} 的热门曲目',
        toastQueuedFeatured: '已将 %{count} 首随机推荐加入队列',
      },
      library: {
        title: '音乐库',
        subtitle: '%{count} 首曲目 · %{duration}',
        playAll: '播放全部',
        playAria: '播放',
        pauseAria: '暂停',
        likeAria: '喜欢',
        colTitle: '标题',
        colAlbum: '专辑',
        colSize: '大小',
        colDuration: '时长',
      },
      player: {
        queueAria: '播放队列',
        queueTitle: '播放队列 (%{count})',
        closeQueue: '关闭队列',
        expandAria: '展开全屏播放',
        notPlaying: '未在播放',
        pickTrack: '从曲库选一首开始',
        loopTitle: '循环模式（顺序 / 单曲 / 随机）',
        loopAria: '切换循环模式',
        prev: '上一首',
        playPause: '播放/暂停',
        playPauseAria: '播放或暂停',
        next: '下一首',
        like: '喜欢',
        likeAria: '喜欢当前曲目',
        progressAria: '播放进度',
        mute: '静音',
        volumeAria: '音量',
        fullScreen: '全屏播放',
      },
      nowPlaying: {
        waveAria: '波形播放进度',
        offsetAria: '歌词时间偏移',
        offsetPlusTitle: '提前 0.5 秒',
        offsetPlusAria: '歌词提前 0.5 秒',
        offsetResetTitle: '点击重置偏移',
        offsetMinusTitle: '延后 0.5 秒',
        offsetMinusAria: '歌词延后 0.5 秒',
        closeTitle: '收起 (Esc)',
        closeAria: '收起全屏播放',
        moreTitle: '更多',
        moreAria: '更多操作',
        loop: '循环模式',
        moreToast: '支持查看文件位置、编辑曲目信息与切换波形/普通进度条',
      },
      meta: {
        title: '元数据',
        subtitle: '%{total} 首曲目 · 已选 %{sel} 首',
        filterPlaceholder: '筛选文件名、标题、艺术家、专辑、标签',
        filterAria: '筛选元数据',
        columnsBtn: '显示列 (%{shown}/%{total})',
        selectCols: '选择显示列',
        allCols: '全选',
        defaultCols: '默认',
        selectAll: '全选',
        deselectAll: '取消选择',
        toolMatch: '自动匹配元数据',
        toolEncoding: '乱码修复',
        toolRename: '批量重命名',
        toolConvert: '转换格式',
        toolHistory: '标签历史',
        toolInlineRename: '内联重命名',
        toolReplaceCover: '更换封面图片',
        toolImportLyrics: '从文件导入歌词',
        singlePanelAria: '单曲元数据编辑',
        batchPanelAria: '批量元数据编辑',
        renameTitle: '重命名',
        save: '保存',
        apply: '应用',
        closePanel: '关闭面板',
        batchTitle: '批量编辑 · 已选 %{count} 首',
        batchHint: '填写需要统一修改的字段，留空项将保持每首曲目原有标签不变。',
        keepUnchanged: '保持不变',
        multiValues: '多个值（输入以统一覆盖）',
        pairNumAria: '%{label}号',
        pairTotalAria: '%{label}总数',
        rateStarAria: '评分 %{n} 星',
        lyricsPreview: '%{count} 行 · %{first}',
        coverLabel: '封面',
        replaceCover: '更换图片…',
        removeCover: '移除封面',
        importLyrics: '从文件导入歌词…',
        copyLabel: '复制%{label}',
        groupBasic: '基本信息',
        groupCredits: '人员与版权',
        groupCoverLyrics: '封面与歌词',
        groupReplayGain: 'ReplayGain',
        groupAudio: '音频参数',
        col: {
          fileName: '文件名',
          title: '标题',
          artist: '艺术家',
          album: '专辑',
          albumArtist: '专辑艺术家',
          genre: '流派',
          year: '年份',
          trackNumber: '音轨号',
          trackTotal: '音轨总数',
          discNumber: '碟号',
          discsTotal: '碟总数',
          composer: '作曲',
          conductor: '指挥',
          lyricist: '作词',
          publisher: '发行商',
          copyright: '版权',
          rating: '评分',
          pictures: '封面状态',
          lyricsPreview: '歌词',
          comment: '注释',
          trackReplayGain: '音轨增益',
          trackReplayPeak: '音轨峰值',
          albumReplayGain: '专辑增益',
          albumReplayPeak: '专辑峰值',
        },
        fieldTrack: '音轨',
        fieldDisc: '碟号',
        techQuality: '品质',
        techCodec: '编码',
        techTagType: '标签类型',
        techSampleRate: '采样率',
        techBitDepth: '位深',
        techBitRate: '比特率',
        techChannels: '声道',
        techDuration: '时长',
        techSize: '大小',
        techMtime: '修改时间',
        techAdded: '入库时间',
        techFolder: '文件夹',
        localLibraryFallback: '本地曲库',
        noPictures: '无',
        toastRemovedCover: '已移除内嵌封面标记',
        toastCopied: '已复制：%{val}',
        toastTool: '%{label}：在桌面端支持预览差异、写回标签与快照还原',
        toastSaved: '已保存标签修改',
        toastBatchEmpty: '未填写需要覆盖的字段',
        toastBatchApplied: '已批量应用到 %{count} 首曲目',
      },
      duration: {
        hoursMinutes: '%{h} 小时 %{m} 分钟',
        minutes: '%{m} 分钟',
      },
    },
  },
  en: {
    page: {
      title: 'Zeo Player — Native Local Music Player',
      description:
        'Zeo Player is a local-first music player written in pure Rust — no embedded browser, no account login. Features a 24-column metadata table, online auto-matching, encoding repair, gapless playback, and a 10-band EQ.',
      ogLocale: 'en_US',
      ogTitle: 'Zeo Player — Native Local Music Player',
      ogDescription:
        'Local-first music player written in pure Rust. No browser, no account. Open source for macOS and Windows.',
      twitterDescription:
        'Local-first music player written in pure Rust. Open source for macOS and Windows.',
    },
    nav: {
      aria: 'Main navigation',
      preview: 'Preview',
      features: 'Features',
      download: 'Download',
      repoTitle: 'GitHub Repository',
      themeLight: 'Switch to light mode',
      themeDark: 'Switch to dark mode',
      langLabel: '中文',
      langTitle: '切换到简体中文',
    },
    hero: {
      pill: 'Open Source · Pure Rust Native · macOS & Windows',
      titleHtml: 'A fast, native <span class="gradient-text">local music player</span>',
      desc: 'Written in pure Rust with no browser engine and no login required. Smooth fade-in/out, 10-band EQ, ReplayGain, golden-ratio artist shuffle, full-screen lyrics, and a 24-column metadata table with online auto-matching and template batch rename.',
      downloadBtn: 'Download',
      repoBtn: 'GitHub',
      quickTabsAria: 'Quick-switch demo view',
      tabHome: 'Home',
      tabLibrary: 'Library',
      tabMetadata: 'Metadata',
      tabNowPlaying: 'Now Playing',
      hint: 'Interactive demo: switch views, play tracks, scrub progress, edit metadata, or click the cover to open Full Screen',
    },
    features: {
      title: 'Great sound, effortless library care',
      subtitle: 'Point it at your music folders—listen and organize tags all in one place.',
      matchTitle: 'Missing tags? Look them up online',
      matchDesc:
        "Old libraries missing covers, lyrics, or fields don't need another app. Search from the single-track editor or auto-match a batch—preview and tweak first, write back with confidence, and roll back anytime.",
      matchMultiSource: 'Multi-source Aggregation',
      matchDurationCheck: 'Duration Check',
      matchFillMode: 'Fill Empty / Overwrite',
      tableTitle: 'One table to manage your entire library',
      tableDesc:
        '24 metadata fields in one smooth virtualized table—even tens of thousands of tracks scroll effortlessly. Show/hide, resize, and sort columns, edit single or multiple tracks without interrupting playback.',
      tableItem1Html:
        '<strong>Encoding Repair</strong>: Automatically detects mojibake from GBK, Big5, Shift-JIS, EUC-KR, and leaves uncertain text untouched',
      tableItem2Html:
        '<strong>Template Batch Rename</strong>: Organize filenames with patterns like <code>{track:02d} - {artist} - {title}</code>, renaming matching <code>.lrc</code> and covers together',
      tableItem3Html:
        '<strong>Export & Rollback</strong>: Batch export embedded lyrics and covers; snapshots of the last 30 writes let you undo anytime',
      audioTitle: 'Engineered for clean listening',
      audioItem1Html:
        '<strong>Gapless Playback</strong>: Preloads the next track before the current one ends so live and concept albums flow seamlessly',
      audioItem2Html:
        '<strong>10-Band Equalizer</strong>: 31 Hz–16 kHz with smooth real-time sliders and built-in headroom clipping protection',
      audioItem3Html:
        '<strong>Gentle Volume</strong>: Smooth fade-in/out on pause and track change, plus ReplayGain loudness normalization',
      audioItem4Html:
        '<strong>Thoughtful Details</strong>: Shuffle spreads tracks from the same artist; auto-pauses when headphones or Bluetooth disconnect',
      lyricsTitle: 'Full-screen listening & synced lyrics',
      lyricsItem1Html:
        '<strong>Cover-Reactive Backdrop</strong>: Smoothly transitions using dominant cover colors, paired with a scrubbable waveform bar',
      lyricsItem2Html:
        '<strong>Line-by-Line Lyrics</strong>: Supports sidecar <code>.lrc</code> and embedded lyrics—click any line to seek',
      lyricsItem3Html:
        '<strong>Per-Track Offset</strong>: Lyrics slightly off-beat? Nudge within ±30s per track and it stays remembered',
      libraryTitle: 'Folders move, your library follows',
      libraryItem1Html:
        '<strong>Auto-Sync</strong>: Watches music folders for additions, deletes, and moves while preserving play stats and playlists',
      libraryItem2Html:
        '<strong>Smart Playlists</strong>: Filter by artist, album, genre, sample rate, and more—auto-updates as your library changes',
      libraryItem3Html:
        '<strong>Quick Browsing</strong>: Hover track numbers to play, click album links to jump, or locate the playing track in long lists',
      desktopTitle: 'A native desktop experience',
      desktopItem1Html:
        '<strong>Command Palette</strong>: Press <code>⌘K</code> / <code>Ctrl+K</code> to search tracks, jump views, or open settings without leaving the keyboard',
      desktopItem2Html:
        '<strong>Rebindable Shortcuts</strong>: Customize both in-app and global hotkeys with built-in conflict detection',
      desktopItem3Html:
        '<strong>Your Look</strong>: Light, dark, or system theme; monochrome, cover-reactive, preset, or custom hex accents; custom UI fonts',
      desktopItem4Html:
        '<strong>OS Integration</strong>: Menu bar / system tray, macOS Now Playing and Windows SMTC artwork, and in-app updates',
    },
    download: {
      title: 'Download',
      subtitle: 'Open source and free via GitHub Releases, with built-in in-app updates.',
      macosDesc: 'Native AppKit UI with menu bar controls, Now Playing, and media key support.',
      macosBtn: 'Download for macOS (.dmg)',
      macosSub: 'View all releases on GitHub',
      winDesc: 'Native Win32 + Direct2D rendering with SMTC artwork notifications and system tray.',
      winBtn: 'Download for Windows (.exe)',
      winSub: 'Portable archives on GitHub Releases',
      formatsAria: 'Supported audio formats',
      formatsLabel: 'Formats',
    },
    footer: {
      tagline: 'A local-first desktop music player written in pure Rust. Open source and free.',
      links: 'Links',
      repo: 'GitHub Repository',
      releases: 'Releases',
      issues: 'Issues',
      platforms: 'Platforms',
      macosPlat: 'macOS 12+ (Apple Silicon)',
      winPlat: 'Windows 10 / 11 (x64)',
    },
    demo: {
      sidebar: {
        aria: 'Sidebar',
        searchAria: 'Search',
        searchPlaceholder: 'Search...',
        libraryGroup: 'LIBRARY',
        playlistsHeading: 'Playlists',
        newPlaylist: 'New Playlist',
        settings: 'Settings',
        home: 'Home',
        library: 'Library',
        artists: 'Artists',
        albums: 'Albums',
        metadata: 'Metadata',
        plLiked: 'Favorites',
        plHires: 'Hi-Res Picks',
        plNight: 'Late Night Focus',
        toastPreview: 'Interactive preview highlights Home, Library, Metadata, and Now Playing',
        toastSwitchedLib: 'Switched to Library view',
        toastSearch:
          'Global search: press ⌘K / Ctrl+K on desktop to jump to tracks, albums, and artists',
        toastTheme: 'Use the theme toggle in the top-right to switch light and dark modes',
        toastPlaylist: 'Supports manual playlists, smart rule playlists, tags, and folder trees',
      },
      home: {
        greetMorning: 'Good Morning',
        greetMorningSub: 'Start your day with a favorite track',
        greetNoon: 'Good Afternoon',
        greetNoonSub: 'Take a breather with something easy',
        greetAfternoon: 'Good Afternoon',
        greetAfternoonSub: 'A little boost for the afternoon',
        greetEvening: 'Good Evening',
        greetEveningSub: 'Put on headphones and let the world quiet down',
        greetNight: 'Late Night',
        greetNightSub: 'Something slow before calling it a night',
        artistTracks: '%{count} tracks',
        likeAria: 'Like',
        weekHoursLbl: 'This Week',
        weekLikesUnit: '',
        weekLikesLbl: 'New Likes',
        streakUnit: 'd',
        streakLbl: 'Day Streak',
        localLibrary: 'Local Library',
        pickedTitle: 'Picked "%{title}"',
        playNow: 'Play Now',
        addToQueue: 'Add to Queue',
        reroll: 'Shuffle Pick',
        recentPlayed: 'Recently Played',
        hotArtists: 'Top Artists',
        newAdded: 'Recently Added',
        colTitle: 'Title',
        colAlbum: 'Album',
        colDuration: 'Duration',
        toastPlayingArtist: 'Playing top tracks by %{name}',
        toastQueuedFeatured: 'Added %{count} picked tracks to queue',
      },
      library: {
        title: 'Library',
        subtitle: '%{count} tracks · %{duration}',
        playAll: 'Play All',
        playAria: 'Play',
        pauseAria: 'Pause',
        likeAria: 'Like',
        colTitle: 'Title',
        colAlbum: 'Album',
        colSize: 'Size',
        colDuration: 'Duration',
      },
      player: {
        queueAria: 'Play Queue',
        queueTitle: 'Play Queue (%{count})',
        closeQueue: 'Close Queue',
        expandAria: 'Open Full Screen',
        notPlaying: 'Not Playing',
        pickTrack: 'Pick a track from your library',
        loopTitle: 'Loop Mode (List / Single / Shuffle)',
        loopAria: 'Switch Loop Mode',
        prev: 'Previous',
        playPause: 'Play / Pause',
        playPauseAria: 'Play or Pause',
        next: 'Next',
        like: 'Like',
        likeAria: 'Like current track',
        progressAria: 'Playback Progress',
        mute: 'Mute',
        volumeAria: 'Volume',
        fullScreen: 'Full Screen',
      },
      nowPlaying: {
        waveAria: 'Waveform Progress',
        offsetAria: 'Lyrics Time Offset',
        offsetPlusTitle: '0.5s Earlier',
        offsetPlusAria: 'Lyrics 0.5s Earlier',
        offsetResetTitle: 'Click to reset offset',
        offsetMinusTitle: '0.5s Later',
        offsetMinusAria: 'Lyrics 0.5s Later',
        closeTitle: 'Collapse (Esc)',
        closeAria: 'Close Full Screen Player',
        moreTitle: 'More',
        moreAria: 'More Actions',
        loop: 'Loop Mode',
        moreToast: 'Supports Reveal in Finder/Explorer, Edit Metadata, and Waveform/Bar toggle',
      },
      meta: {
        title: 'Metadata',
        subtitle: '%{total} tracks · %{sel} selected',
        filterPlaceholder: 'Filter filename, title, artist, album, tag',
        filterAria: 'Filter Metadata',
        columnsBtn: 'Columns (%{shown}/%{total})',
        selectCols: 'Visible Columns',
        allCols: 'All',
        defaultCols: 'Default',
        selectAll: 'Select All',
        deselectAll: 'Clear',
        toolMatch: 'Auto-Match Metadata',
        toolEncoding: 'Fix Mojibake',
        toolRename: 'Batch Rename',
        toolConvert: 'Convert Format',
        toolHistory: 'Tag History',
        toolInlineRename: 'Inline Rename',
        toolReplaceCover: 'Change Cover Image',
        toolImportLyrics: 'Import Lyrics from File',
        singlePanelAria: 'Edit Track Metadata',
        batchPanelAria: 'Batch Edit Metadata',
        renameTitle: 'Rename',
        save: 'Save',
        apply: 'Apply',
        closePanel: 'Close Panel',
        batchTitle: 'Batch Edit · %{count} Selected',
        batchHint:
          "Fill in fields to overwrite across all selected tracks; empty fields keep each track's existing value.",
        keepUnchanged: 'Keep unchanged',
        multiValues: 'Multiple values (enter to overwrite)',
        pairNumAria: '%{label} Number',
        pairTotalAria: '%{label} Total',
        rateStarAria: 'Rate %{n} stars',
        lyricsPreview: '%{count} lines · %{first}',
        coverLabel: 'Cover',
        replaceCover: 'Change Image…',
        removeCover: 'Remove Cover',
        importLyrics: 'Import Lyrics…',
        copyLabel: 'Copy %{label}',
        groupBasic: 'Basic Info',
        groupCredits: 'Credits & Rights',
        groupCoverLyrics: 'Cover & Lyrics',
        groupReplayGain: 'ReplayGain',
        groupAudio: 'Audio Specs',
        col: {
          fileName: 'File Name',
          title: 'Title',
          artist: 'Artist',
          album: 'Album',
          albumArtist: 'Album Artist',
          genre: 'Genre',
          year: 'Year',
          trackNumber: 'Track #',
          trackTotal: 'Track Total',
          discNumber: 'Disc #',
          discsTotal: 'Disc Total',
          composer: 'Composer',
          conductor: 'Conductor',
          lyricist: 'Lyricist',
          publisher: 'Publisher',
          copyright: 'Copyright',
          rating: 'Rating',
          pictures: 'Cover',
          lyricsPreview: 'Lyrics',
          comment: 'Comment',
          trackReplayGain: 'Track Gain',
          trackReplayPeak: 'Track Peak',
          albumReplayGain: 'Album Gain',
          albumReplayPeak: 'Album Peak',
        },
        fieldTrack: 'Track',
        fieldDisc: 'Disc',
        techQuality: 'Quality',
        techCodec: 'Codec',
        techTagType: 'Tag Type',
        techSampleRate: 'Sample Rate',
        techBitDepth: 'Bit Depth',
        techBitRate: 'Bit Rate',
        techChannels: 'Channels',
        techDuration: 'Duration',
        techSize: 'Size',
        techMtime: 'Modified',
        techAdded: 'Added',
        techFolder: 'Folder',
        localLibraryFallback: 'Local Library',
        noPictures: 'None',
        toastRemovedCover: 'Removed embedded cover marker',
        toastCopied: 'Copied: %{val}',
        toastTool:
          '%{label}: supports diff preview, file write-back, and snapshot rollback on desktop',
        toastSaved: 'Saved metadata changes',
        toastBatchEmpty: 'No fields filled to overwrite',
        toastBatchApplied: 'Applied changes to %{count} tracks',
      },
      duration: {
        hoursMinutes: '%{h} hr %{m} min',
        minutes: '%{m} min',
      },
    },
  },
}

function detectInitialLang() {
  try {
    const param = new URLSearchParams(window.location.search).get('lang')
    if (param === 'en' || param === 'zh-CN') {
      return param
    }
    if (param && param.toLowerCase().startsWith('zh')) {
      return 'zh-CN'
    }
    const saved = localStorage.getItem('zeo-lang')
    if (saved === 'en' || saved === 'zh-CN') {
      return saved
    }
  } catch {}
  const nav = (navigator.language || 'en').toLowerCase()
  return nav.startsWith('zh') ? 'zh-CN' : 'en'
}

let currentLang = detectInitialLang()
const langListeners = new Set()

export function getLang() {
  return currentLang
}

export function onLangChange(fn) {
  langListeners.add(fn)
  return () => langListeners.delete(fn)
}

export function t(key, vars) {
  const parts = key.split('.')
  let node = TRANSLATIONS[currentLang]
  for (const p of parts) {
    if (node == null || typeof node !== 'object') {
      node = undefined
      break
    }
    node = node[p]
  }
  let str = typeof node === 'string' ? node : key
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      str = str.replaceAll(`%{${k}}`, String(v))
    }
  }
  return str
}

export function applyPageTranslations() {
  document.documentElement.lang = currentLang
  document.title = t('page.title')

  const setMeta = (sel, val) => {
    const el = document.querySelector(sel)
    if (el) {
      el.setAttribute('content', val)
    }
  }
  setMeta('meta[name="description"]', t('page.description'))
  setMeta('meta[property="og:locale"]', t('page.ogLocale'))
  setMeta('meta[property="og:title"]', t('page.ogTitle'))
  setMeta('meta[property="og:description"]', t('page.ogDescription'))
  setMeta('meta[name="twitter:title"]', t('page.ogTitle'))
  setMeta('meta[name="twitter:description"]', t('page.twitterDescription'))

  document.querySelectorAll('[data-i18n]').forEach((el) => {
    el.textContent = t(el.dataset.i18n)
  })
  document.querySelectorAll('[data-i18n-html]').forEach((el) => {
    el.innerHTML = t(el.dataset.i18nHtml)
  })
  document.querySelectorAll('[data-i18n-title]').forEach((el) => {
    el.setAttribute('title', t(el.dataset.i18nTitle))
  })
  document.querySelectorAll('[data-i18n-aria]').forEach((el) => {
    el.setAttribute('aria-label', t(el.dataset.i18nAria))
  })

  const langBtn = document.getElementById('langToggle')
  if (langBtn) {
    langBtn.textContent = t('nav.langLabel')
    langBtn.setAttribute('title', t('nav.langTitle'))
    langBtn.setAttribute('aria-label', t('nav.langTitle'))
  }
}

export function setLang(lang) {
  const next = lang === 'en' ? 'en' : 'zh-CN'
  if (next === currentLang) {
    return
  }
  currentLang = next
  try {
    localStorage.setItem('zeo-lang', next)
  } catch {}
  applyPageTranslations()
  langListeners.forEach((fn) => fn(next))
}
