//! Pure data models and small utilities shared across domain crates: `config`
//! (library settings `LibraryConfig`, index row `TrackEntry`, time utilities,
//! `data_dir`), `meta` (tags `MetaInfo`, `ReplayGain`, cache row `CacheEntry`,
//! file fingerprint `file_stamp`), `audio` (persisted settings for playback /
//! EQ / ReplayGain), `net` (update mirror and proxy settings validation,
//! cross-platform system proxy detection), and `prefs` (cross-layer read-only
//! runtime preference mirrors so lower-level crates can read settings without
//! depending on [`zeo_library`]).

pub mod audio;
pub mod config;
pub mod meta;
pub mod net;
pub mod prefs;
