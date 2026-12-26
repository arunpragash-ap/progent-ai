import {readdirSync, readFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {join} from 'node:path'

const directories = ['backend', 'scripts', 'shared', 'frontend']
let failed = false
for (const directory of directories) {
  for (const file of readdirSync(directory, {recursive:true})) {
    const path = join(directory, file)
    if (/\.(mjs|js)$/.test(file)) {
      const result = spawnSync(process.execPath, ['--check', path], {stdio:'inherit'})
      failed ||= result.status !== 0
    }
    if (file.endsWith('.json')) JSON.parse(readFileSync(path, 'utf8'))
  }
}
for (const file of ['server.mjs']) {
  const result = spawnSync(process.execPath, ['--check', file], {stdio:'inherit'})
  failed ||= result.status !== 0
}
if (failed) process.exitCode = 1
