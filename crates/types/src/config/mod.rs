//! Shared library models: [`TrackEntry`] index row, [`ScanProgress`] sync progress,
//! persisted settings [`LibraryConfig`] (`library.json`), plus genre splitting and time helpers.
//!
//! The global library [`zeo_library::LibraryStore`] (combining tracks from all sources into
//! one index) and provider implementations live in the `zeo-library` crate; only data lives here.

mod matcher;
mod model;
mod paths;
mod settings;
mod time;

pub use crate::net::{ProxyConfig, ProxyMode};
pub use matcher::*;
pub use model::*;
pub use paths::*;
pub use settings::*;
pub use time::*;
