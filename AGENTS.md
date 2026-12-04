# AGENTS.md

ZeoPlayer is a local-first desktop music player written in pure Rust with NSH (macOS AppKit / Windows Win32 + Direct2D). `README.md` is user-facing; this file keeps only the constraints and pitfalls that aren't obvious from the code.

## Rules

- **Ask before every `git commit` and `git push`.** Never commit or push on your own.
- **NSH pin**: Track the NSH stable channel only via `sh scripts/update-nsh.sh`. Keep `nsh-core`, `nsh-base`, `nsh-engine`, `nsh-testing`, and `nsh-updater` in `[workspace.dependencies]` synced (<!-- nsh-pin -->currently `0.8.1 (98b97b1 stable)`, version `0.8.1`<!-- /nsh-pin -->).
- **Cross-platform**: Keep both macOS and Windows building. Gate OS-specific code with `cfg(target_os = ...)`; don't add a macOS-only path without a Windows counterpart or a documented gap.
- **Docs & workarounds**: Update `README.md` when behavior changes. Record upstream NSH limitations in `upstream.md` and work around them in-app—never patch NSH crates locally.
- **Toolchains**: Resolve `$CARGO_HOME` / `$RUSTUP_HOME` first, falling back to `~/.cargo` / `~/.rustup` only when unset.
- **Formatting**: Run `cargo fmt` before ending every turn.
- **Language & commits**: `README.md` and code comments are in Chinese (match surrounding style). Commit messages are in English: short summary line + bullet list per area.

## Architecture

### Workspace (`crates/zeo-*`)

Bottom-up dependency graph; lower crates must never depend on upper ones (use injected callbacks/mirrors like `set_window_apply_hook`, engine `set_hwnd`, `zeo_types::prefs`):

- **Core**: `zeo-types` (data models + `prefs` mirror) → `zeo-db` (SQLite) → `zeo-metadata` (tags/covers/lyrics/CUE; no audio decoding) → `zeo-library` → `zeo-playlists`, `zeo-engine` (playback + all audio decode/encode, waveforms, ffmpeg conversion)
- **Infra**: `zeo-icons` (`nsh-core` only), `zeo-keybinds` (no deps; signals/dispatch in `zeo-ui-store`), `zeo-shell` (window / single-instance / tray), `zeo-updater` (`supported()` is false in dev)
- **UI**: `zeo-ui-store` (signals/theme/fonts) → `zeo-ui-components` → `zeo-ui-views-base` (shared widgets + track menu) → `zeo-ui-view-*` → `zeo-ui-views` (facade) → `zeo-ui-now-playing` → `zeo-ui-frame`
  - Allowed peer edges: `folders`→`playlists::condition_editor`, `home`→`browse::avatar`, `metadata`→`folders::stop_if_playing_under`, `welcome`→`settings::accent_section` (one-way).
- **Root (`zeo-player`)**: `src/lib.rs` (`#[native_module]` + `App`), `e2e.rs` (`#[cfg(test)]`), `tests/`.

### Conventions

- **State & I/O**: UI state/commands live in `zeo-ui-store` (`crates/ui-store/src/lib.rs`). Keep engine/I/O out of `zeo-ui-*` crates; go through `zeo_engine`. Keep module internals `pub(super)` and use `pub` only for cross-crate consumers.
- **Persistence**: `library.json`, `playlists.json`, and settings live in the `dirs` data dir; keep formats backward-compatible or migrate them.
- **CI scope**: `scripts/ci-scope.sh <base>` maps diffs to `crates/*` and runs `cargo test -p` on changed crates + `cargo check --all-targets` on transitive reverse-dependents (`Cargo.toml`/`.lock`/`.github/`/`scripts/` trigger a full run).

## UI & NSH Patterns

- **Layout**: Page headers have no top padding and align to `top_inset()`; use `theme::PAGE_TITLE` / `PAGE_X` / `PAGE_HEADER_PB`. Single-line `text()` sets `.line_height(px(size))`.
- **Signals & threading**:
  - `store()`, `store::later`, and `Owner` are thread-local to the root UI thread; background threads post back via `store::poster()`. Read the current track via `player().state()`, not `store().track`.
  - Thread-local signals/memos shared across views must be created under `zeo_ui_store::in_root(...)`, or tray-hide disposal leaves dead signals.
  - `dynamic` tracks every signal read during build: wrap pure construction in `untracked`, and sync external config into input drafts via `computed`.
- **Controls**: Use `components::slider` (wraps `nsh_base::slider` with `step = 0`); live EQ/volume drags only broadcast/publish on release. Dropdowns use `nsh_base::select`, filterable ones `nsh_base::combobox`.
- **Welcome page**: Shown when `!welcome_done && roots.is_empty()`; UI tests must set `"welcome_done": true` in `library.json`.

## Covers, Lyrics & Track Lists

- **Memory**: Keep large lists virtualized. No data URIs or full-size art in global caches or the DB (`MetaCache` stores `has_art` only; re-read via `metadata::read_artwork`).
- **Covers**: Don't wrap cover-holding pages in a `dynamic` that reads `s.tracks` wholesale (gate on a `computed`). Respect `show_covers` through `cover_for` (returns `None` when off); only the player bar uses `cover_for_always`.
- **Cache keys**: Cover/lyrics cache keys include sidecar timestamps and `prefer_local_*` flags; change them together.
- **Fullscreen**: Keep the `full_covered` occlusion (the shell below is `invisible()` once the fade-in ends). NSH Windows has no occlusion culling, so without it every lyrics scroll frame redraws the covered page.
- **Lyrics blur** is per platform (`lyrics/blur.rs`): no `shader_effect` on macOS (per-frame CPU rasterization), no `maskImage` on Windows.

## Metadata View (`zeo-ui-view-metadata`)

- Opens instantly from the library index + SQLite with no disk scan; don't add `render_cell` or per-open I/O to the table.
- Column resize is app-side (`resizable_columns(false)` + header handle + `guide_line_x`, committed on mouse-up; see `upstream.md`).
- Multi-select lives in an app-side `BTreeSet<PathBuf>`; the table's own `selection` stays empty.
- Renames (inline and batch) validate everything first, then `fs::rename` + `LibraryStore::move_path` + `move_playlist_paths`.

## CUE Sheets (`zeo_metadata::cue`)

- Each track of a single-image CUE (a `FILE` with ≥2 `TRACK`s) is a virtual track `<cue path>#<track number>`. Identify them with `cue::split` / `is_virtual`, and use `cue::stamp` / `cue::exists` instead of `fs::metadata` / `is_file` on track paths.
- `.cue` writes are lossless line-level edits (keep encoding/BOM, EOL, indentation, unknown directives) limited to `cue::field_scope`. Renames, track numbers, embedded covers, and lyrics stay read-only (`cue::READ_ONLY`).

## Format Conversion (`zeo_engine::convert`)

- All conversion goes through the ffmpeg CLI (no built-in encoders); tags and cover are copied afterwards via `zeo_metadata::write`.
- Output goes to a hidden `.<stem>.zeo-part.<ext>` and is renamed on success; never leave partial files (the watcher ignores dotfiles).
- A set `LibraryConfig::ffmpeg_path` has no fallback. Windows spawns with `CREATE_NO_WINDOW`.
- `ConvertState` is page-level so jobs keep running after the dialog closes.

## Windowing, Single Instance & File Ops

- **Single instance**: Windows uses `nsh.json` `"singleInstance": true` (portable updates must replace the whole dir); macOS uses `zeo-shell/src/single_instance.rs` (skipped in debug / `cfg(test)`).
- **Startup**: The window stays hidden until `restore_last` finishes (`reveal_when_ready`, capped by `REVEAL_MAX_MS`) to avoid flicker. On Windows, `zeo_shell::restart()` uses `nsh_core::restart::spawn_after_exit` + `exit_now`, not NSH's `desktop::restart`.
- **File operations**: Moves/renames go through `LibraryStore::move_path` + `store::move_playlist_paths`; deletes through `remove_under` + `remove_playlist_paths_under`.

## Audio Engine, Tray & Memory

- Without an audio device, `Sink::Null` keeps timing and gapless switching running while the output is re-probed.
- Gapless prefetch must be dropped (`reset_buffers`) on seek/stop/queue/loop changes.
- The EQ runs on the audio thread: never block it (`try_lock` only).
- Hiding to the tray frees memory (`store.rs`); clear any new in-memory cache there too. Keep the system allocator (mimalloc regresses footprint).
- Windows media keys use the app's own low-level keyboard hook (`zeo-player-kbhook`, issue #11).

## App Icons

`resources/icon.svg` is the single source for `icon.png`, `icon-windows.png` and `icon-windows.ico`. Transparent-pixel RGB must come from an `rx=0` square render, or the edges get dark fringes.

```sh
# Regenerate macOS & Windows PNGs from resources/icon.svg
sed 's/rx="[0-9.]*"/rx="0"/' resources/icon.svg > .nsh/tmp/icon-square.svg
sed 's/rx="[0-9.]*"/rx="231"/' resources/icon.svg > .nsh/tmp/icon-macos.svg
# macOS (sips) / Windows (pnpm dlx sharp-cli):
sips -s format png -z 1024 1024 .nsh/tmp/icon-square.svg --out .nsh/tmp/icon-square.png
sips -s format png -z 1024 1024 .nsh/tmp/icon-macos.svg --out .nsh/tmp/icon-macos.png
sips -s format png -z 1024 1024 resources/icon.svg --out .nsh/tmp/icon-normal.png
ffmpeg -i .nsh/tmp/icon-square.png -i .nsh/tmp/icon-normal.png -filter_complex \
  "[1:v]format=rgba,alphaextract[a];[0:v]format=rgb24[rgb];[rgb][a]alphamerge[out]" \
  -map "[out]" resources/icon-windows.png
ffmpeg -i .nsh/tmp/icon-square.png -i .nsh/tmp/icon-macos.png -filter_complex \
  "[0:v]scale=824:824,format=rgb24,pad=1024:1024:100:100:color=black[rgb]; \
   [1:v]scale=824:824,format=rgba,pad=1024:1024:100:100:color=black@0,alphaextract[a]; \
   [rgb][a]alphamerge[out]" -map "[out]" .nsh/tmp/icon-tile.png
ffmpeg -i .nsh/tmp/icon-macos.png -vf \
  "scale=824:824,format=rgba,pad=1024:1024:100:100:color=black@0,alphaextract,gblur=sigma=8,lut=y='val*0.32'" \
  .nsh/tmp/icon-shadow.png
ffmpeg -f lavfi -i "color=black:s=1024x1024,format=rgba" -i .nsh/tmp/icon-shadow.png -i .nsh/tmp/icon-tile.png -filter_complex \
  "[0:v][1:v]alphamerge[sh];color=black@0:s=1024x1024,format=rgba[bg];[bg][sh]overlay=0:8[b];[b][2:v]overlay=0:0[out]" \
  -map "[out]" -frames:v 1 resources/icon.png
uv run --with pillow python -c "from PIL import Image; Image.open('resources/icon-windows.png').save('resources/icon-windows.ico', format='ICO', sizes=[(16,16),(24,24),(32,32),(48,48),(64,64),(128,128),(256,256)])"
```

## Commands & Testing

```sh
sh scripts/update-nsh.sh  # sync the stable version across Cargo.toml, AGENTS.md, Cargo.lock + nsh check
nsh check .               # cargo check + type check
nsh test .                # unit tests + tests/ui.rs (headless UI tests)
nsh run .                 # run with rebuild on change (uses .nsh/dev-data; override via ZEO_PLAYER_DATA_DIR)
nsh package . --target macos
nsh package . --target windows
```

- **Pre-completion**: Run `nsh check .` and `nsh test .` before reporting a change as done. CI (`.github/workflows/ci.yml`) runs both on macOS & Windows.
- **Test fixtures**: Run `sh scripts/make-test-music.sh` (requires `ffmpeg`) to generate `.nsh/tmp/zeo-player-test-music` and `.nsh/tmp/zeo-player-test-formats` (keep new format samples out of `zeo-player-test-music`).
- **UI & ignored tests**: Wait for fading overlays with `wait_for_gone` before `press`. Tests writing `playlists.json` must hold `play_lock()`. Run `#[ignore]` tests one at a time (`cargo test --release -- --ignored scan_reports_progress` / `watcher_rescans` / `real_track_waveform`).
- **Windows tests & cross-check**: Windows tests need `LIBCLANG_PATH` pointing to LLVM `bin` (`libclang.dll`). Cross-check Windows from macOS via `cargo-xwin`:
  `PATH="/opt/homebrew/opt/llvm/bin:/opt/homebrew/opt/lld/bin:$PATH" cargo xwin check --target x86_64-pc-windows-msvc`
- **Memory bench & release**: `ZEO_PLAYER_BENCH=1 nsh run .` (`scroll`/`hidden`/`close`/`lyrics`; debug/test only). Release updates use `nsh update-manifest` (`latest.json` + `.sig`); macOS distribution requires Developer ID signing + `xcrun notarytool` + `xcrun stapler`.
