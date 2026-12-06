//! 智能歌单与文件夹筛选的条件（原 zeo-playlists 的 fields / rule）：按元数据、标签、
//! 音频参数、文件属性从曲库里选曲目。TS 侧有同一套字段定义（`src/playlists`）做界面，
//! 匹配在这里对整库跑。

mod fields;
mod rule;
#[cfg(test)]
mod tests;

pub(crate) use fields::*;
pub(crate) use rule::*;
