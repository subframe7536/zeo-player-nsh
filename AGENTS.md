# AGENTS.md

ZeoPlayer is a local-first desktop music player built on NSH (macOS AppKit / Windows Win32 + Direct2D): the UI is TSX (`index.tsx` + `src/`), the domain layer is Rust (`crates/`), and the app's nshm bindings live in `ext/`. `README.md` is user-facing; this file keeps only the constraints and pitfalls that aren't obvious from the code.

## Rules

- **Ask before every `git commit` and `git push`.** Never commit or push on your own.
- **NSH pin**: Track the NSH stable channel only via `node scripts/update-nsh.mjs`. Keep `nsh-core` and `nsh-base` in `[workspace.dependencies]` synced (<!-- nsh-pin -->currently `0.11.0 (02c8f4f stable)`, version `0.11.0`<!-- /nsh-pin -->).
- **Cross-platform**: Keep both macOS and Windows building. Gate OS-specific code with `cfg(target_os = ...)`; don't add a macOS-only path without a Windows counterpart or a documented gap.
- **Docs & workarounds**: Record upstream NSH limitations in `upstream.md` and work around them in-app—never patch NSH crates locally.
- **Toolchains**: Resolve `$CARGO_HOME` / `$RUSTUP_HOME` first, falling back to `~/.cargo` / `~/.rustup` only when unset.
- **Formatting**: Run `cargo fmt` before ending every turn.
- **Language & commits**: Code comments are in English. `README.md` is English with a Chinese `README_CN.md`; keep both in sync. Commit messages are in English: short summary line + bullet list per area.

## Architecture

### Layers

- **TSX UI (`index.tsx`, `src/`)**: `index.tsx` mounts `src/App.tsx`, which owns application and window startup.
  - `src/pages/` holds route screens; `src/layouts/` combines the window chrome and page content. Cross-page features (e.g. player, folders, shortcuts, settings) live in `src/features/`.
  - Reusable components live in `src/components/`, organized by purpose. Theme and visual tokens are in `src/styles/`. Pure helpers and algorithms live in `src/lib/`.
  - `src/stores/` holds app-wide playback, library, persisted settings, and playlist data. The window owns navigation, playlist editing, folders and metadata workspaces, and shortcut coordination. Keep transient interactions with their component or feature; background work belongs to `src/services/` or its feature.
  - Create `effect` and `computed` under a mounted owner (including factories it calls synchronously). Capture context handles during setup and release subscriptions and timers via `cleanup`.
- **NSH bindings (`ext/`)**: `zeo-core` exposes `Player`, `Library`, `Browse`, `Folders`, `Covers`, `Playlists`, `Meta`, `MetaTable`, `MetaTools`, and `Tags`; `zeo-matcher` exposes `Matcher`; `zeo-desktop` exposes `Boot`, `Updater`, `Shell`, and debug-only `TestKit`. Build UI in TSX, including the full player's `LyricsScroller` and `WaveBars`.
- **Domain crates (`crates/zeo-*`)**, bottom-up; lower crates never depend on upper ones (use injected callbacks or globals like engine `set_hwnd`, `zeo_types::prefs`):
  - `zeo-types` → `zeo-db` (SQLite, incl. playlists) → `zeo-metadata` (tags/covers/lyrics/CUE) → `zeo-library` (index, track IDs, smart rules). `zeo-codec` handles audio decoding for `zeo-engine` (playback) and `zeo-waveform`; `zeo-convert` runs ffmpeg and copies tags; `zeo-matching` handles online metadata.
  - Infra: `zeo-shell` (Windows platform hooks, memory trimming). The window and its close/hide policy are NSH's (`nsh/desktop`); see `src/features/window/`.

### Conventions

- **JS boundary**: Track lists cross into JS as numeric ids (`crates/library/src/ids.rs` interns paths); row data is fetched per visible window (`Library.rows`). Whole-library work (grouping, sorting, search, smart rules in `crates/library/src/rule/`, folder filters) stays in Rust. UI-only pure logic lives in TSX instead of crossing the boundary: formatting (`src/lib/format.ts`: durations, bytes, dates, audio property rows), path/name rules (`src/lib/paths.ts`: last segment, parent, file stem, rename prefill, drag targets), metadata field rules (`src/lib/metadata/rules.ts`: field ids, CUE read-only set, client-side validation; the Rust writer stays authoritative), static tables (EQ presets, cover format labels). Prefer one batched call over per-row calls (`MetaTools.triInfos`, `CandidateJs.fill`). Rust-owned state reaches TS as `Signal<T>` from a module fn taking `_cx: &mut ModuleCx` (one per UI instance via `global::<…>()`); events use `on(#[args(event)] listener: Callback<T>) -> Stop`; slow I/O is `async fn` + `blocking`.
- **Exports**: every `#[module]` fn / `JsObject` field needs an English doc comment (it becomes `.nsh/types/<module>.d.ts`; fields are camelCase in TS).
- **Config**: `Library.config(cx)` mirrors `LibraryConfig` as JSON; every write goes through `Library.set(key, json)` (TS `setConfig`), which applies player/window side effects and persists.
- **Persistence**: `library.json` and settings live in `zeo_types::config::data_dir()` (`ZEO_PLAYER_DATA_DIR`, `.nsh/dev-data` in debug, portable `./data` next to the executable / `ZeoPlayer.app` when present in release, else `dirs::data_dir()/ZeoPlayer`); playlists live in SQLite (`zeo_db::playlists_*`, imported once from `playlists.json`, renamed `.bak`). Keep formats backward-compatible or migrate them.
- **Updater**: checks/downloads go through `nsh/updater` (`src/features/updater/model.ts`); `nsh.json` `"updater": { "github": … }`. The update-mirror and proxy settings are applied by Rust `updater.rs` via `nsh_core::runtime::set_updater_transport` (installed in `Boot.startup`), read per request. Dev runs have no update channel (`shellInfo().version` is null).
- **Release signing**: Release updates include full app archives and optional `.patch` deltas for up to two previous stable releases per platform and architecture (no OTA code packages). NSH verifies the patch and reconstructed app, falling back to the full archive when needed. `latest.json` is signed with `keys/update.secret` (`nsh.json` `updater.publicKey`); `*.secret` are gitignored, and `release.yml` reads it from repo secret `UPDATE_SECRET`. `pnpm release` still bumps `nsh.json` `build` along with `version`.
- **CI scope**: `scripts/ci-scope.mjs <base>` maps diffs to Cargo packages in `crates/*` and `ext/*` and runs `cargo test -p` on changed packages + `cargo check --all-targets` on reverse-dependents; `UI=1` (TSX files, a native module or its dependencies) adds `nsh check .` + `nsh test`. `Cargo.toml`/`.lock`/`.github/`/`scripts/` trigger a full run.

## UI & NSH Patterns

- **Layout**: Page headers have no top padding and align to `topInset()`; use `PAGE_TITLE` / `PAGE_X` / `PAGE_HEADER_PB` from `src/styles/theme.ts`. Single-line text sets `lineHeight` = `fontSize`.
- **TSX pitfalls**: `pointerEvents` / `numberOfLines` are style keys; views have no `color`/`fontFamily` (use classes such as `fontClass()`); shadows, transitions and `tabular-nums` are classes. Never write `<View {...rest}/>` self-closing when `rest` may carry children. `Each of={[key]}` forces a rebuild on key change; `If when={x}>{(v) => …}` passes an accessor. Use `cleanup`, not `onCleanup`; there is no `structuredClone`.
- **nsh/base quirks**: `Checkbox`/`Switch` `checked:` class variants don't follow controlled state — set indicator/track colors via style from the prop. `Dialog` needs `style={{ flex: 1 }}` to fill the window.
- **Drafts**: inputs keep a local draft synced from config via `useDraft` (`computed` + `linkedSignal`, so unrelated config writes must not clobber typing); commit on Enter/blur.
- **Controls**: Use `src/components/ui/Slider.tsx` (`Slider`/`Scrub`); live EQ/volume drags write only to the engine (`Player.setEqLive` / `setVolumeLive`) and persist on release.
- **Welcome page**: Shown when `!welcome_done && roots.is_empty()`; UI tests must set `"welcome_done": true` in `library.json`.

## Covers, Lyrics & Track Lists

- **Memory**: Keep large lists virtualized. No data URIs or full-size art in global caches or the DB (`MetaCache` stores `has_art` only; re-read via `metadata::read_artwork`).
- **Covers**: Cover URLs come from `src/services/covers.ts` (`Covers.request` + completion events). When "show covers in lists" is off, list rows, the queue, match candidates, browse grids/heroes and the home page keep their slot as a unified `Cover` placeholder (icon only, no request) so layout stays stable; the player bar and metadata always use `coverForAlways`.
- **Cache keys**: Cover/lyrics cache keys include sidecar timestamps and `prefer_local_*` flags; change them together.
- **Fullscreen**: Keep the `fullCovered` occlusion (the shell below gets `visibility: hidden` once the fade-in ends). NSH Windows has no occlusion culling, so without it every lyrics scroll frame redraws the covered page.
- **Lyrics blur** is per platform (`src/features/now-playing/LyricsScroller.tsx`): macOS uses backdrop blur with gradient masks to avoid per-frame CPU rasterization; Windows blurs and fades visible rows without `maskImage`.

## Metadata View (`src/pages/metadata`, Rust `MetaTable` / `MetaTools` / `Tags`)

- Opens instantly from the library index + SQLite with no disk scan (`MetaTable.query` / `cells` for visible rows); don't add per-open I/O.
- Column resize is app-side (header handle + guide line, committed on mouse-up; see `upstream.md`).
- Multi-select lives in `metaSelected` (`src/features/metadata/tableState.ts`), not in the list's own selection.
- Renames (inline and batch) validate everything first, then `fs::rename` + `LibraryStore::move_path` + `zeo_db::playlists_move_path`.

## CUE Sheets (`zeo_metadata::cue`)

- Each track of a single-image CUE (a `FILE` with ≥2 `TRACK`s) is a virtual track `<cue path>#<track number>`. Identify them with `cue::split` / `is_virtual`, and use `cue::stamp` / `cue::exists` instead of `fs::metadata` / `is_file` on track paths.
- `.cue` writes are lossless line-level edits (keep encoding/BOM, EOL, indentation, unknown directives) limited to `cue::field_scope`. Renames, track numbers, embedded covers, and lyrics stay read-only (`cue::READ_ONLY`).

## Format Conversion (`zeo_convert`)

- All conversion goes through the ffmpeg CLI (no built-in encoders); tags and cover are copied afterwards via `zeo_metadata::write`.
- Output goes to a hidden `.<stem>.zeo-part.<ext>` and is renamed on success; never leave partial files (the watcher ignores dotfiles).
- A set `LibraryConfig::ffmpeg_path` has no fallback. Windows spawns with `CREATE_NO_WINDOW`.
- Conversion state is process-global (`MetaTools.convertStatus`) so jobs keep running after the dialog closes.

## Windowing, Single Instance & File Ops

- **Single instance**: official NSH only — `nsh.json` `"singleInstance": true` on Windows / Linux (portable updates must replace the whole dir), LaunchServices on macOS; `src/App.tsx` shows the window on `Application` `reopen` / `secondInstance`. No app-side patch.
- **Window policy**: `src/App.tsx` declares `<Window closeOnPress={false} onClosePress={requestClose}>`; `src/features/window/` owns the rest (ask / hide to tray / quit, hiding, revealing, placement), so no Rust code touches the window. No Rust window patches: `<Window>` props, `WindowRef` events and `windowState()` cover what the app needs.
- **Startup**: The window stays hidden until `Boot.startup` (incl. `restore_last`) finishes (`src/features/window/`, capped by `REVEAL_MAX_MS`) to avoid flicker. Quitting and restarting are NSH's own lifecycle (`Application.quit` / `Application.restart`, and the updater's `installAndRestart`), with no app-side exit or process hooks; `src/App.tsx` binds `Application.on('quit')` to `Shell.flush()`, which flushes debounced config, the playback position and the SQLite writer before the process ends.
- **File operations**: Moves/renames go through `LibraryStore::move_path` + `zeo_db::playlists_move_path`; deletes through `remove_under` + `zeo_db::playlists_remove_under` (see `ext/zeo-core/src/folders`).

## Audio Engine, Tray & Memory

- Without an audio device, `Sink::Null` keeps timing and gapless switching running while the output is re-probed.
- Gapless prefetch must be dropped (`reset_buffers`) on seek/stop/queue/loop changes.
- The EQ runs on the audio thread: never block it (`try_lock` only).
- Hiding to the tray tears the UI down (`hidden()` in `src/App.tsx`) and frees memory (`Shell.releaseMemory` + `Shell.clearImageBudget`, driven by `src/features/window/`); clear any new in-memory cache there too. Keep the system allocator (mimalloc regresses footprint).
- Windows media keys use the app's own low-level keyboard hook (`zeo-player-kbhook`, `crates/shell/src/windows.rs`, issue #11); the window's `onFocusChange` (`Shell.rehookMediaKeys`) moves it back to the head of the hook chain when another player activated in between.

## App Icons

Tray icons live in `resources/tray/`: `play.svg` / `pause.svg` are monochrome templates; NSH tints SVG tray icons on both platforms (alpha only on Windows), so the colored icon (`colored_tray_icon`) is a PNG: `*-win.png` (full-bleed tile) on Windows, `*-mac.png` (same tile with a transparent margin, so the menu bar title isn't cramped) on macOS. Render them from the `*-win.svg` / `*-mac.svg` sources (`pnpm dlx sharp-cli -i resources/tray/play-win.svg -o resources/tray/ -f png resize 64 64`). The tray title (`show_tray_title`) only exists on macOS.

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
node scripts/update-nsh.mjs  # sync the stable version across Cargo.toml, AGENTS.md, Cargo.lock + nsh check
nsh check .               # cargo check + type check
nsh test .                # TS unit tests (src/**/*.test.ts) + headless UI tests (tests/*.test.tsx)
cargo test --workspace    # Rust unit tests (crates/*, ext/*)
nsh run .                 # run with rebuild on change (uses .nsh/dev-data; override via ZEO_PLAYER_DATA_DIR)
nsh package . --target macos --sign -
nsh package . --target windows
pnpm qa                   # TS side quality check
pnpm release --release patch  # bump nsh.json (version + build) & package.json, commit, tag, push (`--no-push` keeps it local)
```

- **Pre-completion**: Run `nsh check .` and `nsh test .` before reporting a change as done. CI (`.github/workflows/ci.yml`) runs both on macOS & Windows.
- **Test fixtures**: Run `node scripts/make-test-music.mjs` (requires `ffmpeg`) to generate `.nsh/tmp/zeo-player-test-music` and `.nsh/tmp/zeo-player-test-formats` (keep new format samples out of `zeo-player-test-music`).
- **UI & ignored tests**: UI tests share one process (Rust singletons are shared); start apps with `tests/support.ts` `start()`. Wait for fading overlays with `waitFor(sel, { state: "gone" })` before `press`. Tests that play audio or write playlists / global config must run inside `withPlayLock`. Visual regression: `rm -rf .nsh/screens/latest && mkdir -p .nsh/screens/latest && nsh test tests/screens.test.tsx --target macos`, compared against `.nsh/screens/baseline`. Run `#[ignore]` tests one at a time (`cargo test --release -- --ignored scan_reports_progress` / `watcher_rescans` / `real_track_waveform`).
- **Windows tests & cross-check**: Windows tests need `LIBCLANG_PATH` pointing to LLVM `bin` (`libclang.dll`). Cross-check Windows from macOS via `cargo-xwin`:
  `PATH="/opt/homebrew/opt/llvm/bin:/opt/homebrew/opt/lld/bin:$PATH" cargo xwin check --target x86_64-pc-windows-msvc`
- **Memory bench & release**: `ZEO_PLAYER_BENCH=1 nsh run .` (`scroll`/`hidden`/`close`/`lyrics`; debug/test only). Versions are cut with `pnpm release` (`bumpp`, options in the npm script): it bumps `nsh.json` (`version`, plus `build` via `scripts/release.mjs`) and `package.json`, then commits, tags and pushes. Release updates use `nsh update-manifest --previous` (`latest.json` + `.sig` and eligible `.patch` files); macOS distribution requires Developer ID signing + `xcrun notarytool` + `xcrun stapler`.
