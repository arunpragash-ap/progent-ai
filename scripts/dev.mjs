import {spawn} from 'node:child_process'
import {fileURLToPath} from 'node:url'

const vite = fileURLToPath(new URL('../node_modules/vite/bin/vite.js', import.meta.url))
const children = [
  spawn(process.execPath, ['--watch', 'server.mjs'], {stdio:'inherit', env:{...process.env, PORT:'4173'}}),
  spawn(process.execPath, [vite, '--host', '127.0.0.1', '--port', '5173', '--strictPort'], {stdio:'inherit'}),
]
let stopping = false
function stop(code) {
  if (stopping) return
  stopping = true
  process.exitCode = code
  for (const child of children) child.kill()
}
for (const child of children) {
  child.on('error', () => stop(1))
  child.on('exit', code => stop(code ?? 0))
}
process.on('SIGINT', () => stop(130))
process.on('SIGTERM', () => stop(143))
