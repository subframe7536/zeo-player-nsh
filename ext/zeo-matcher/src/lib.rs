//! NSH bindings for online metadata matching.

mod matcher;

use nsh_core::prelude::*;

/// Online metadata matching services imported from TSX.
#[native_module("zeo-matcher")]
fn native(registry: &mut Registry) {
    registry.module::<matcher::Matcher>();
}
