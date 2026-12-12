#!/usr/bin/env node
// Works out which crates the current diff needs tested / checked, so CI only builds what's affected.
//
//   node scripts/ci-scope.mjs <base-ref> [head-ref]
//
// Prints three lines (can be written straight to $GITHUB_OUTPUT):
//   TEST_PKGS="zeo-metadata zeo-db"      — changed crates, run `cargo test -p`
//   CHECK_PKGS="zeo-engine zeo-core …" — crates transitively depending on them, run `cargo check`
//                                          to catch API breakage (no codegen, cheap)
//   UI=1                                 — run `nsh check .` + `nsh test`: the TSX UI
//                                          (index.tsx / src / tests) or an nshm it imports changed
// TEST / CHECK = "FULL" means a full run (manifest / CI changes, missing base, etc.).
import { execFileSync } from 'node:child_process'
import path from 'node:path'

process.chdir(path.resolve(import.meta.dirname, '..'))

const [base, head = 'HEAD'] = process.argv.slice(2)
if (!base) {
  console.error('usage: ci-scope.mjs <base-ref> [head-ref]')
  process.exit(1)
}

const out = (test, check, ui) => {
  console.log(`TEST_PKGS=${test}`)
  console.log(`CHECK_PKGS=${check}`)
  console.log(`UI=${ui}`)
}
const run = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 28 })

try {
  run('git', ['rev-parse', '--verify', base])
} catch {
  out('FULL', 'FULL', '1')
  process.exit(0)
}

const changed = run('git', ['diff', '--name-only', '--no-renames', base, head])
  .split('\n')
  .filter(Boolean)
if (changed.length === 0) {
  out('', '', '')
  process.exit(0)
}

const changedDirs = new Set()
let full = false
let ui = ''
for (const f of changed) {
  const crate = /^((?:crates|ext)\/[^/]+)\/(?:src\/|tests\/|build\.rs$|Cargo\.toml$)/.exec(f)
  if (crate) {
    changedDirs.add(crate[1])
  } else if (
    /^(index\.tsx|nsh\.(json|lock)|theme\.json|tsconfig\.json)$/.test(f) ||
    /^(src|tests|resources)\//.test(f)
  ) {
    ui = '1'
  } else if (
    // Workspace-level files affect every crate: full run (rare, no shortcuts).
    /^(Cargo\.toml|Cargo\.lock)$/.test(f) ||
    /^(\.github|scripts|\.cargo)\//.test(f)
  ) {
    full = true
  }
}

if (full) {
  out('FULL', 'FULL', '1')
  process.exit(0)
}
if (changedDirs.size === 0) {
  out('', '', ui)
  process.exit(0)
}

// Reverse-dependency closure: changing A means checking every transitive dependent of A
// (that's where API breakage shows). `cargo metadata` gives the workspace dependency edges.
const meta = JSON.parse(run('cargo', ['metadata', '--format-version', '1', '--no-deps']))
const packageDirs = new Map(
  meta.packages.map((p) => [
    path.relative(process.cwd(), path.dirname(p.manifest_path)).split(path.sep).join('/'),
    p.name,
  ]),
)
if ([...changedDirs].some((dir) => !packageDirs.has(dir))) {
  out('FULL', 'FULL', '1')
  process.exit(0)
}
const pkgs = new Set([...changedDirs].map((dir) => packageDirs.get(dir)))
const names = new Set(meta.packages.map((p) => p.name))
const dependents = new Map() // dep -> Set<packages depending on it>
for (const p of meta.packages) {
  for (const d of p.dependencies) {
    if (names.has(d.name) && d.kind !== 'dev') {
      dependents.set(d.name, (dependents.get(d.name) ?? new Set()).add(p.name))
    }
  }
}
const all = new Set(pkgs)
const queue = [...pkgs]
while (queue.length > 0) {
  for (const r of dependents.get(queue.shift()) ?? []) {
    if (!all.has(r)) {
      all.add(r)
      queue.push(r)
    }
  }
}

// Run the UI tests when an imported nshm or one of its dependencies changes.
if ([...packageDirs].some(([dir, name]) => dir.startsWith('ext/') && all.has(name))) {
  ui = '1'
}
const sorted = (s) => [...s].sort((a, b) => a.localeCompare(b)).join(' ')
out(sorted(pkgs), sorted([...all].filter((p) => !pkgs.has(p))), ui)
