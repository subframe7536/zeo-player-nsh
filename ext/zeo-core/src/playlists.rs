//! TSX bindings for playlist storage (SQLite playlists table in `zeo_db`).
//! Playlist logic—pinning Favorites, deduplication, drafts, rule editing—lives
//! in TS (`src/lib/playlists`, `src/stores/playlists.ts`).

use std::time::Duration;

use nsh_core::element::create_root;
use nsh_core::prelude::*;

/// A playlist (stored representation).
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct PlaylistJs {
    /// Playlist id.
    pub id: u32,
    /// Name.
    pub name: String,
    /// `"manual"` / `"smart"`.
    pub kind: String,
    /// Pinned Favorites playlist flag.
    pub favorite: bool,
    /// Smart playlist rule (`Rule` JSON; `null` for manual playlists).
    pub rule: Option<String>,
    /// Track paths for manual playlists (in insertion order).
    pub tracks: Vec<String>,
}

fn js(row: zeo_db::PlaylistRow) -> PlaylistJs {
    PlaylistJs {
        id: row.id as u32,
        name: row.name,
        kind: if row.smart { "smart" } else { "manual" }.to_owned(),
        favorite: row.favorite,
        rule: row.rule,
        tracks: row.tracks,
    }
}

fn row(p: PlaylistJs) -> zeo_db::PlaylistRow {
    zeo_db::PlaylistRow {
        id: p.id as u64,
        name: p.name,
        smart: p.kind == "smart",
        favorite: p.favorite,
        rule: p.rule,
        tracks: p.tracks,
    }
}

#[derive(Clone, Copy, Default)]
struct Slot(Option<Signal<f64>>);

fn version_signal() -> Signal<f64> {
    let slot = global::<Slot>();
    if let Some(s) = slot.with_untracked(|s| s.0) {
        return s;
    }
    let (_owner, s) = create_root(|| {
        let s = signal(zeo_db::playlists_version() as f64);
        spawn(async move {
            loop {
                timer(Duration::from_millis(120)).await;
                s.set(zeo_db::playlists_version() as f64);
            }
        });
        s
    });
    slot.set(Slot(Some(s)));
    s
}

fn favorites_id() -> Option<u64> {
    zeo_db::playlists()
        .into_iter()
        .find(|p| p.favorite && !p.smart)
        .map(|p| p.id)
}

/// Playlist storage.
#[module]
pub struct Playlists;

#[module]
impl Playlists {
    /// All playlists (in sidebar order).
    pub fn all() -> Vec<PlaylistJs> {
        zeo_db::playlists().into_iter().map(js).collect()
    }

    /// Returns a smart playlist's stored rule JSON, or null if it has no rule.
    pub fn rule(id: u32) -> Option<String> {
        zeo_db::playlists()
            .into_iter()
            .find(|p| p.id == id as u64 && p.smart)
            .and_then(|p| p.rule)
    }

    /// Storage version: increments on any write (from this UI or another
    /// instance); reload `all()` when it changes.
    pub fn version(_cx: &mut ModuleCx) -> Signal<f64> {
        version_signal()
    }

    /// Current storage version (synchronous read).
    pub fn version_now() -> f64 {
        zeo_db::playlists_version() as f64
    }

    /// Replaces all playlists (order is sidebar order; used when seeding Favorites or batch-updating).
    pub fn replace_all(lists: Vec<PlaylistJs>) {
        zeo_db::replace_playlists(&lists.into_iter().map(row).collect::<Vec<_>>());
    }

    /// Creates a new playlist (appended at the end); uses `rule` (JSON) when
    /// `kind` is `"smart"`, otherwise `tracks` (deduplicated). Returns the new id.
    pub fn create(name: String, kind: String, rule: Option<String>, tracks: Vec<String>) -> u32 {
        zeo_db::create_playlist(&name, kind == "smart", rule.as_deref(), &tracks) as u32
    }

    /// Renames a playlist.
    pub fn rename(id: u32, name: String) {
        zeo_db::rename_playlist(id as u64, &name);
    }

    /// Updates a smart playlist's rule (JSON).
    pub fn set_rule(id: u32, rule: String) {
        zeo_db::set_playlist_rule(id as u64, &rule);
    }

    /// Deletes a playlist.
    pub fn delete(id: u32) {
        zeo_db::delete_playlist(id as u64);
    }

    /// Reorders playlists by `ids`.
    pub fn reorder(ids: Vec<u32>) {
        zeo_db::reorder_playlists(&ids.into_iter().map(u64::from).collect::<Vec<_>>());
    }

    /// Appends tracks to a manual playlist (skipping duplicates); also records
    /// like timestamps when adding to Favorites.
    pub fn add_tracks(id: u32, paths: Vec<String>) {
        let favorite = favorites_id() == Some(id as u64);
        let before: std::collections::HashSet<String> = if favorite {
            Self::favorites().into_iter().collect()
        } else {
            Default::default()
        };
        zeo_db::add_playlist_tracks(id as u64, &paths);
        if favorite {
            let now = zeo_types::config::unix_now();
            let added: Vec<String> = paths.into_iter().filter(|p| !before.contains(p)).collect();
            zeo_db::later(move || {
                for p in &added {
                    zeo_db::record_like(p, now);
                }
            });
        }
    }

    /// Removes tracks from a manual playlist; also clears like records when
    /// removing from Favorites.
    pub fn remove_tracks(id: u32, paths: Vec<String>) {
        let favorite = favorites_id() == Some(id as u64);
        zeo_db::remove_playlist_tracks(id as u64, &paths);
        if favorite {
            zeo_db::later(move || {
                for p in &paths {
                    zeo_db::remove_like(p);
                }
            });
        }
    }

    /// Toggles favorite status: prepends to Favorites or removes from it (updating
    /// like records). Returns the new liked state.
    pub fn toggle_like(path: String) -> bool {
        let Some(id) = favorites_id() else {
            return false;
        };
        let liked = Self::favorites().contains(&path);
        if liked {
            zeo_db::remove_playlist_tracks(id, std::slice::from_ref(&path));
            zeo_db::later(move || zeo_db::remove_like(&path));
        } else {
            zeo_db::insert_playlist_track_front(id, &path);
            let now = zeo_types::config::unix_now();
            zeo_db::later(move || zeo_db::record_like(&path, now));
        }
        !liked
    }

    /// Track paths in the Favorites playlist (in playlist order).
    pub fn favorites() -> Vec<String> {
        zeo_db::playlists()
            .into_iter()
            .find(|p| p.favorite && !p.smart)
            .map(|p| p.tracks)
            .unwrap_or_default()
    }
}
