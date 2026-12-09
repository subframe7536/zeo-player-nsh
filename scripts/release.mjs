#!/usr/bin/env node
// 发布:把版本写入 `nsh.json`(`version = <参数>`,`build` += 1),
// 提交 "Release v<ver>",创建 tag `v<ver>` 并推送(默认推送当前分支与 tag;
// `--no-push` 只保留本地改动)。
//
//   node scripts/release.mjs 0.3.0            # bump + commit + tag + push
//   node scripts/release.mjs 0.3.0 --no-push  # 同上,但不推送
//
// 推送 tag 会触发 `release.yml`:构建两个平台、生成 `latest.json` 并发布 GitHub Release。
//
// `Cargo.toml` 保持 `0.0.0`(alpha 前不维护):应用版本来自 `nsh.json` ——
// 产物文件名、更新清单与关于页(`nsh/updater`、`appInfo()` 的 `version` / `app_build`)都读它。
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

process.chdir(path.resolve(import.meta.dirname, '..'))

const args = process.argv.slice(2)
const push = !args.includes('--no-push')
const version = (args.find((a) => !a.startsWith('--')) ?? '').replace(/^v/, '')
const fail = (msg) => {
  console.error(msg)
  process.exit(1)
}
const git = (...a) =>
  execFileSync('git', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })

if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) {
  fail('Usage: node scripts/release.mjs <semver> [--no-push] (e.g. 0.3.0)')
}
// 发布提交只能包含 `nsh.json`:工作区不干净时无法保证 tag 落在预期的提交上。
if (git('status', '--porcelain').trim() !== '') {
  fail('Working tree is dirty: commit or stash changes before releasing')
}
try {
  git('rev-parse', '-q', '--verify', `refs/tags/v${version}`)
  fail(`tag v${version} already exists`)
} catch {
  // tag 不存在,继续
}

const text = fs.readFileSync('nsh.json', 'utf8')
const build = Number(/"build":\s*(\d+)/.exec(text)?.[1] ?? 0) + 1
console.log(`==> nsh.json: version ${version}, build ${build}`)
fs.writeFileSync(
  'nsh.json',
  text.replace(/("version":\s*")[^"]+/, `$1${version}`).replace(/("build":\s*)\d+/, `$1${build}`),
)

console.log(`==> git commit + tag v${version}`)
git('add', 'nsh.json')
git('commit', '-m', `Release v${version}`)
git('tag', `v${version}`)

if (push) {
  console.log(`==> git push current branch and v${version} (triggers release.yml)`)
  git('push', 'origin', 'HEAD', `v${version}`)
} else {
  console.log(`Done (not pushed). To release: git push origin HEAD v${version}`)
}
