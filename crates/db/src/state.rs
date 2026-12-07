use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};

use crate::conn::{json, list, with};

/// Last played track and position.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LastPlayed {
    pub path: String,
    /// Position (seconds).
    pub time: f64,
}

const LAST_PLAYED: &str = "last_played";
const LAST_QUEUE: &str = "last_queue";

fn get_state(key: &str) -> Option<String> {
    with("read playback state", |conn| {
        conn.query_row("SELECT value FROM state WHERE key = ?1", [key], |r| {
            r.get(0)
        })
        .optional()
    })
    .flatten()
}

fn set_state(key: &str, value: &str) {
    with("write playback state", |conn| {
        conn.execute(
            "INSERT OR REPLACE INTO state (key, value) VALUES (?1, ?2)",
            params![key, value],
        )
        .map(|_| ())
    });
}

/// Last played track and its queue.
pub fn last_played() -> Option<(LastPlayed, Vec<String>)> {
    let last: LastPlayed = serde_json::from_str(&get_state(LAST_PLAYED)?).ok()?;
    let queue = get_state(LAST_QUEUE).map(list).unwrap_or_default();
    Some((last, queue))
}

pub fn save_last_played(last: &LastPlayed) {
    if let Ok(value) = serde_json::to_string(last) {
        set_state(LAST_PLAYED, &value);
    }
}

/// Queue can have tens of thousands of entries; write only when changed.
pub fn save_queue(queue: &[String]) {
    set_state(LAST_QUEUE, &json(queue));
}
