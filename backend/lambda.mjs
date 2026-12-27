import { createApp } from './app.mjs'
import { createAwsAdapters } from './aws.mjs'
import { loadConfig } from './config.mjs'
import { createNvidiaExtractor } from './nvidia.mjs'

let application

function getApplication() {
  application ??= (async () => {
    const config = loadConfig()
    const adapters = await createAwsAdapters({ config })
    return createApp({...adapters, providers:{...adapters.providers, extractReport:createNvidiaExtractor()}, config})
  })().catch((error) => {
    application = undefined
    throw error
  })
  return application
}

export function fromHttpApi(event) {
  const { domainName, http } = event.requestContext
  const headers = new Headers(event.headers)
  if (event.cookies?.length) headers.set('cookie', event.cookies.join('; '))

  const query = event.rawQueryString ? `?${event.rawQueryString}` : ''
  const url = `https://${domainName}${event.rawPath}${query}`
  const hasBody = event.body && http.method !== 'GET' && http.method !== 'HEAD'
  const body = hasBody ? Buffer.from(event.body, event.isBase64Encoded ? 'base64' : 'utf8') : undefined
  return new Request(url, { headers, method: http.method, body })
}

export async function toHttpApi(response) {
  const headers = Object.fromEntries(response.headers)
  delete headers['set-cookie']
  const cookies = response.headers.getSetCookie()
  const contentType = response.headers.get('content-type') ?? ''
  const text = !response.body || contentType.startsWith('text/') || contentType.includes('json')
  return {
    statusCode: response.status,
    headers,
    ...(cookies.length ? { cookies } : {}),
    body: text ? await response.text() : Buffer.from(await response.arrayBuffer()).toString('base64'),
    isBase64Encoded: !text,
  }
}

export async function handler(event) {
  try {
    const app = await getApplication()
    return await toHttpApi(await app(fromHttpApi(event)))
  } catch (error) {
    console.error('OPD API request failed', { name: error?.name, requestId: event?.requestContext?.requestId })
    return {
      statusCode: 500,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
      body: JSON.stringify({ error: 'The application could not complete the request.' }),
    }
  }
}
