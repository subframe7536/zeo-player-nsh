#!/bin/sh
# Builds the corpora tests play (needs ffmpeg):
# .nsh/tmp/zeo-player-test-music — library corpus for src/e2e.rs / tests/ui.rs
#   (6 audio files + lrc + png; file count is asserted, keep new format samples out)
# .nsh/tmp/zeo-player-test-formats — one 2s sample per format for codec
#   decode / seek / tag / waveform tests
set -eu
dir="${1:-$(dirname "$0")/../.nsh/tmp/zeo-player-test-music}"
rm -rf "$dir"; mkdir -p "$dir/sub"
gen() { ffmpeg -loglevel error -y -f lavfi -i "$1" -t "$2" "$@"; }
tone="sine=frequency=440:sample_rate=44100"
quiet="sine=frequency=220:sample_rate=48000,volume=0.2"
# Embedded red cover on sine.flac — the "follow cover" accent tests need art_hue.
# Two passes: write 2s audio first, then mux the cover as `attached_pic`
# (a single pass truncates the audio stream to the image input).
ffmpeg -loglevel error -y -f lavfi -i "color=c=0xd0342c:size=64x64" -frames:v 1 "$dir/.cover.png"
# 10s: leaves enough playback window for the "follow cover" tests.
ffmpeg -loglevel error -y -f lavfi -i "$tone" -t 10 -ac 2 \
  -metadata title="测试歌曲" -metadata artist="测试艺术家 A; 测试艺术家 B" -metadata album="测试专辑" \
  -metadata genre="Rock; Indie; Dream Pop" -metadata track=1 "$dir/sine.flac"
ffmpeg -loglevel error -y -i "$dir/sine.flac" -i "$dir/.cover.png" \
  -map 0:a -map 1:v -c copy -disposition:v:0 attached_pic "$dir/.sine.flac"
mv "$dir/.sine.flac" "$dir/sine.flac"; rm "$dir/.cover.png"
# Sidecar cover sine.png (blue, distinct from embedded red): picked when "prefer local image" is enabled.
ffmpeg -loglevel error -y -f lavfi -i "color=c=0x2c50d0:size=64x64" -frames:v 1 "$dir/sine.png"
ffmpeg -loglevel error -y -f lavfi -i "$tone" -t 2 -ac 2 "$dir/sine.wav"
ffmpeg -loglevel error -y -f lavfi -i "$quiet" -t 3 -ac 2 -b:a 128k "$dir/quiet.mp3"
ffmpeg -loglevel error -y -f lavfi -i "$quiet" -t 3 -ac 2 "$dir/quiet.wav"
ffmpeg -loglevel error -y -f lavfi -i "$tone" -t 1 -ac 1 -b:a 96k "$dir/sub/mono.mp3"
ffmpeg -loglevel error -y -f lavfi -i "$quiet" -t 1 -ac 2 "$dir/sub/short.flac"
cat > "$dir/sine.lrc" <<'LRC'
[00:00.00]作词：甲
[00:00.00]作曲：乙
[00:00.00]编曲：丙
[00:01.00]第一句歌词
[00:01.00]First line
[00:05.00]
[00:12.00]间奏后的句子
[00:15.00]最后一句 <00:15.50>呀
LRC
# New format samples: 2s sine wave, title set to "格式 <stem>". `raw.aac` is a raw
# ADTS stream without a tag container, so its title falls back to stem "raw" (asserted by tests).
fmt_dir="$(dirname "$dir")/zeo-player-test-formats"
rm -rf "$fmt_dir"; mkdir -p "$fmt_dir"
ffmpeg -loglevel error -y -f lavfi -i "$tone" -t 2 -ac 2 -c:a aac -b:a 128k -metadata title="格式 aac" "$fmt_dir/aac.m4a"
ffmpeg -loglevel error -y -f lavfi -i "$tone" -t 2 -ac 2 -c:a alac -metadata title="格式 alac" "$fmt_dir/alac.m4a"
ffmpeg -loglevel error -y -f lavfi -i "$tone" -t 2 -ac 2 -c:a aac -b:a 128k -f adts "$fmt_dir/raw.aac"
# Homebrew's ffmpeg lacks libvorbis; use the built-in experimental vorbis encoder (-strict -2).
ffmpeg -loglevel error -y -f lavfi -i "$tone" -t 2 -ac 2 -c:a vorbis -strict -2 -metadata title="格式 vorbis" "$fmt_dir/vorbis.ogg"
ffmpeg -loglevel error -y -f lavfi -i "$quiet" -t 2 -ac 2 -c:a libopus -b:a 128k -metadata title="格式 opus" "$fmt_dir/opus.opus"
ffmpeg -loglevel error -y -f lavfi -i "$quiet" -t 2 -ac 2 -c:a libopus -b:a 128k -f ogg -metadata title="格式 ogg opus" "$fmt_dir/opus_in_ogg.ogg"
ffmpeg -loglevel error -y -f lavfi -i "$tone" -t 2 -ac 2 -c:a wavpack -metadata title="格式 wv" "$fmt_dir/lossless.wv"
ffmpeg -loglevel error -y -f lavfi -i "$tone" -t 2 -ac 2 -c:a pcm_s16be -metadata title="格式 pcm" "$fmt_dir/pcm.aiff"
# APE: ffmpeg has no encoder; only generate if Monkey's Audio `mac` (`brew install mac`)
# is installed; tests using `lossless.ape` skip themselves if missing.
if command -v mac >/dev/null 2>&1; then
  ffmpeg -loglevel error -y -f lavfi -i "$tone" -t 2 -ac 2 -c:a pcm_s16le "$fmt_dir/.ape-src.wav"
  mac "$fmt_dir/.ape-src.wav" "$fmt_dir/lossless.ape" -c2000 >/dev/null
  mac "$fmt_dir/lossless.ape" -t "Title=格式 ape" >/dev/null 2>&1 || true
  rm -f "$fmt_dir/.ape-src.wav"
fi
# FLAC with ReplayGain tags: used by read_meta / read_replaygain / gain tests.
ffmpeg -loglevel error -y -f lavfi -i "$tone" -t 2 -ac 2 \
  -metadata title="格式 rg" \
  -metadata REPLAYGAIN_TRACK_GAIN="-6.00 dB" \
  -metadata REPLAYGAIN_TRACK_PEAK="0.5" \
  -metadata REPLAYGAIN_ALBUM_GAIN="-3.00 dB" "$fmt_dir/rg.flac"
echo "wrote $(find "$dir" -type f | wc -l | tr -d ' ') files to $dir"
echo "wrote $(find "$fmt_dir" -type f | wc -l | tr -d ' ') files to $fmt_dir"
