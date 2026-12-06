// 歌单（原 `zeo-playlists`）：手动歌单（按路径记下曲目与顺序）与智能歌单
// （按元数据、标签、音频参数、文件属性的条件从曲库里自动聚合）。这里只有
// 数据模型、标签表与纯逻辑；存储走 Rust `Playlists`（SQLite），智能歌单的
// 规则求值走 `Library.query({ scope: "rule", rule })`。
export * from "./fields";
export * from "./model";
export * from "./rule";
export * from "./store";
