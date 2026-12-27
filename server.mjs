import {createServer} from 'node:http'
import {readFile} from 'node:fs/promises'
import {extname, resolve, sep} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createApp} from './backend/app.mjs'
import {loadConfig} from './backend/config.mjs'
import {createLocalAdapters} from './backend/local.mjs'
import {createNvidiaExtractor} from './backend/nvidia.mjs'

const port = Number(process.env.PORT || 4173)
const host = process.env.HOST || '127.0.0.1'
const dataDir = process.env.DATA_DIR || '.local-data'
const assets = fileURLToPath(new URL('./dist', import.meta.url))
const config = loadConfig(process.env)
const adapters = await createLocalAdapters({dataDir})
const handle = createApp({...adapters, providers:{...adapters.providers, extractReport:createNvidiaExtractor()}, config})
const mime = new Map([
  ['.html','text/html; charset=utf-8'], ['.js','text/javascript; charset=utf-8'],
  ['.css','text/css; charset=utf-8'], ['.json','application/json; charset=utf-8'],
  ['.png','image/png'], ['.svg','image/svg+xml'], ['.woff2','font/woff2'],
])

async function serve(req, res) {
  const method = req.method || 'GET'
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'no-referrer')
  if (url.pathname.startsWith('/api/')) {
    const headers = new Headers()
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      headers.append(req.rawHeaders[i], req.rawHeaders[i + 1])
    }
    const request = new Request(url, {
      method, headers,
      ...(['GET', 'HEAD'].includes(method) ? {} : {body: req, duplex: 'half'}),
    })
    const response = await handle(request)
    for (const [key, value] of response.headers) {
      if (key !== 'set-cookie') res.setHeader(key, value)
    }
    const cookies = response.headers.getSetCookie()
    if (cookies.length) res.setHeader('Set-Cookie', cookies)
    res.writeHead(response.status).end(Buffer.from(await response.arrayBuffer()))
    return
  }
  if (!['GET', 'HEAD'].includes(method)) {
    res.writeHead(405, {Allow:'GET, HEAD'}).end()
    return
  }
  const requested = decodeURIComponent(url.pathname)
  const file = resolve(assets, '.' + (extname(requested) ? requested : '/index.html'))
  if (!file.startsWith(assets + sep)) {
    res.writeHead(404).end()
    return
  }
  try {
    const body = await readFile(file)
    res.writeHead(200, {'Content-Type': mime.get(extname(file)) || 'application/octet-stream'})
    res.end(method === 'HEAD' ? undefined : body)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    res.writeHead(404, {'Content-Type':'text/plain; charset=utf-8'})
      .end(extname(requested) ? 'File not found.' : 'Run npm run build to build the browser app.')
  }
}

const server = createServer((req, res) => {
  serve(req, res).catch(error => {
    if (process.env.LOG_ERRORS === 'true') console.error(error.name)
    if (!res.headersSent) res.writeHead(500, {'Content-Type':'application/json'})
    res.end(JSON.stringify({error:'The request could not be completed.'}))
  })
})
server.listen(port, host, () => console.log(`Rounds is available at http://${host}:${server.address().port}`))
