use std::collections::{HashSet, VecDeque};
use std::path::Path;
use std::sync::{Arc, Condvar, Mutex, OnceLock, mpsc};

use super::{TINY, list_cover, warm_cover};

/// Completed `(track_path, actual_side, thumbnail_path)` broadcast by worker thread to subscribed UI instances.
pub type CoverDone = (String, u32, Option<String>);
type Subs = Arc<Mutex<Vec<mpsc::Sender<CoverDone>>>>;

const WORKERS: usize = 3;

/// Worker job: `Thumb` generates only list thumbnails (second field is required side; larger
/// cached files are reused directly since there is at most one cached cover per audio file),
/// while `Warm` generates all sizes (queue-tail preload — next 3 tracks after current so
/// large cover / backdrop don't have to be computed on track switch).
#[derive(Clone, PartialEq, Eq, Hash)]
enum Job {
    Thumb(String, u32),
    Warm(String),
}

/// Work queue: visible UI and queue-tail preload requests push to front (high priority), while
/// scan warmup pushes to back (low priority); `queued` deduplicates by `(kind, path)` and
/// drops duplicate requests already in the queue.
struct Pool {
    q: Arc<(Mutex<VecDeque<Job>>, Condvar)>,
    queued: Arc<Mutex<HashSet<Job>>>,
    subs: Subs,
}

fn publish(subs: &Mutex<Vec<mpsc::Sender<CoverDone>>>, item: CoverDone) {
    let mut subs = subs.lock().unwrap();
    subs.retain(|tx| tx.send(item.clone()).is_ok());
}

fn pool() -> &'static Pool {
    static POOL: OnceLock<Pool> = OnceLock::new();
    POOL.get_or_init(|| {
        let q = Arc::new((Mutex::new(VecDeque::new()), Condvar::new()));
        let queued = Arc::new(Mutex::new(HashSet::new()));
        let subs: Subs = Arc::new(Mutex::new(Vec::new()));
        for i in 0..WORKERS {
            let q = q.clone();
            let queued = queued.clone();
            let subs = subs.clone();
            std::thread::Builder::new()
                .name(format!("zeo-player-cover-{i}"))
                .spawn(move || {
                    let (m, cv) = &*q;
                    loop {
                        let job = {
                            let mut q = m.lock().unwrap();
                            loop {
                                if let Some(j) = q.pop_front() {
                                    break j;
                                }
                                q = cv.wait(q).unwrap();
                            }
                        };
                        // Remove from `queued` before working: re-requests while in-flight will re-enqueue
                        // (the file may have changed and merits recomputing), while queued duplicates are dropped.
                        queued.lock().unwrap().remove(&job);
                        match job {
                            Job::Thumb(path, side) => {
                                let got = list_cover(Path::new(&path), side);
                                publish(
                                    &subs,
                                    (
                                        path,
                                        got.as_ref().map(|(s, _)| *s).unwrap_or(side),
                                        got.map(|(_, p)| p.to_string_lossy().into_owned()),
                                    ),
                                );
                            }
                            Job::Warm(path) => {
                                let p = Path::new(&path);
                                let got = warm_cover(p);
                                publish(
                                    &subs,
                                    (
                                        path,
                                        got.as_ref().map(|(s, _)| *s).unwrap_or(TINY),
                                        got.map(|(_, p)| p.to_string_lossy().into_owned()),
                                    ),
                                );
                            }
                        }
                    }
                })
                .expect("spawn cover worker");
        }
        Pool { q, queued, subs }
    })
}

fn enqueue(job: Job, front: bool) {
    let pool = pool();
    if !pool.queued.lock().unwrap().insert(job.clone()) {
        return;
    }
    let (m, cv) = &*pool.q;
    let mut q = m.lock().unwrap();
    if front {
        q.push_front(job);
    } else {
        q.push_back(job);
    }
    cv.notify_one();
}

/// Request list cover for `path` (result broadcast to UI via [`subscribe_done`]): `side` is the
/// required edge length; larger cached files are reused directly (at most one cached cover per
/// audio file; smaller ones deleted after upgrade via [`prune_smaller`]). Worker also computes
/// dominant color and writes to DB, broadcasting via [`subscribe_dominant`]. High priority:
/// visible covers are pushed to the front ahead of scan warmup.
pub fn request(path: &str, side: u32) {
    enqueue(Job::Thumb(path.to_owned(), side), true);
}

/// Queue-tail preload: pre-generate all cover sizes (thumbnail + large cover + backdrop) for `path`;
/// also pushed to front ahead of scan warmup.
pub fn request_warm(path: &str) {
    enqueue(Job::Warm(path.to_owned()), true);
}

/// Low-priority request (scan thumbnail warmup across library): outputs [`TINY`] only —
/// sufficient for row slots and fast to generate; tracks needing large sizes upgrade on UI
/// request. Pushed to back of queue.
pub fn request_low(path: &str) {
    enqueue(Job::Thumb(path.to_owned(), TINY), false);
}

/// Subscribe to completed `(track_path, actual_side, thumbnail_path)` events; each UI instance
/// receives independently so parallel headless tests don't steal from each other.
pub fn subscribe_done() -> mpsc::Receiver<CoverDone> {
    let (tx, rx) = mpsc::channel();
    pool().subs.lock().unwrap().push(tx);
    rx
}
