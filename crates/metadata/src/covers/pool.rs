use std::collections::{HashMap, HashSet, VecDeque};
use std::path::Path;
use std::sync::{Condvar, Mutex, OnceLock, mpsc};

/// Completed (track path, original image path) for each UI instance.
pub type CoverDone = (String, Option<String>);

#[derive(Default)]
struct Queue {
    visible: VecDeque<String>,
    preload: VecDeque<String>,
    pending: HashMap<String, bool>,
    active: HashSet<String>,
    hue: HashSet<String>,
}

impl Queue {
    fn push(&mut self, path: &str, visible: bool) {
        if let Some(priority) = self.pending.get_mut(path) {
            if *priority || !visible {
                return;
            }
            self.preload.retain(|p| p != path);
        } else if !visible && self.active.contains(path) {
            return;
        }
        self.pending.insert(path.to_owned(), visible);
        // Changes during extraction get one follow-up, never a concurrent writer.
        if !self.active.contains(path) {
            self.schedule(path, visible);
        }
    }

    fn schedule(&mut self, path: &str, visible: bool) {
        if visible {
            self.visible.push_front(path.to_owned());
        } else {
            self.preload.push_back(path.to_owned());
        }
    }

    fn pop(&mut self) -> Option<String> {
        let path = self
            .visible
            .pop_front()
            .or_else(|| self.preload.pop_front())?;
        self.pending.remove(&path);
        self.active.insert(path.clone());
        Some(path)
    }

    fn finish(&mut self, path: &str) {
        self.active.remove(path);
        if let Some(&visible) = self.pending.get(path) {
            self.schedule(path, visible);
        }
    }
}

#[derive(Default)]
struct Pool {
    queue: Mutex<Queue>,
    ready: Condvar,
    subs: Mutex<Vec<mpsc::Sender<CoverDone>>>,
}

impl Pool {
    fn worker(&self) {
        loop {
            let path = {
                let mut queue = self.queue.lock().unwrap();
                loop {
                    if let Some(path) = queue.pop() {
                        break path;
                    }
                    queue = self.ready.wait(queue).unwrap();
                }
            };
            let file = super::cover_file(Path::new(&path));
            let url = file.as_ref().map(|p| p.to_string_lossy().into_owned());
            // Ignore an obsolete result when a write or preference change queued a refresh.
            let mut queue = self.queue.lock().unwrap();
            if queue.pending.contains_key(&path) {
                queue.finish(&path);
                continue;
            }
            let hue = queue.hue.remove(&path);
            drop(queue);
            self.subs
                .lock()
                .unwrap()
                .retain(|tx| tx.send((path.clone(), url.clone())).is_ok());
            if hue {
                super::compute_hue(Path::new(&path), file.as_deref());
            }
            self.queue.lock().unwrap().finish(&path);
        }
    }
}

fn pool() -> &'static Pool {
    static POOL: OnceLock<Pool> = OnceLock::new();
    POOL.get_or_init(|| {
        for i in 0..3 {
            std::thread::Builder::new()
                .name(format!("zeo-player-cover-{i}"))
                .spawn(|| pool().worker())
                .expect("spawn cover worker");
        }
        Pool::default()
    })
}

fn enqueue(path: &str, visible: bool) {
    let pool = pool();
    pool.queue.lock().unwrap().push(path, visible);
    pool.ready.notify_one();
}

/// Visible covers take precedence over upcoming tracks.
pub fn request(path: &str) {
    enqueue(path, true);
}

/// Extract the next track's original in advance.
pub fn request_warm(path: &str) {
    enqueue(path, false);
}

/// Share extraction with the UI, then sample the original on the worker.
pub fn request_hue(path: &str) {
    let pool = pool();
    let mut queue = pool.queue.lock().unwrap();
    if queue.hue.insert(path.to_owned()) {
        queue.push(path, true);
        pool.ready.notify_one();
    }
}

/// Each UI instance receives its own completion events.
pub fn subscribe_done() -> mpsc::Receiver<CoverDone> {
    let (tx, rx) = mpsc::channel();
    pool().subs.lock().unwrap().push(tx);
    rx
}

#[test]
fn promotion_and_refresh_are_serialized() {
    let mut queue = Queue::default();
    queue.push("next", false);
    queue.push("visible", false);
    queue.push("visible", true);
    assert_eq!(queue.pop().as_deref(), Some("visible"));
    queue.push("visible", true);
    queue.push("visible", true);
    assert_eq!(queue.pop().as_deref(), Some("next"));
    assert!(queue.pop().is_none());
    queue.finish("visible");
    assert_eq!(queue.pop().as_deref(), Some("visible"));
    queue.finish("visible");
    assert!(queue.pop().is_none());
}
