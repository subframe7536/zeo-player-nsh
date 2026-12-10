// `bumpp` `execute` hook (see the `release` script in `package.json`), run by `pnpm release`
// after the version is written to `nsh.json` / `package.json` and before the release commit.
//
// Advances `nsh.json` `build`: the updater only takes a package when its build is newer,
// so every release must increment it. Also refuses a version whose tag already exists,
// before `bumpp` creates the commit.
import fs from 'node:fs'
import path from 'node:path'

process.chdir(path.resolve(import.meta.dirname, '..'))

const fail = (msg) => {
  console.error(msg)
  process.exit(1)
}
const text = fs.readFileSync('nsh.json', 'utf8')

const build = Number(/"build":\s*(\d+)/.exec(text)?.[1]) + 1
if (!Number.isSafeInteger(build)) {
  fail('nsh.json has no numeric "build" field.')
}
fs.writeFileSync('nsh.json', text.replace(/("build":\s*)\d+/, `$1${build}`))
console.log(`==> nsh.json: build ${build}`)
