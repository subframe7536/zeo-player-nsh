//! NSH bindings for startup, desktop integrations, and updates.

mod boot;
mod shell;
#[cfg(debug_assertions)]
mod testkit;
mod updater;

use nsh_core::prelude::*;

/// Desktop services imported from TSX.
#[native_module("zeo-desktop")]
fn native(registry: &mut Registry) {
    registry
        .module::<boot::Boot>()
        .module::<shell::Shell>()
        .module::<updater::Updater>();
    #[cfg(debug_assertions)]
    registry.module::<testkit::TestKit>();
}
