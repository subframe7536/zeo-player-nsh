//! 列表封面面向 TSX 的接口：请求（按显示尺寸升档）、完成事件、主色调。
//! 每个曲目的封面信号在 TS 侧（`src/store/covers.ts`）；这里记下已请求过的
//! 路径与最大尺寸（升档去重、重建 / 换来源时按原尺寸重发）。

use std::cell::Cell;
use std::collections::HashMap;
use std::path::Path;
use std::rc::Rc;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use nsh_core::element::{Callback, Stop};
use nsh_core::prelude::*;
use zeo_metadata::covers;

/// 已请求过的路径 → (最大尺寸, 请求时的文件指纹)。
fn known() -> &'static Mutex<HashMap<String, (u32, Option<u64>)>> {
    static KNOWN: OnceLock<Mutex<HashMap<String, (u32, Option<u64>)>>> = OnceLock::new();
    KNOWN.get_or_init(Mutex::default)
}

fn stamp_of(path: &str) -> Option<u64> {
    crate::library::index().get(path).map(|t| t.stamp)
}

/// 按已请求过的尺寸重发全部封面（重建曲库、换封面来源、写回标签后）。
pub(crate) fn rerequest_known() {
    let list: Vec<(String, u32)> = known()
        .lock()
        .unwrap()
        .iter()
        .map(|(p, (side, _))| (p.clone(), *side))
        .collect();
    for (path, side) in list {
        covers::request(&path, side);
    }
}

/// 只重发 `paths` 里请求过的封面。
pub(crate) fn rerequest(paths: &[String]) {
    let map = known().lock().unwrap();
    for p in paths {
        if let Some((side, _)) = map.get(p) {
            covers::request(p, *side);
        }
    }
}

/// 清掉已请求表（隐藏到托盘时；缩略图在磁盘缓存，显示时重新请求）。
pub(crate) fn forget() {
    known().lock().unwrap().clear();
}

/// 一张封面生成完成。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct CoverDone {
    /// 曲目路径。
    pub path: String,
    /// 生成的边长（像素）。
    pub side: u32,
    /// 缓存的封面文件路径；`null` 是没有封面（或来源换掉了，旧图要清）。
    pub url: Option<String>,
}

/// 一首曲目封面的主色调。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct HueDone {
    /// 曲目路径。
    pub path: String,
    /// 色相（0..1）；没有可用主色调时为 `null`。
    pub hue: Option<f64>,
    /// 饱和度（0..1）。
    pub saturation: Option<f64>,
}

/// 封面主色调（色相、饱和度）。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct Hue {
    /// 色相（0..1）。
    pub hue: f64,
    /// 饱和度（0..1）。
    pub saturation: f64,
}

/// 列表封面。
#[module]
pub struct Covers;

#[module]
impl Covers {
    /// 请求 `path` 在 `pt` 点插槽里的封面：≤ 48pt（曲目行、队列、chips）给小图，
    /// 更大的（网格、详情页）升档到大图；同一路径重复请求同一尺寸不再排队。
    /// 结果经 `on` 回报。
    pub fn request(path: String, pt: f64) {
        if cfg!(any(debug_assertions, test))
            && std::env::var_os("ZEO_PLAYER_BENCH_NO_COVERS").is_some()
        {
            return;
        }
        let side = if pt <= 48.0 {
            covers::TINY
        } else {
            covers::THUMB
        };
        let mut map = known().lock().unwrap();
        match map.get_mut(&path) {
            Some((have, _)) if *have >= side => {}
            Some((have, _)) => {
                *have = side;
                drop(map);
                covers::request(&path, side);
            }
            None => {
                let stamp = stamp_of(&path);
                map.insert(path.clone(), (side, stamp));
                drop(map);
                covers::request(&path, side);
            }
        }
    }

    /// 封面生成完成的事件（本界面实例独立订阅，100 ms 排空一次）。返回停止监听的函数。
    pub fn on(#[args(done)] listener: Callback<CoverDone>, _cx: &mut ModuleCx) -> Stop {
        let rx = covers::subscribe_done();
        let stopped = Rc::new(Cell::new(false));
        let flag = stopped.clone();
        spawn(async move {
            while !flag.get() {
                timer(Duration::from_millis(100)).await;
                for (path, side, file) in rx.try_iter() {
                    listener.post(CoverDone {
                        path,
                        side,
                        url: file,
                    });
                }
            }
        });
        Stop::new(move || stopped.set(true))
    }

    /// 封面主色调计算完成的事件（跟随封面的强调色用）。返回停止监听的函数。
    pub fn on_hue(#[args(done)] listener: Callback<HueDone>, _cx: &mut ModuleCx) -> Stop {
        let rx = covers::subscribe_dominant();
        let stopped = Rc::new(Cell::new(false));
        let flag = stopped.clone();
        spawn(async move {
            while !flag.get() {
                timer(Duration::from_millis(100)).await;
                for (path, hue) in rx.try_iter() {
                    listener.post(HueDone {
                        path,
                        hue: hue.map(|(h, _)| h as f64),
                        saturation: hue.map(|(_, s)| s as f64),
                    });
                }
            }
        });
        Stop::new(move || stopped.set(true))
    }

    /// 封面的主色调（扫描时已写进数据库，同步读）；库里没有时为 `null`。
    pub fn art_hue(path: String) -> Option<Hue> {
        covers::art_hue(Path::new(&path)).map(|(h, s)| Hue {
            hue: h as f64,
            saturation: s as f64,
        })
    }

    /// 让封面工作线程补算主色调（结果经 `onHue` 回来）。
    pub fn request_hue(path: String) {
        covers::request(&path, covers::TINY);
    }

    /// 按已请求过的尺寸重发全部封面。
    pub fn rerequest_known() {
        rerequest_known();
    }

    /// 文件内容变了（监视或手动扫描后指纹不同）的已请求封面重新生成；曲库版本
    /// 变化时调。
    pub fn refresh_changed() {
        let ix = crate::library::index();
        let mut map = known().lock().unwrap();
        let mut again = Vec::new();
        for (path, (side, stamp)) in map.iter_mut() {
            let Some(t) = ix.get(path) else {
                continue;
            };
            match stamp {
                Some(old) if *old != t.stamp => {
                    *old = t.stamp;
                    again.push((path.clone(), *side));
                }
                None => *stamp = Some(t.stamp),
                _ => {}
            }
        }
        drop(map);
        for (path, side) in again {
            covers::request(&path, side);
        }
    }

    /// 清掉已请求表（隐藏到托盘时）。
    pub fn forget() {
        forget();
    }
}
