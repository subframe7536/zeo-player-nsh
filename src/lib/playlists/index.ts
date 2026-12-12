// Playlists (formerly `zeo-playlists`): manual playlists (ordered list of track
// paths) and smart playlists (auto-collected from the library via metadata, tag,
// audio, and file conditions). Only data models, label tables, and pure logic live
// here; storage uses Rust `Playlists` (SQLite), and smart-rule evaluation uses
// `Library.query({ scope: "rule", rule })`.

export * from './fields'

export * from './model'

export * from './rule'

export * from './collection'
