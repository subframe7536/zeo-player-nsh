#!/usr/bin/env node
// 更新 NSH,并把 `Cargo.toml` 里的 `nsh-*` 依赖对齐到 CLI 通道。
//
//   node scripts/update-nsh.mjs
//
// 只跟踪 stable:`nsh upgrade stable` 安装最新 stable CLI,依赖使用 crates.io 版本号。
// 未安装 `nsh` 时通过官方脚本安装 stable。
//
// 同步 `Cargo.toml` 的依赖版本、`AGENTS.md` 的 `nsh-pin` 段、`Cargo.lock`,并运行 `nsh check`。
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

process.chdir(path.resolve(import.meta.dirname, '..'))

const win = process.platform === 'win32'
/** 运行命令;`capture` 时返回 stdout,否则继承终端输出。失败即退出。 */
function run(cmd, args, { capture = false, ok = false } = {}) {
  const r = spawnSync(cmd, args, {
    encoding: 'utf8',
    shell: win, // Windows 上 `nsh` / `cargo` 可能是 .cmd 包装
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
    // 安装到 `~/.local/bin`,当前 shell 的 PATH 里可能没有。
    process.env.PATH = `${path.join(os.homedir(), '.local', 'bin')}${path.delimiter}${process.env.PATH}`
  }
}

// 0.9.0 起 CLI 自更新是 `nsh upgrade`;`nsh update` 改为更新应用的 nshm。
console.log('==> nsh upgrade stable')
run('nsh', ['upgrade', 'stable'])
const full = nshVersion()
console.log(`==> CLI: ${full}`)

// `nsh 0.7.0 (3f8ecd8)` / `nsh 0.7.0` -> 0.7.0;括号内的提交哈希 -> 3f8ecd8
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

// 同步 `AGENTS.md` 的 `nsh-pin` 段。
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
