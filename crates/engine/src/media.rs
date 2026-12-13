//! playwire system media session: Now Playing / media keys.
//! All playwire calls are serialized on a dedicated media thread (its backend
//! assumes single-threaded ObjC object ownership); OS events feed back as engine commands.

use std::sync::mpsc::Sender;
use std::time::Duration;

use playwire::{Capabilities, Event, MediaControls, PlaybackState, PlayerConfig, Repeat, Track};

use crate::audio::{EngineCmd, Snapshot};

struct MediaUpdate {
    state: PlaybackState,
    #[cfg(target_os = "windows")]
    cover_path: Option<std::path::PathBuf>,
}

#[derive(Clone)]
#[cfg_attr(debug_assertions, derive(Default))]
pub struct MediaSession {
    tx: Option<Sender<Box<MediaUpdate>>>,
}

impl MediaSession {
    /// Start the media session and its serialized worker thread; forwards events as engine commands.
    pub fn start(cmd_tx: Sender<EngineCmd>) -> MediaSession {
        let (tx, rx) = std::sync::mpsc::channel::<Box<MediaUpdate>>();
        std::thread::Builder::new()
            .name("zeo-player-media".into())
            .spawn(move || {
                let config = PlayerConfig::new("Zeo Player")
                    .desktop_entry("dev.subf.zeo-player")
                    .track_id_prefix("/dev/subf/zeo_player/track");
                // Windows system media controls must attach to a window: wait for window.rs to find it.
                #[cfg(target_os = "windows")]
                let (config, mut thumbnail) = {
                    let mut waited = 0;
                    let hwnd = loop {
                        if let Some(hwnd) = crate::hwnd() {
                            break hwnd;
                        }
                        if waited > 300 {
                            eprintln!(
                                "zeo-player: window not found, system media controls unavailable"
                            );
                            return;
                        }
                        std::thread::sleep(Duration::from_millis(100));
                        waited += 1;
                    };
                    (
                        config.hwnd(hwnd).app_media_id("dev.subf.zeo-player"),
                        smtc_thumbnail::Thumbnail::new(hwnd),
                    )
                };
                let mut controls = match MediaControls::new(config, move |event: Event| {
                    // OS callback thread: forward only, never block.
                    let cmd = match event {
                        Event::Play => EngineCmd::Play,
                        Event::Pause => EngineCmd::Pause,
                        Event::PlayPause => EngineCmd::Toggle,
                        Event::Stop => EngineCmd::Stop,
                        Event::Next => EngineCmd::Next,
                        Event::Previous => EngineCmd::Previous,
                        Event::SeekTo(pos) => EngineCmd::Seek(pos.as_secs_f64()),
                        Event::SeekBy(delta) => EngineCmd::SeekBy(delta),
                        Event::SetVolume(v) => EngineCmd::SetVolume(v),
                        _ => return,
                    };
                    let _ = cmd_tx.send(cmd);
                }) {
                    Ok(controls) => controls,
                    Err(err) => {
                        eprintln!("zeo-player: system media session unavailable: {err}");
                        return;
                    }
                };
                // Backend diffs the whole Track (including artwork_url), so re-sending
                // cover updates for the same track triggers a fresh metadata pass.
                while let Ok(mut update) = rx.recv() {
                    // Coalesce queued heartbeats and submit only the latest state.
                    while let Ok(newer) = rx.try_recv() {
                        update = newer;
                    }
                    if let Err(err) = controls.set_state(&update.state) {
                        eprintln!("zeo-player: failed to publish media state: {err}");
                    }
                    #[cfg(target_os = "windows")]
                    if let Some(thumbnail) = thumbnail.as_mut() {
                        thumbnail.publish(update.cover_path.as_deref());
                    }
                }
            })
            .ok();
        MediaSession { tx: Some(tx) }
    }

    /// Publish snapshot to the system media surface.
    pub fn publish(&self, snapshot: &Snapshot) {
        let Some(tx) = &self.tx else {
            return;
        };
        let track = &snapshot.track;
        let Some(path) = track.path.as_ref() else {
            return;
        };
        // All loop modes wrap at endpoints (Single replays itself): can switch if >1 track.
        let can_switch = track.queue.len() > 1;
        // Use cached cover path on TrackPublic to avoid sync stat on the audio thread at 1 Hz.
        let artwork_url = track
            .cover_path
            .as_ref()
            .map(|f| file_url(&f.to_string_lossy()))
            .unwrap_or_default();
        let state = PlaybackState {
            track: Some(Track {
                id: path.clone(),
                title: track.title.clone(),
                artists: vec![track.artist.clone()],
                album: track.album.clone(),
                artwork_url,
                url: String::new(),
            }),
            playing: snapshot.is_playing,
            position: Duration::from_secs_f64(snapshot.current_time.max(0.0)),
            duration: if track.duration > 0.0 {
                Some(Duration::from_secs_f64(track.duration))
            } else {
                None
            },
            volume: snapshot.volume,
            repeat: match snapshot.loop_mode {
                crate::audio::LoopMode::Single => Repeat::One,
                _ => Repeat::All,
            },
            shuffle: snapshot.loop_mode == crate::audio::LoopMode::Random,
            capabilities: Capabilities {
                can_go_next: can_switch,
                can_go_previous: can_switch,
                can_seek: true,
            },
        };
        let _ = tx.send(Box::new(MediaUpdate {
            state,
            #[cfg(target_os = "windows")]
            cover_path: track.cover_path.clone(),
        }));
    }
}

/// Local path -> `file://` URI: keeps `/` and drive `:` intact, percent-encoding
/// all other non-unreserved UTF-8 bytes—WinRT `Uri::CreateUri` and `NSURL` reject
/// bare spaces and non-ASCII characters (which may appear in user profile dirs).
fn file_url(path: &str) -> String {
    const HEX: &[u8; 16] = b"0123456789ABCDEF";
    let path = path.replace('\\', "/");
    let mut out = String::with_capacity(path.len() + 8);
    out.push_str(if path.starts_with('/') {
        "file://"
    } else {
        "file:///"
    });
    for &b in path.as_bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' | b'/' | b':' => {
                out.push(b as char)
            }
            _ => {
                out.push('%');
                out.push(HEX[(b >> 4) as usize] as char);
                out.push(HEX[(b & 0x0f) as usize] as char);
            }
        }
    }
    out
}

/// Windows SMTC thumbnail: playwire 2.0 only uses
/// `RandomAccessStreamReference::CreateFromUri`, which only accepts
/// http(s) / ms-appx / ms-appdata—passing `file://` leaves the thumbnail blank
/// and causes `apply_metadata` to throw before `Update()`, dropping title/artist too.
/// Instead, grab the same SMTC singleton's DisplayUpdater via `GetForWindow(hwnd)`
/// and set local artwork via `StorageFile` + `CreateFromFile` + `Update()`.
#[cfg(target_os = "windows")]
mod smtc_thumbnail {
    use std::path::{Path, PathBuf};

    use windows::Media::{
        SystemMediaTransportControls, SystemMediaTransportControlsDisplayUpdater,
    };
    use windows::Storage::StorageFile;
    use windows::Storage::Streams::RandomAccessStreamReference;
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::WinRT::ISystemMediaTransportControlsInterop;
    use windows::core::{HSTRING, factory};

    pub struct Thumbnail {
        updater: SystemMediaTransportControlsDisplayUpdater,
        /// Last successfully published cover file (`None` = no cover): skip if
        /// unchanged to avoid reopening `StorageFile` on every progress tick;
        /// failures are not recorded so the next publish retries.
        last: Option<PathBuf>,
    }

    impl Thumbnail {
        pub fn new(hwnd: u64) -> Option<Thumbnail> {
            let interop =
                factory::<SystemMediaTransportControls, ISystemMediaTransportControlsInterop>()
                    .map_err(|err| eprintln!("zeo-player: SMTC interop: {err}"))
                    .ok()?;
            let controls: SystemMediaTransportControls =
                unsafe { interop.GetForWindow(HWND(hwnd as usize as *mut core::ffi::c_void)) }
                    .map_err(|err| eprintln!("zeo-player: SMTC GetForWindow: {err}"))
                    .ok()?;
            let updater = controls
                .DisplayUpdater()
                .map_err(|err| eprintln!("zeo-player: SMTC DisplayUpdater: {err}"))
                .ok()?;
            Some(Thumbnail {
                updater,
                last: None,
            })
        }

        /// Call after `set_state`: re-publishes only when the cover file changes,
        /// or clears the thumbnail if `None`. Also flushes pending MusicProperties.
        pub fn publish(&mut self, artwork: Option<&Path>) {
            let new = artwork.map(Path::to_path_buf);
            if new == self.last {
                return;
            }
            let set = match &new {
                Some(path) => {
                    // `StorageFile` only accepts canonical absolute paths: relative paths,
                    // `..`, and `/` separators fail with 0x800700A1, so normalize first.
                    let path = std::path::absolute(path).unwrap_or_else(|_| path.clone());
                    StorageFile::GetFileFromPathAsync(&HSTRING::from(&*path.to_string_lossy()))
                        .and_then(|op| op.join())
                        .and_then(|file| RandomAccessStreamReference::CreateFromFile(&file))
                        .and_then(|stream| self.updater.SetThumbnail(&stream))
                }
                None => self.updater.SetThumbnail(None),
            };
            match set.and_then(|()| self.updater.Update()) {
                Ok(()) => self.last = new,
                Err(err) => eprintln!("zeo-player: SMTC cover publish failed: {err}"),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `file://` URI: keeps drive letters and separators, percent-encodes spaces / non-ASCII / specials.
    #[test]
    fn file_url_escapes_non_unreserved() {
        assert_eq!(
            file_url("C:\\Users\\John Doe\\covers\\ab-96.jpg"),
            "file:///C:/Users/John%20Doe/covers/ab-96.jpg"
        );
        assert_eq!(
            file_url("C:/Users/张三/covers/ab-96.jpg"),
            "file:///C:/Users/%E5%BC%A0%E4%B8%89/covers/ab-96.jpg"
        );
        assert_eq!(
            file_url("/Users/me/Music/a#b%100.jpg"),
            "file:///Users/me/Music/a%23b%25100.jpg"
        );
    }
}
