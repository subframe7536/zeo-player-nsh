//! Smart playlist and folder filter conditions: selects tracks from the
//! library by metadata, tags, audio parameters, and file properties. TS has
//! matching field definitions (`src/playlists`) for the UI, while matching
//! against the whole library runs here.

mod fields;
mod rule;
#[cfg(test)]
mod tests;

pub(crate) use fields::*;
pub(crate) use rule::*;
