import fs from 'node:fs'
import path from 'node:path'

import { defineConfig } from 'bumpp'

export default defineConfig({
  files: ['package.json'],
  commit: 'Release v{version}',
  execute(operation) {
    const nshPath = path.resolve(operation.options.cwd, 'nsh.json')
    const config = JSON.parse(fs.readFileSync(nshPath, 'utf8'))
    config.version = operation.state.newVersion
    config.build = Number(config.build) + 1
    fs.writeFileSync(nshPath, `${JSON.stringify(config, null, 2)}\n`)
    operation.update({
      updatedFiles: [...operation.state.updatedFiles, 'nsh.json'],
    })
  },
})
