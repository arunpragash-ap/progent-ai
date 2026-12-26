import {randomUUID} from 'node:crypto'
import {mkdir, readFile, rename, writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'

export function createLocalAdapters({dataDir = '.data'} = {}) {
  const root = resolve(dataDir)
  const states = resolve(root, 'workspaces')
  const attachments = resolve(root, 'attachments')
  const locks = new Map()

  function safePath(directory, id) {
    if (!/^[a-z0-9-]+(?:\/[a-z0-9-]+)*$/i.test(id)) throw new Error('Invalid storage ID.')
    return resolve(directory, id)
  }

  async function read(workspaceId) {
    const path = safePath(states, workspaceId) + '.json'
    try {
      return JSON.parse(await readFile(path, 'utf8'))
    } catch (error) {
      if (error.code === 'ENOENT') return null
      throw error
    }
  }

  async function transact(workspaceId, updater, initial) {
    const path = safePath(states, workspaceId) + '.json'
    const tail = locks.get(workspaceId) ?? Promise.resolve()
    const operation = tail.catch(() => {}).then(async () => {
      const prior = await read(workspaceId)
      const draft = prior ?? structuredClone(initial)
      const result = updater(draft)
      if (draft) {
        await mkdir(states, {recursive: true})
        const temporary = `${path}.${randomUUID()}.tmp`
        await writeFile(temporary, JSON.stringify(draft), {mode: 0o600, flag: 'wx'})
        await rename(temporary, path)
      }
      return result
    })
    locks.set(workspaceId, operation)
    try {
      return await operation
    } finally {
      if (locks.get(workspaceId) === operation) locks.delete(workspaceId)
    }
  }

  return {
    store: {read, transact},
    providers: {
      async putAttachment({key, bytes, mime}) {
        const folder = safePath(attachments, key)
        await mkdir(folder, {recursive: true, mode: 0o700})
        await writeFile(resolve(folder, 'content'), bytes, {mode: 0o600, flag: 'wx'})
        await writeFile(resolve(folder, 'mime'), mime, {mode: 0o600, flag: 'wx'})
      },
      async getAttachment({key}) {
        const folder = safePath(attachments, key)
        const [bytes, mime] = await Promise.all([
          readFile(resolve(folder, 'content')),
          readFile(resolve(folder, 'mime'), 'utf8'),
        ])
        return {bytes, mime}
      },
    },
  }
}
