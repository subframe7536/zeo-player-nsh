use std::collections::{BTreeMap, BTreeSet};
use std::rc::Rc;

use zeo_types::config::TrackEntry;

use super::{SEP, by_disc_track, compare, last_segment};

#[derive(Default)]
pub(crate) struct Folder {
    pub(crate) path: String,
    pub(crate) name: String,
    pub(crate) children: BTreeMap<String, Folder>,
    pub(crate) tracks: Vec<usize>,
    /// Subtree track count, byte size, and duration (seconds).
    pub(crate) total: usize,
    pub(crate) bytes: u64,
    pub(crate) seconds: f64,
}

impl Folder {
    pub(crate) fn finish(&mut self, all: &[TrackEntry]) -> usize {
        let one_album = self
            .tracks
            .windows(2)
            .all(|w| all[w[0]].album == all[w[1]].album);
        if one_album {
            self.tracks
                .sort_by(|a, b| by_disc_track(&all[*a], &all[*b]));
        } else {
            self.tracks
                .sort_by(|a, b| compare(&all[*a].file_name, &all[*b].file_name));
        }
        self.total = self.tracks.len()
            + self
                .children
                .values_mut()
                .map(|c| c.finish(all))
                .sum::<usize>();
        self.bytes = self.tracks.iter().map(|&i| all[i].size_bytes).sum::<u64>()
            + self.children.values().map(|c| c.bytes).sum::<u64>();
        self.seconds = self.tracks.iter().map(|&i| all[i].duration).sum::<f64>()
            + self.children.values().map(|c| c.seconds).sum::<f64>();
        self.total
    }

    pub(crate) fn find(&self, path: &str) -> Option<&Folder> {
        if self.path == path {
            return Some(self);
        }
        self.children.values().find_map(|c| c.find(path))
    }

    /// Tracks in this folder (recursively), in display order (subfolders first).
    pub(crate) fn subtree(&self, out: &mut Vec<usize>) {
        for child in self.children.values() {
            child.subtree(out);
        }
        out.extend(&self.tracks);
    }
}

pub(crate) fn build_tree(roots: &[String], tracks: &[TrackEntry], extra: &[String]) -> Vec<Folder> {
    build_tree_with(roots, tracks, extra, SEP)
}

pub(crate) fn build_tree_with(
    roots: &[String],
    tracks: &[TrackEntry],
    extra: &[String],
    sep: char,
) -> Vec<Folder> {
    let mut nodes: Vec<Folder> = roots
        .iter()
        .map(|root| Folder {
            path: root.clone(),
            name: last_segment(root).to_owned(),
            ..Folder::default()
        })
        .collect();
    for (index, track) in tracks.iter().enumerate() {
        // Root may end with a separator (e.g. `C:\`).
        let Some(node) = nodes.iter_mut().find(|n| {
            let root = n.path.trim_end_matches(sep);
            track.path.starts_with(root) && track.path[root.len()..].starts_with(sep)
        }) else {
            continue;
        };
        let rest = &track.path[node.path.trim_end_matches(sep).len() + 1..];
        let parts: Vec<&str> = rest.split(sep).collect();
        let mut current = node;
        for part in &parts[..parts.len().saturating_sub(1)] {
            let path = format!("{}{sep}{}", current.path.trim_end_matches(sep), part);
            current = current
                .children
                .entry(compare_key(part))
                .or_insert_with(|| Folder {
                    path,
                    name: (*part).to_owned(),
                    ..Folder::default()
                });
        }
        current.tracks.push(index);
    }
    // Also attach empty folders not reachable from tracks (created or moved in
    // during this session), ensuring each path segment exists without
    // duplicating existing nodes.
    for dir in extra {
        let Some(node) = nodes.iter_mut().find(|n| {
            let root = n.path.trim_end_matches(sep);
            dir.starts_with(root) && dir[root.len()..].starts_with(sep)
        }) else {
            continue;
        };
        let rest = dir[node.path.trim_end_matches(sep).len()..].trim_matches(sep);
        let mut current = node;
        for part in rest.split(sep).filter(|p| !p.is_empty()) {
            let path = format!("{}{sep}{part}", current.path.trim_end_matches(sep));
            current = current
                .children
                .entry(compare_key(part))
                .or_insert_with(|| Folder {
                    path,
                    name: (*part).to_owned(),
                    ..Folder::default()
                });
        }
    }
    for node in &mut nodes {
        node.finish(tracks);
    }
    nodes.sort_by(|a, b| compare(&a.name, &b.name));
    nodes
}

pub(crate) fn compare_key(name: &str) -> String {
    format!("{}\u{0}{name}", name.to_lowercase())
}

/// Right-hand pane location: `path` is the displayed folder (falls back to
/// the first root if the selection is stale or unset; `None` if there are no
/// roots, handled by `no_library`).
#[derive(Clone, PartialEq)]
pub(crate) struct Place {
    pub(crate) path: Option<String>,
    pub(crate) title: String,
    pub(crate) trail: String,
    pub(crate) folders: usize,
    pub(crate) tracks: usize,
    pub(crate) bytes: u64,
    /// All tracks in the subtree (for list, "Play All", and queue; subfolders first).
    pub(crate) all: Rc<Vec<usize>>,
}

pub(crate) fn place(tree: &[Folder], at: Option<&str>) -> Place {
    place_with(tree, at, SEP)
}

pub(crate) fn place_with(tree: &[Folder], at: Option<&str>, sep: char) -> Place {
    let node = at
        .and_then(|p| tree.iter().find_map(|root| root.find(p)))
        .or_else(|| tree.first());
    let Some(node) = node else {
        return Place {
            path: None,
            title: String::new(),
            trail: String::new(),
            folders: 0,
            tracks: 0,
            bytes: 0,
            all: Rc::default(),
        };
    };
    let under = |r: &Folder| {
        let root = r.path.trim_end_matches(sep);
        node.path == r.path
            || (node.path.starts_with(root) && node.path[root.len()..].starts_with(sep))
    };
    let root = tree.iter().find(|r| under(r));
    let trail = root
        .map(|r| {
            let rest = node.path[r.path.trim_end_matches(sep).len()..].trim_start_matches(sep);
            if rest.is_empty() {
                r.path.clone()
            } else {
                format!("{} / {}", r.name, rest.replace(sep, " / "))
            }
        })
        .unwrap_or_default();
    let mut all = Vec::new();
    node.subtree(&mut all);
    Place {
        path: Some(node.path.clone()),
        title: node.name.clone(),
        trail,
        folders: node.children.len(),
        tracks: node.total,
        bytes: node.bytes,
        all: Rc::new(all),
    }
}

/// A visible row in the folder tree (flattened with expand state applied).
#[derive(Clone, PartialEq)]
pub(crate) struct TreeRow {
    pub(crate) path: String,
    pub(crate) name: String,
    pub(crate) depth: usize,
    pub(crate) has_children: bool,
    pub(crate) open: bool,
    pub(crate) count: usize,
}

/// Expands all ancestor directories of `path`.
pub(crate) fn expand_ancestors(expanded: &mut BTreeSet<String>, path: &str, sep: char) {
    let mut current = path.trim_end_matches(sep);
    while let Some(idx) = current.rfind(sep) {
        current = &current[..idx];
        if current.is_empty() {
            break;
        }
        expanded.insert(current.to_owned());
    }
}

/// Flattens the tree with folders in `expanded` opened.
pub(crate) fn flatten_with(tree: &[Folder], expanded: &BTreeSet<String>) -> Vec<TreeRow> {
    pub(crate) fn walk(
        node: &Folder,
        depth: usize,
        expanded: &BTreeSet<String>,
        out: &mut Vec<TreeRow>,
    ) {
        let open = expanded.contains(&node.path);
        out.push(TreeRow {
            path: node.path.clone(),
            name: node.name.clone(),
            depth,
            has_children: !node.children.is_empty(),
            open,
            count: node.total,
        });
        if open {
            for child in node.children.values() {
                walk(child, depth + 1, expanded, out);
            }
        }
    }
    let mut out = Vec::new();
    for root in tree {
        walk(root, 0, expanded, &mut out);
    }
    out
}
