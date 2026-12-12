//! Library domain: [`config::LibraryStore`] in [`config`] (settings + index,
//! persisted to `library.json`) and [`provider`] (track sources; `local` handles
//! local folder scanning and watching). Shared data models live in `zeo_types::config`.

pub mod config;
pub mod ids;
pub mod index;
pub mod provider;
pub mod rule;
