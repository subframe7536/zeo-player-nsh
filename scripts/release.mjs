#!/usr/bin/env node
// Release: writes the version into `nsh.json` (`version = <arg>`, `build` += 1) and
// `package.json` (`version`), commits "Release v<ver>", creates tag `v<ver>` and pushes
// (by default the current branch and the tag; `--no-push` keeps everything local).
//
//   node scripts/release.mjs 0.3.0            # bump + commit + tag + push
//   node scripts/release.mjs 0.3.0 --no-push  # same, without pushing
//
// Pushing the tag triggers `release.yml`: builds both platforms, generates `latest.json` and
// publishes the GitHub Release.
//
// `Cargo.toml` stays at `0.0.0` (not maintained before alpha): the app version comes from
// `nsh.json` — artifact names, the update manifest and the About page (`nsh/updater`,
// `appInfo()`'s `version` / `app_build`) all read it.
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
// The release commit may only contain `nsh.json` / `package.json`: with a dirty tree the tag
// can't be guaranteed to land on the intended commit.
if (git('status', '--porcelain').trim() !== '') {
  fail('Working tree is dirty: commit or stash changes before releasing')
}
try {
  git('rev-parse', '-q', '--verify', `refs/tags/v${version}`)
  fail(`tag v${version} already exists`)
} catch {
  // tag doesn't exist, continue
}

const text = fs.readFileSync('nsh.json', 'utf8')
const build = Number(/"build":\s*(\d+)/.exec(text)?.[1] ?? 0) + 1
console.log(`==> nsh.json: version ${version}, build ${build}`)
fs.writeFileSync(
  'nsh.json',
  text.replace(/("version":\s*")[^"]+/, `$1${version}`).replace(/("build":\s*)\d+/, `$1${build}`),
)

// Only touch the top-level `version` (the first match is the top-level field), keeping the formatting.
const pkg = fs.readFileSync('package.json', 'utf8')
console.log(`==> package.json: version ${version}`)
fs.writeFileSync('package.json', pkg.replace(/("version":\s*")[^"]+/, `$1${version}`))

console.log(`==> git commit + tag v${version}`)
git('add', 'nsh.json', 'package.json')
git('commit', '-m', `Release v${version}`)
git('tag', `v${version}`)

if (push) {
  console.log(`==> git push current branch and v${version} (triggers release.yml)`)
  git('push', 'origin', 'HEAD', `v${version}`)
} else {
  console.log(`Done (not pushed). To release: git push origin HEAD v${version}`)
}
