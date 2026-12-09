#!/usr/bin/env node
// Updates NSH and aligns the `nsh-*` dependencies in `Cargo.toml` with the CLI channel.
//
//   node scripts/update-nsh.mjs
//
// Tracks stable only: `nsh upgrade stable` installs the latest stable CLI; dependencies use
// crates.io versions. Installs stable via the official script when `nsh` is missing.
//
// Syncs the dependency versions in `Cargo.toml`, the `nsh-pin` section of `AGENTS.md` and
// `Cargo.lock`, then runs `nsh check`.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

process.chdir(path.resolve(import.meta.dirname, '..'))

const win = process.platform === 'win32'
/** Runs a command; with `capture` returns stdout, otherwise inherits the terminal. Exits on failure. */
function run(cmd, args, { capture = false, ok = false } = {}) {
  const r = spawnSync(cmd, args, {
    encoding: 'utf8',
    shell: win, // on Windows `nsh` / `cargo` may be .cmd wrappers
    stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
  })
  if (r.status !== 0 && !ok) {
    process.exit(r.status ?? 1)
  }
  return r
}
const installed = () =>
  !spawnSync('nsh', ['--version'], { shell: win, stdio: 'ignore' }).error &&
  spawnSync('nsh', ['--version'], { shell: win, stdio: 'ignore' }).status === 0
const nshVersion = () => run('nsh', ['--version'], { capture: true }).stdout.trim()

if (!installed()) {
  console.log('==> nsh not installed; installing via official script')
  if (win) {
    run('powershell', ['-NoProfile', '-Command', 'irm https://nsh.dev/install.ps1 | iex'])
  } else {
    run('sh', ['-c', 'curl -fsSL https://nsh.dev/install.sh | sh'])
    // Installed to `~/.local/bin`, which may not be on this shell's PATH.
    process.env.PATH = `${path.join(os.homedir(), '.local', 'bin')}${path.delimiter}${process.env.PATH}`
  }
}

// Since 0.9.0 the CLI updates itself with `nsh upgrade`; `nsh update` now updates the app's nshm.
console.log('==> nsh upgrade stable')
run('nsh', ['upgrade', 'stable'])
const full = nshVersion()
console.log(`==> CLI: ${full}`)

// `nsh 0.7.0 (3f8ecd8)` / `nsh 0.7.0` -> 0.7.0; the commit hash in parentheses -> 3f8ecd8
const version = full.replace(/^nsh (\d+[^ ]*).*/s, '$1')
const build = /\(([0-9a-f]+)[^)]*\)/.exec(full)?.[1] ?? ''
const spec = `version = "${version}"`
const pinNote = `currently \`${version} (${build} stable)\`, version \`${version}\``

let cargo = fs.readFileSync('Cargo.toml', 'utf8')
const lines = cargo.split('\n')
if (lines.some((l) => l.startsWith('nsh-') && !l.includes(spec))) {
  console.log(`==> Updating dependency spec to: ${spec}`)
  cargo = lines
    .map((l) => (l.startsWith('nsh-') ? l.replace(/version = "[^"]*"/, spec) : l))
    .join('\n')
  fs.writeFileSync('Cargo.toml', cargo)
} else {
  console.log(`==> Dependencies already at ${spec}, skipping rewrite`)
}

// Sync the `nsh-pin` section of `AGENTS.md`.
const agents = fs.readFileSync('AGENTS.md', 'utf8')
if (agents.includes('<!-- nsh-pin -->')) {
  fs.writeFileSync(
    'AGENTS.md',
    agents.replace(
      /<!-- nsh-pin -->[^<]*<!-- \/nsh-pin -->/,
      () => `<!-- nsh-pin -->${pinNote}<!-- /nsh-pin -->`,
    ),
  )
} else {
  console.error('nsh: AGENTS.md missing <!-- nsh-pin --> marker, skipping rule sync')
}

console.log('==> cargo update (version change rewrites lock; cascades when other pins are too old)')
if (
  run('cargo', ['update', '-p', 'nsh-core', '-p', 'nsh-base', '-p', 'nsh-macros'], { ok: true })
    .status !== 0
) {
  run('cargo', ['update'])
}

console.log('==> nsh check .')
run('nsh', ['check', '.'])
