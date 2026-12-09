#!/usr/bin/env node
// 计算当前 diff 需要测试/检查的 crate,让 CI 只构建受影响的部分。
//
//   node scripts/ci-scope.mjs <base-ref> [head-ref]
//
// 输出三行(可直接写入 $GITHUB_OUTPUT):
//   TEST_PKGS="zeo-metadata zeo-db"      — 有改动的 crate,运行 `cargo test -p`
//   CHECK_PKGS="zeo-engine zeo-native …" — 传递依赖它们的 crate,运行 `cargo check`
//                                          以发现 API 破坏(不生成代码,开销小)
//   UI=1                                 — 运行 `nsh check .` + `nsh test`:TSX UI
//                                          (App.tsx / src / tests)或所引用的
//                                          `zeo-native`(及其依赖)有改动
// TEST / CHECK = "FULL" 表示全量运行(清单/CI 变更、base 不存在等)。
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

const changed = run('git', ['diff', '--name-only', base, head]).split('\n').filter(Boolean)
if (changed.length === 0) {
  out('', '', '')
  process.exit(0)
}

const pkgs = new Set()
let full = false
let ui = ''
for (const f of changed) {
  const crate = /^crates\/([^/]+)\/(?:src\/|Cargo\.toml$)/.exec(f)
  if (crate) {
    pkgs.add(`zeo-${crate[1]}`)
  } else if (f.startsWith('ext/zeo-native/')) {
    pkgs.add('zeo-native')
  } else if (
    /^(App\.tsx|nsh\.json|theme\.json|tsconfig\.json)$/.test(f) ||
    /^(src|tests|resources)\//.test(f)
  ) {
    ui = '1'
  } else if (
    // 工作区级文件影响所有 crate:全量运行(少见,不走捷径)。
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
if (pkgs.size === 0) {
  out('', '', ui)
  process.exit(0)
}

// 反向依赖闭包:改动 A 需要检查 A 的所有传递依赖者(API 破坏在那里暴露)。
// `cargo metadata` 提供工作区内的依赖边。
const meta = JSON.parse(run('cargo', ['metadata', '--format-version', '1', '--no-deps']))
const names = new Set(meta.packages.map((p) => p.name))
const dependents = new Map() // dep -> Set<依赖它的包>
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

// UI 引用 `zeo-native`:它(或其依赖)有改动时也要跑 UI 测试。
if (all.has('zeo-native')) {
  ui = '1'
}
const sorted = (s) => [...s].sort((a, b) => a.localeCompare(b)).join(' ')
out(sorted(pkgs), sorted([...all].filter((p) => !pkgs.has(p))), ui)
