# Zeo Player

English | [简体中文](README_CN.md)

A lightweight, fast, native local desktop music player built with [nsh.dev](https://nsh.dev) for macOS and Windows — no WebView, small footprint.

Supports MP3, FLAC, WAV, AIFF, M4A (AAC / ALAC), AAC, OGG (Vorbis / Opus), Opus, WavPack, APE, and CUE sheets.

Website: https://subframe7536.github.io/zeo-player-nsh/

## Features

### Library & Tags

- **Metadata Table**: Manage metadata across your entire library in a multi-column table that scrolls smoothly even with tens of thousands of tracks. Show/hide, resize, sort, and filter columns; edit single or multiple tracks directly into files without interrupting playback.
- **Online Matching**: Smart multi-source search for single tracks or batches. In the single-track editor, choose tags, cover art, and lyrics independently, even from different results.
- **Metadata Tools**: Batch rename by template; auto-fix garbled text encodings (GBK / Big5 / Shift-JIS / EUC-KR); batch import and export lyrics and covers.
- **Format Conversion**: Convert audio files to other formats using [ffmpeg](https://ffmpeg.org).
- **Metadata History**: Keeps snapshots of the last 30 tag writes (including covers) for one-click rollback.
- **Smart Playlists**: Build auto-updating smart playlists from rules on artist, album, genre, sample rate, and more.
- **Album Browsing**: Switch between tracks and albums on an artist’s page, or open the playing track’s album from the full-screen player. When tracks repeat across channel counts or codecs, choose an audio version or show all versions.
- **CUE Sheets**: Automatically splits single-image audio files paired with a `.cue` into tracks with automatic encoding detection, reading fields automatically with partial edit support.
- **Artist & Genre Splitting**: Split genre fields into multiple tags with automatic grouping, customizable separators, and direct right-click editing.

### Playback

- **Gapless Playback**: Preloads the next track before the current one finishes for seamless transitions.
- **10-Band Equalizer**: 31 Hz–16 kHz with smooth adjustment and headroom clipping protection.
- **Shuffle Algorithm**: Optimized shuffle that minimizes consecutive tracks from the same artist. In Shuffle mode, refresh the queue order without restarting the current track. Tracks you skip in Shuffle mode move toward the end of later shuffles; the effect fades over time and with full listens, and can be turned off or reset in Settings.
- **Volume Optimization**: Smooth fade-in/fade-out on pause and track changes, ReplayGain loudness normalization, and auto-pause when headphones or Bluetooth disconnect.

### Interface & System

- **Full-Screen Player**: Transitions smoothly with dominant cover colors, featuring a waveform progress bar, line-by-line synced lyrics, and per-track lyric offset adjustment.
- **Keyboard Support**: Press `⌘K` / `Ctrl+K` to open the Command Palette for searching tracks or jumping to settings; customize both in-app and global shortcuts.
- **Themes & Fonts**: Light, dark, or system appearance; neutral, cover-reactive, preset, or custom hex accent colors; optional Mica / Acrylic translucent window materials; customizable UI font family.
- **System Integration**: Menu bar / system tray support, macOS Now Playing and Windows SMTC artwork notifications.
- **In-app Updates**: Read release notes, skip a version, or download in the background. Install and restart now or install when you quit. Supports a system proxy and custom update mirror.

## Download

Download from [GitHub Releases](https://github.com/subframe7536/zeo-player-nsh/releases/latest):

- **macOS**: Apple Silicon, macOS 12+ (`.dmg`)
- **Windows**: x64, Windows 10 / 11 (`.exe`)

**Portable mode**: Create a `data` directory next to `ZeoPlayer.exe` (Windows) or next to `ZeoPlayer.app` (macOS) before launching to store all settings, the database, and the cover cache locally instead of the system data directory.

## Not Yet Supported

Word-by-word (karaoke) lyrics, Linux builds.

## Development

Requires the latest stable [Rust](https://rustup.rs) (2024 edition) and [NSH CLI](https://nsh.dev) (stable channel). The UI is written in TSX (`index.tsx` and `src/`), and domain logic lives in Rust (`crates/`). The app's native modules in `ext/` expose playback, the library, and metadata (`zeo-core`), online matching (`zeo-matcher`), and desktop integration (`zeo-desktop`).

```sh
nsh run                        # Run in dev mode with hot reload
nsh check .                    # Rust check + TypeScript check
nsh test                       # TS unit tests + headless UI tests (tests/*.test.tsx)
cargo test --workspace         # Rust unit tests
nsh package . --target macos   # Package macOS .app
nsh package . --target windows # Package Windows installer
```

Please read [AGENTS.md](AGENTS.md) before making code changes for architecture notes and conventions.
