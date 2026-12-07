//! Platform shell: window lifecycle, close behavior, and file manager reveal.
//! UI and engine access platform capabilities through free functions here.
//! Single-instance uses NSH's built-in support only
//! (`"singleInstance"` in `nsh.json` + LaunchServices on macOS).

pub mod window;

pub use window::*;

/// Reveal and select the file in the system file manager.
pub fn reveal(path: &str) {
    #[cfg(target_os = "macos")]
    let _ = std::process::Command::new("open")
        .arg("-R")
        .arg(path)
        .spawn();
    // explorer parses `/select,"path"` itself: paths with spaces must be quoted verbatim
    // without Rust's argument escaping.
    #[cfg(target_os = "windows")]
    let _ = {
        use std::os::windows::process::CommandExt;
        std::process::Command::new("explorer")
            .raw_arg(format!("/select,\"{path}\""))
            .spawn()
    };
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let _ = std::process::Command::new("xdg-open")
        .arg(
            std::path::Path::new(path)
                .parent()
                .unwrap_or(std::path::Path::new("/")),
        )
        .spawn();
}
