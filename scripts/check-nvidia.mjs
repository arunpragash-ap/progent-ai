import {readFile} from 'node:fs/promises'
import {mockReportBytes, mockReportObservations} from '../backend/mock-reports.mjs'
import {createNvidiaExtractor} from '../backend/nvidia.mjs'

const keys = Object.entries(process.env)
  .filter(([name, value]) => /^(?:ROUNDS_)?NVIDIA_(?:[A-Z0-9_]+_)?API_KEY(?:_[A-Z0-9_]+)?$/.test(name) && value.trim())
  .sort(([left], [right]) => left.localeCompare(right))

if (!keys.length) {
  console.error('No NVIDIA API key variables found in the environment.')
  process.exit(1)
}

const templatesUrl = new URL('../shared/report-templates.json', import.meta.url)
const templates = JSON.parse(await readFile(templatesUrl, 'utf8'))
const template = templates.find(({id}) => id === 'lipid')
const {bytes} = await mockReportBytes({fixture:'lipid'})
const expected = mockReportObservations('lipid').find(({fieldId}) => fieldId === 'ldl')
const model = process.env.ROUNDS_NVIDIA_VISION_MODEL || process.env.NVIDIA_VISION_MODEL
const statusMessages = new Map([
  [401, 'authentication failed'],
  [403, 'access forbidden for this request'],
  [429, 'rate or quota limit reached'],
  [503, 'service unavailable, key status unverified'],
])

let passed = 0
for (const [name, key] of keys) {
  let status
  const extract = createNvidiaExtractor({
    IMAGE_EXTRACTION_PROVIDER:'nvidia',
    NVIDIA_API_KEY:key.trim(),
    NVIDIA_VISION_MODEL:model,
    NVIDIA_VISION_TIMEOUT_MS:24000,
  }, async (url, options) => {
    const response = await fetch(url, options)
    status = response.status
    if (!response.ok) await response.body?.cancel()
    return response
  })

  try {
    const {observations} = await extract({bytes, mime:'image/png', template})
    const matched = observations.some(({fieldId, value, unit}) =>
      fieldId === expected.fieldId && value === expected.value && unit === expected.unit)
    if (matched) passed++
    console.log(`${name}: HTTP ${status}, ${matched ? 'sample extraction passed' : 'expected sample field was missing or incorrect'}`)
  } catch (error) {
    if (status) {
      const reason = statusMessages.get(status) ?? (status >= 400 ? 'request failed' : 'no usable extraction returned')
      console.log(`${name}: HTTP ${status}, ${reason}`)
    } else {
      const reason = error.cause?.code === 'ENOTFOUND' ? 'DNS lookup failed' : 'could not reach the NVIDIA endpoint'
      console.log(`${name}: ${reason}`)
    }
  }
}

if (passed === 0) process.exitCode = 1
