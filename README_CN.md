# Zeo Player

[English](README.md) | 简体中文

体积小、性能好的原生本地桌面音乐播放器，使用 [nsh.dev](https://nsh.dev) 构建，没有 WebView，支持 macOS 和 Windows。

支持 MP3、FLAC、WAV、AIFF、M4A（AAC / ALAC）、AAC、OGG（Vorbis / Opus）、Opus、WavPack、APE，以及 CUE 分轨

官网：https://subframe7536.github.io/zeo-player-nsh/

## 功能

### 曲库和标签

- **元数据表格**：通过多维表格管理全库的元数据，几万首歌流畅滚动；列可显隐、拖宽、排序、筛选，单选或批量修改直接写回文件，不影响正在播的歌
- **在线补全**：支持多数据源智能聚合，以及单曲搜索与批量匹配。编辑单曲时可分别填入标签、封面和歌词，也可从不同候选取用
- **元数据整理工具**：按模板批量改名；自动修复 GBK / Big5 / Shift-JIS / EUC-KR 等乱码；批量导入导出歌词与封面
- **格式转换**：用 [ffmpeg](https://ffmpeg.org) 将音频文件转换成其他格式
- **元数据历史**：保留最近 30 次标签写回的快照（含封面），随时一键还原
- **智能歌单**：支持按艺术家、专辑、流派、采样率等条件建智能歌单
- **专辑浏览**：在艺术家页面切换「全部歌曲」和「专辑」，或从全屏播放页点击专辑名跳转。若同一专辑的曲目有不同声道数或编码的版本，可切换音频版本或显示全部版本
- **CUE 分轨**：整轨音频配 `.cue` 时自动拆成单曲入库，编码自动识别，自动读取字段，部分可以修改
- **自动分割艺术家和流派**：把流派字段分割成多个标签，自动分组，支持自定义分隔符，支持右键直接修改

### 播放

- **无缝切换**：一首歌自然播完前预载下一首，中间没有停顿
- **10 段均衡器**：31 Hz–16 kHz，拖动平滑不爆音，支持防削波
- **随机算法**：同一艺术家的曲目尽量不连续播放；随机模式下可在播放队列中重新排序，当前曲目无需重新播放；随机模式下跳过的歌曲会在之后的随机中排到更靠后，降权随时间和完整播放逐步恢复，可在设置中关闭或重置
- **音量优化**：暂停和切歌时音量淡出淡入，支持 ReplayGain 统一响度，拔下耳机或断开蓝牙自动暂停

### 界面和系统

- **全屏播放**：背景跟随封面主色过渡，配波形进度条和逐行歌词，歌词偏移可按单曲微调
- **键盘支持**：`⌘K` / `Ctrl+K` 呼出命令面板搜歌或跳转设置；自定义应用内与全局快捷键
- **丰富主题**：浅色、深色或跟随系统，主题色可选黑白、跟随封面或自定义取色，支持 Mica / Acrylic 半透明窗口材质，界面字体也能自由切换
- **融入系统**：菜单栏 / 托盘常驻，支持 macOS Now Playing 与 Windows SMTC 封面通知
- **应用内更新**：查看更新日志、跳过版本或在后台下载，可选择立即安装并重启，或退出时安装。支持系统代理和自定义更新地址

## 下载

前往 [GitHub Releases](https://github.com/subframe7536/zeo-player-nsh/releases/latest) 下载：

- **macOS**：Apple Silicon，macOS 12+（`.dmg`）
- **Windows**：x64，Windows 10 / 11（`.exe`）

**便携模式**：在启动前，于 `ZeoPlayer.exe` 同级目录（Windows）或 `ZeoPlayer.app` 同级目录（macOS）创建 `data` 文件夹，即可将全部设置、数据库与封面缓存保存在该目录中，而不使用系统默认数据目录。

## 尚未支持

逐字歌词、Linux 版。

## 开发

需要最新稳定版 [Rust](https://rustup.rs)（2024 edition）和 [NSH CLI](https://nsh.dev)（stable 频道）。界面使用 TSX（`index.tsx` 与 `src/`），领域逻辑使用 Rust（`crates/`）。`ext/` 下的原生模块分别提供播放、曲库与元数据（`zeo-core`）、在线匹配（`zeo-matcher`）和桌面集成（`zeo-desktop`）。

```sh
nsh run                        # 开发运行
nsh check .                    # Rust 编译检查 + TS 类型检查
nsh test                       # TS 单元测试与无头界面测试（tests/*.test.tsx）
cargo test --workspace         # Rust 单元测试
nsh package . --target macos   # 打包 macOS .app
nsh package . --target windows # 打包 Windows 安装包
```

改代码前请先看 [AGENTS.md](AGENTS.md)，里面有目录结构和开发约定。
