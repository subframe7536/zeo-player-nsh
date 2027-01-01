//! Startup arguments: data directory override, library config seeding for
//! tests, and audio setup. `src/App.tsx` calls [`Boot::init`] with `host.params` before
//! mounting—in normal runs `host.params` is empty and this is a no-op; `nsh
//! test` uses `open(entry, { host: { params } })` to give each test process an
//! isolated data directory (library store and player are process-level
//! singletons, so the first call wins).

use std::sync::Once;

use nsh_core::prelude::*;

/// Options for [`Boot::init`] (all optional).
#[derive(Debug, Clone, Default, JsObject)]
pub struct BootOptions {
    /// Data directory (`ZEO_PLAYER_DATA_DIR`); relative paths resolve against
    /// cwd, and `{pid}` is replaced with the process ID.
    pub data_dir: Option<String>,
    /// Initial contents of `library.json` in the data directory (written only when the directory is newly created).
    pub library_json: Option<String>,
    /// Library root directories: resolved relative to cwd, converted to
    /// absolute paths, and written into `library_json` `roots` (skipped if missing).
    pub roots: Option<Vec<String>>,
    /// Mute on startup (tests exercising play/resume still hit the real audio output).
    pub mute: Option<bool>,
    /// Use paced silent audio and skip the system media session in headless tests.
    #[cfg(debug_assertions)]
    pub headless_audio: Option<bool>,
    /// Wipe any existing data directory before writing the seed.
    pub fresh: Option<bool>,
}

/// Startup arguments and environment.
#[module]
pub struct Boot;

#[module]
impl Boot {
    /// Applies startup arguments (call before mount; only the first call takes effect).
    /// Returns the active data directory, or `null` if not overridden.
    pub fn init(options: BootOptions) -> Option<String> {
        static ONCE: Once = Once::new();
        let mut dir_out = None;
        ONCE.call_once(|| {
            if let Some(dir) = options.data_dir.as_deref().filter(|d| !d.is_empty()) {
                // `{pid}`: isolate per test process so parallel runs don't clobber each other.
                let dir = absolute(&dir.replace("{pid}", &std::process::id().to_string()));
                if options.fresh.unwrap_or(false) {
                    let _ = std::fs::remove_dir_all(&dir);
                }
                let created = !dir.exists();
                let _ = std::fs::create_dir_all(&dir);
                if created && let Some(json) = seed(&options) {
                    let _ = std::fs::write(dir.join("library.json"), json);
                }
                // SAFETY: called before mount and before any thread reads this env var (inside `Once`).
                unsafe { std::env::set_var("ZEO_PLAYER_DATA_DIR", &dir) };
                dir_out = Some(dir.to_string_lossy().into_owned());
            }
            #[cfg(debug_assertions)]
            if options.headless_audio.unwrap_or(false) {
                zeo_engine::Player::init_headless();
            }
            if options.mute.unwrap_or(false) {
                zeo_engine::Player::global().set_volume(0.0);
            }
        });
        dir_out.or_else(|| std::env::var("ZEO_PLAYER_DATA_DIR").ok())
    }

    /// One-time startup work (called when mounting the main window): folder
    /// watcher, player config push, legacy data backfill, restoring the last
    /// track (paused), shell startup, and initial scan. Returns the restored
    /// track path.
    pub fn startup(cx: &mut ModuleCx) -> Option<String> {
        static ONCE: Once = Once::new();
        let mut restored = None;
        ONCE.call_once(|| {
            crate::updater::install_transport();
            restored = startup_once();
        });
        cx.set_color_scheme(zeo_core::appearance_of(
            zeo_library::config::library_store().appearance(),
        ));
        restored
    }

    /// Reads an environment variable (e.g. `ZEO_PLAYER_BENCH`); returns `null` if unset.
    pub fn env(name: String) -> Option<String> {
        std::env::var(name).ok()
    }

    /// Checks whether a directory exists (used by tests to verify fixture generation).
    pub fn dir_exists(path: String) -> bool {
        absolute(&path).is_dir()
    }

    /// Resolves a relative path against cwd to an absolute path (normalizes `..`; joins as-is if missing).
    pub fn absolute_path(path: String) -> String {
        absolute(&path).to_string_lossy().into_owned()
    }
}

fn absolute(path: &str) -> std::path::PathBuf {
    let p = std::path::Path::new(path);
    let joined = if p.is_absolute() {
        p.to_path_buf()
    } else {
        std::env::current_dir()
            .unwrap_or_else(|_| std::path::PathBuf::from("."))
            .join(p)
    };
    dunce::canonicalize(&joined).unwrap_or(joined)
}

/// Builds the `library.json` seed by merging `roots` (absolute, existing dirs only) into the given JSON.
fn seed(options: &BootOptions) -> Option<String> {
    let mut value: serde_json::Value = match options.library_json.as_deref() {
        Some(json) => serde_json::from_str(json).ok()?,
        None if options.roots.is_some() => serde_json::json!({}),
        None => return None,
    };
    if let Some(roots) = &options.roots {
        let roots: Vec<String> = roots
            .iter()
            .map(|r| absolute(r))
            .filter(|r| r.is_dir())
            .map(|r| r.to_string_lossy().into_owned())
            .collect();
        value["roots"] = serde_json::json!(roots);
    }
    if value.get("roots").is_none() {
        // `roots` is required: omitting it fails full config deserialization.
        value["roots"] = serde_json::json!([]);
    }
    Some(value.to_string())
}

/// Process-wide one-time startup work: see [`Boot::startup`].
fn startup_once() -> Option<String> {
    use zeo_library::config::library_store;
    if zeo_db::user_version().is_some_and(|v| v < 2) {
        std::thread::spawn(|| {
            zeo_metadata::covers::migrate_cache();
            zeo_db::complete_migration(2);
        });
    }
    let lib = library_store();
    let player = zeo_engine::Player::global();
    zeo_library::provider::local::watcher::sync();
    player.set_fade_ms(lib.fade_ms());
    player.set_pause_on_device_change(lib.pause_on_device_change());
    player.set_skip_penalty(lib.shuffle_skip_penalty());
    player.set_stats_thresholds(lib.stats_min_percent(), lib.stats_min_secs());
    player.set_replaygain(lib.replaygain());
    player.set_eq(lib.eq());
    player.set_loop_mode(lib.loop_mode());
    // Backfill pre-upgrade favorites into the likes table (liked_at=0: recorded
    // without counting as newly added), and legacy tracks into the added table
    // (using file mtime as an approximate added timestamp).
    let favs = zeo_core::Playlists::favorites();
    if !favs.is_empty() {
        zeo_db::later(move || zeo_db::backfill_likes(&favs));
    }
    let entries: Vec<(String, u64)> = lib
        .tracks()
        .iter()
        .map(|t| (t.path.clone(), t.modified))
        .collect();
    if !entries.is_empty() {
        zeo_db::later(move || zeo_db::backfill_added(&entries));
    }
    // Run after setting loop mode so shuffle mode re-shuffles the restored queue.
    let restoring = player.restore_last();
    crate::shell::Shell::start();
    if !lib.roots().is_empty() && !lib.is_scanning() {
        std::thread::spawn(|| library_store().scan());
    }
    restoring
}
