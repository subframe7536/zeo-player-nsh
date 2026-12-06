//! 播放引擎面向 TSX 的接口：引擎状态经 100 ms 轮询镜像成信号（变化才
//! 通知），命令直接转给 `zeo_engine::Player`。

use std::sync::Arc;
use std::time::Duration;

use nsh_core::element::create_root;
use nsh_core::prelude::*;
use zeo_engine::audio::LoopMode;
use zeo_library::config::library_store;

use crate::ids;

fn player() -> &'static zeo_engine::Player {
    zeo_engine::Player::global()
}

/// 播放器的冷状态（换曲、播放 / 暂停、音量、循环模式变化时才变）。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct PlayerState {
    /// 正在播放。
    pub playing: bool,
    /// 正在装载曲目。
    pub loading: bool,
    /// 当前曲目时长（秒）。
    pub duration: f64,
    /// 音量 0..1。
    pub volume: f64,
    /// 循环模式：`"list"` / `"single"` / `"random"`。
    pub loop_mode: String,
    /// 当前曲目路径（没有曲目时为 `null`）。
    pub path: Option<String>,
    /// 当前曲目的标题（引擎已回落文件名）。
    pub title: String,
    /// 当前曲目的艺术家（引擎已回落 "Unknown Artist"）。
    pub artist: String,
    /// 当前曲目的专辑。
    pub album: String,
    /// 这首的封面已生成（`artwork` 为 `null` 时即确实没有封面）。
    pub covers_ready: bool,
    /// 装载 / 播放出错的说明。
    pub error: Option<String>,
    /// 在播放队列中的位置（-1：无）。
    pub index: f64,
}

pub(crate) fn loop_mode_name(mode: LoopMode) -> &'static str {
    match mode {
        LoopMode::List => "list",
        LoopMode::Single => "single",
        LoopMode::Random => "random",
    }
}

pub(crate) fn loop_mode_of(name: &str) -> LoopMode {
    match name {
        "single" => LoopMode::Single,
        "random" => LoopMode::Random,
        _ => LoopMode::List,
    }
}

fn state_of(snap: &zeo_engine::audio::Snapshot) -> PlayerState {
    let t = &snap.track;
    PlayerState {
        playing: snap.is_playing,
        loading: snap.is_loading,
        duration: t.duration,
        volume: snap.volume,
        loop_mode: loop_mode_name(snap.loop_mode).to_owned(),
        path: t.path.clone(),
        title: t.title.clone(),
        artist: t.artist.clone(),
        album: t.album.clone(),
        covers_ready: t.covers_ready,
        error: t.error.clone(),
        index: t.queue_index as f64,
    }
}

/// 每个界面实例一份的镜像信号（`global` 按实例存）。
#[derive(Clone, Copy)]
struct Signals {
    state: Signal<PlayerState>,
    time: Signal<f64>,
    queue: Signal<Vec<u32>>,
    artwork: Signal<Option<String>>,
}

#[derive(Clone, Copy, Default)]
struct Slot(Option<Signals>);

fn signals() -> Signals {
    let slot = global::<Slot>();
    if let Some(s) = slot.with_untracked(|s| s.0) {
        return s;
    }
    let snap = player().state();
    let (_owner, s) = create_root(|| {
        let s = Signals {
            state: signal(state_of(&snap)),
            time: signal(snap.current_time),
            queue: signal(ids::ids_of(snap.track.queue.iter().map(String::as_str))),
            artwork: signal(snap.track.artwork.as_deref().map(str::to_owned)),
        };
        let mut last_track = snap.track.clone();
        spawn(async move {
            loop {
                timer(Duration::from_millis(100)).await;
                let snap = player().state();
                s.time.set(snap.current_time);
                s.state.set(state_of(&snap));
                if !Arc::ptr_eq(&snap.track, &last_track) {
                    if !Arc::ptr_eq(&snap.track.queue, &last_track.queue) {
                        s.queue
                            .set(ids::ids_of(snap.track.queue.iter().map(String::as_str)));
                    }
                    s.artwork
                        .set(snap.track.artwork.as_deref().map(str::to_owned));
                    last_track = snap.track.clone();
                }
                player().remember(&snap);
            }
        });
        s
    });
    slot.set(Slot(Some(s)));
    s
}

/// 本界面实例的播放时间信号（100 ms 轮询；歌词滚动区跟随用）。
pub(crate) fn time_signal() -> Signal<f64> {
    signals().time
}

/// 一个均衡器预设。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct EqPreset {
    /// 名称。
    pub name: String,
    /// 10 段增益（dB）。
    pub bands: Vec<f64>,
}

/// 播放引擎：状态镜像与播放命令。
#[module]
pub struct Player;

#[module]
impl Player {
    /// 播放器冷状态（100 ms 轮询，变化才通知）。
    pub fn state(_cx: &mut ModuleCx) -> Signal<PlayerState> {
        signals().state
    }

    /// 播放器冷状态的当前值（同步读；之后的变化看 `state()`）。
    pub fn snapshot() -> PlayerState {
        state_of(&player().state())
    }

    /// 当前播放位置的当前值（秒，同步读）。
    pub fn current_time() -> f64 {
        player().state().current_time
    }

    /// 播放队列的当前值（曲目 id，同步读）。
    pub fn queue_now() -> Vec<u32> {
        ids::ids_of(player().state().track.queue.iter().map(String::as_str))
    }

    /// 当前曲目大封面的当前值（同步读）。
    pub fn artwork_now() -> Option<String> {
        player().state().track.artwork.as_deref().map(str::to_owned)
    }

    /// 当前播放位置（秒，约 10 Hz 变化）。
    pub fn time(_cx: &mut ModuleCx) -> Signal<f64> {
        signals().time
    }

    /// 播放队列（曲目 id，换队列时才变）。
    pub fn queue(_cx: &mut ModuleCx) -> Signal<Vec<u32>> {
        signals().queue
    }

    /// 当前曲目的大封面（`data:` URI，换曲才变；没有封面为 `null`）。
    pub fn artwork(_cx: &mut ModuleCx) -> Signal<Option<String>> {
        signals().artwork
    }

    /// 播放 `ids[index]`，以 `ids` 为队列。
    pub fn play(ids: Vec<u32>, index: u32) {
        let paths = ids::paths_of(&ids);
        if let Some(path) = paths.get(index as usize).cloned() {
            player().open(path, paths);
        }
    }

    /// 播放 `paths[index]`，以 `paths` 为队列。
    pub fn play_paths(paths: Vec<String>, index: u32) {
        if let Some(path) = paths.get(index as usize).cloned() {
            player().open(path, paths);
        }
    }

    /// 把曲目追加到当前队尾（当前曲目与循环模式不变）。
    pub fn queue_add(ids: Vec<u32>) {
        player().queue_add(ids::paths_of(&ids));
    }

    /// 播放 / 暂停切换。
    pub fn toggle() {
        player().toggle();
    }

    /// 继续播放。
    pub fn resume() {
        player().play();
    }

    /// 暂停。
    pub fn pause() {
        player().pause();
    }

    /// 停止（卸下当前曲目）。
    pub fn stop() {
        player().stop();
    }

    /// 上一首。
    pub fn prev() {
        player().previous();
    }

    /// 下一首。
    pub fn next() {
        player().next();
    }

    /// 跳到队列第 `index` 首。
    pub fn jump(index: u32) {
        player().jump(index as usize);
    }

    /// 跳到 `seconds` 秒。
    pub fn seek(seconds: f64) {
        player().seek(seconds);
    }

    /// 前后跳 `delta` 秒。
    pub fn seek_by(delta: f64) {
        player().seek_by(delta);
    }

    /// 设置音量（0..1，广播到状态）。
    pub fn set_volume(volume: f64) {
        player().set_volume(volume.clamp(0.0, 1.0));
    }

    /// 拖动音量滑条中的写入：只到引擎共享状态（输出回调即时生效），抬起时
    /// 再 `setVolume` 一次。
    pub fn set_volume_live(volume: f64) {
        player().set_volume_live(volume.clamp(0.0, 1.0));
    }

    /// 设置循环模式（`"list"` / `"single"` / `"random"`）并保存。
    pub fn set_loop_mode(mode: String) {
        let mode = loop_mode_of(&mode);
        player().set_loop_mode(mode);
        std::thread::spawn(move || library_store().set_loop_mode(mode));
    }

    /// 切到下一个循环模式（顺序 → 单曲 → 随机），并保存。
    pub fn cycle_loop_mode() {
        let mode = player().loop_mode().cycle();
        player().set_loop_mode(mode);
        std::thread::spawn(move || library_store().set_loop_mode(mode));
    }

    /// 恢复上次退出时的曲目与位置（暂停态）；返回恢复的路径。
    pub fn restore_last() -> Option<String> {
        player().restore_last()
    }

    /// 立即记下当前播放位置（退出前）。
    pub fn remember_now() {
        player().remember_now();
    }

    /// 均衡器预设（名称与 10 段增益）。
    pub fn eq_presets() -> Vec<EqPreset> {
        zeo_types::audio::PRESETS
            .iter()
            .map(|(name, bands)| EqPreset {
                name: (*name).to_owned(),
                bands: bands.iter().map(|b| *b as f64).collect(),
            })
            .collect()
    }

    /// 拖推子时的均衡器写入（JSON 同 `Library.set("eq")`）：只写引擎与曲库存储的内存，
    /// 不广播配置、不落盘；抬起时再 `Library.set("eq")` 收尾。
    pub fn set_eq_live(eq: String) -> Result<(), String> {
        let v: zeo_types::audio::EqConfig = serde_json::from_str(&eq).map_err(|e| e.to_string())?;
        player().set_eq(v);
        zeo_library::config::library_store().set_eq(v);
        Ok(())
    }

    /// 播放记录的代次（每记一次播放 +1）。
    pub fn plays_generation() -> f64 {
        player().plays_generation() as f64
    }
}
