import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createAwsAdapters } from './aws.mjs'
import { fromHttpApi, toHttpApi } from './lambda.mjs'

const baseEnv = { WORKSPACE_TABLE: 'demo-workspaces', WORKSPACE_TTL_SECONDS: '600' }

test('AWS storage keeps atomic writes and retries on a new workspace version', async () => {
  const writes = []
  let record
  const dynamo = {
    async get(input) {
      assert.equal(input.ConsistentRead, true)
      assert.equal(input.Key.workspaceId.S, 'w1')
      return { Item: record }
    },
    async put(input) {
      writes.push(input)
      if (writes.length === 1) {
        record = {
          workspaceId: { S: 'w1' },
          state: { S: '{"count":4}' },
          version: { N: '1' },
          expiresAt: { N: String(Math.floor(Date.now() / 1000) + 600) },
        }
        throw Object.assign(new Error(), { name: 'ConditionalCheckFailedException' })
      }
      record = input.Item
    },
  }

  const { store } = await createAwsAdapters({ env: baseEnv, clients: { dynamo } })
  assert.equal(await store.read('w1'), null)
  const result = await store.transact('w1', (state) => ++state.count, { count: 0 })
  assert.equal(result, 5)
  assert.equal(writes[0].ConditionExpression, 'attribute_not_exists(workspaceId)')
  assert.equal(writes[1].ConditionExpression, '#version = :version')
  assert.equal(writes[1].ExpressionAttributeValues[':version'].N, '1')
  assert.deepEqual(await store.read('w1'), { count: 5 })
})

test('AWS storage stops after three consecutive conditional write failures', async () => {
  let attempts = 0
  const dynamo = {
    get: async () => ({}),
    async put() {
      attempts++
      throw Object.assign(new Error('collision'), { name: 'ConditionalCheckFailedException' })
    },
  }
  const { store } = await createAwsAdapters({ env: baseEnv, clients: { dynamo } })
  await assert.rejects(store.transact('workspace', () => true, {}), /collision/)
  assert.equal(attempts, 3)
})

test('AWS storage refuses to read expired workspaces while TTL deletion is pending', async () => {
  const dynamo = { get: async () => ({ Item: { expiresAt: { N: '1' }, state: { S: '{"archived":true}' } } }) }
  const { store } = await createAwsAdapters({ env: baseEnv, clients: { dynamo } })
  assert.equal(await store.read('expired'), null)
})

test('Bedrock receives one forced extraction schema with evidence and separate background', async () => {
  const note = { history: 'BP log may be incomplete.', symptoms: 'No dizziness.', findings: '', assessment: '', plan: '', followUp: '' }
  const parameters = { note, prescriptions: [], warnings: [], corrections: [] }
  const input = { transcript: 'No dizziness. BP log may be incomplete.', context: [{ sourceId: 'last-note', text: 'Previous plan.' }] }
  const bedrock = {
    async converse(request) {
      assert.equal(request.modelId, 'global.amazon.nova-2-lite-v1:0')
      assert.deepEqual(request.toolConfig.toolChoice, { tool: { name: 'extract_visit_draft' } })
      const [{ toolSpec }] = request.toolConfig.tools
      assert.deepEqual(toolSpec.inputSchema.json.required, ['note', 'prescriptions', 'warnings', 'corrections'])
      assert.match(request.system[0].text, /exact contiguous excerpt/)
      assert.match(request.system[0].text, /negation, and uncertainty/)
      assert.deepEqual(JSON.parse(request.messages[0].content[0].text), {
        currentTranscript: input.transcript,
        background: input.context,
      })
      return {
        stopReason: 'tool_use',
        output: { message: { content: [{ toolUse: { name: 'extract_visit_draft', input: parameters } }] } },
      }
    },
  }
  const { providers } = await createAwsAdapters({
    env: { ...baseEnv, AI_PROVIDER: 'bedrock', BEDROCK_MODEL_ID: 'global.amazon.nova-2-lite-v1:0' },
    clients: { bedrock, dynamo: {} },
  })
  assert.deepEqual(await providers.draft(input), { ...parameters, provider: 'bedrock' })
})

test('Bedrock brief ranks up to five source IDs without a text field', async () => {
  const context = [
    { sourceId: 'last-note', kind: 'note', date: '2026-12-05', text: 'Previous plan.' },
    { sourceId: 'test-pending', kind: 'result', date: '2026-12-26', text: 'Potassium pending.' },
  ]
  const items = [{ sourceId: 'test-pending' }, { sourceId: 'last-note' }]
  const bedrock = {
    async converse(request) {
      assert.deepEqual(request.toolConfig.toolChoice, { tool: { name: 'extract_visit_brief' } })
      const briefItems = request.toolConfig.tools[0].toolSpec.inputSchema.json.properties.items
      assert.equal(briefItems.maxItems, 5)
      assert.deepEqual(Object.keys(briefItems.items.properties), ['sourceId'])
      assert.deepEqual(briefItems.items.required, ['sourceId'])
      assert.match(request.system[0].text, /pending or flagged results/)
      assert.deepEqual(JSON.parse(request.messages[0].content[0].text), { records: context })
      return {
        stopReason: 'tool_use',
        output: { message: { content: [{ toolUse: { name: 'extract_visit_brief', input: { items } } }] } },
      }
    },
  }
  const { providers } = await createAwsAdapters({
    env: { ...baseEnv, AI_PROVIDER: 'bedrock', BEDROCK_MODEL_ID: 'model' },
    clients: { bedrock, dynamo: {} },
  })
  assert.deepEqual(await providers.brief({ context }), { items, provider: 'bedrock' })
})

test('Bedrock rejects replies without the configured tool', async () => {
  const bedrock = {
    converse: async () => ({
      stopReason: 'tool_use',
      output: { message: { content: [{ toolUse: { name: 'some_other_tool', input: {} } }] } },
    }),
  }
  const { providers } = await createAwsAdapters({
    env: { ...baseEnv, AI_PROVIDER: 'bedrock', BEDROCK_MODEL_ID: 'model' },
    clients: { bedrock, dynamo: {} },
  })
  await assert.rejects(providers.draft({ transcript: 'Visit recap.', context: [] }), /expected draft fields/)
})

test('Transcribe sends short PCM frames and only includes final segments', async () => {
  const resultEvent = (ResultId, StartTime, IsPartial, Transcript) => ({
    TranscriptEvent: { Transcript: { Results: [{ ResultId, StartTime, IsPartial, Alternatives: [{ Transcript }] }] } },
  })
  const transcribe = {
    async stream(input) {
      assert.equal(input.LanguageCode, 'en-IN')
      assert.equal(input.MediaEncoding, 'pcm')
      assert.equal(input.MediaSampleRateHertz, 16000)
      const lengths = []
      for await (const chunk of input.AudioStream) lengths.push(chunk.AudioEvent.AudioChunk.length)
      assert.deepEqual(lengths, [3200, 3200, 12])
      return {
        TranscriptResultStream: (async function* () {
          yield resultEvent('a', 0, true, 'Ignore partial.')
          yield resultEvent('b', 2, false, 'Second.')
          yield resultEvent('a', 0, false, 'First.')
        })(),
      }
    },
  }
  const { providers } = await createAwsAdapters({
    env: { ...baseEnv, SPEECH_PROVIDER: 'aws-transcribe' },
    clients: { transcribe, dynamo: {} },
  })
  assert.deepEqual(await providers.transcribe({ pcm: Buffer.alloc(6412) }), { transcript: 'First. Second.' })
})

test('private S3 adapter stores and retrieves only the scoped report object key', async () => {
  const bytes = Buffer.from('%PDF-fixture')
  const s3 = {
    async put(input) {
      assert.equal(input.Bucket, 'demo-files')
      assert.equal(input.Key, 'reports/workspace/document')
      assert.equal(input.ContentType, 'application/pdf')
      assert.equal(input.ServerSideEncryption, 'AES256')
      assert.equal(input.Body, bytes)
    },
    async get(input) {
      assert.deepEqual(input, { Bucket: 'demo-files', Key: 'reports/workspace/document' })
      return { Body: { transformToByteArray: async () => bytes }, ContentType: 'application/pdf' }
    },
  }
  const { providers } = await createAwsAdapters({
    env: { ...baseEnv, ATTACHMENT_BUCKET: 'demo-files' },
    clients: { s3, dynamo: {} },
  })
  await providers.putAttachment({ key: 'workspace/document', bytes, mime: 'application/pdf' })
  assert.deepEqual(await providers.getAttachment({ key: 'workspace/document' }), { bytes, mime: 'application/pdf' })
})

test('API Gateway v2 preserves workspace cookies and forwarded JSON request fields', async () => {
  const request = fromHttpApi({
    rawPath: '/api/session',
    rawQueryString: 'target=doctor',
    requestContext: { domainName: 'api.example.com', http: { method: 'POST' } },
    headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' },
    cookies: ['rounds_session=fixture'],
    body: Buffer.from('{"username":"doctor"}').toString('base64'),
    isBase64Encoded: true,
  })
  assert.equal(request.url, 'https://api.example.com/api/session?target=doctor')
  assert.equal(request.headers.get('cookie'), 'rounds_session=fixture')
  assert.equal(request.headers.get('sec-fetch-site'), 'same-origin')
  assert.deepEqual(await request.json(), { username: 'doctor' })
})

test('API Gateway v2 emits session cookies separately and encodes binary attachments', async () => {
  const data = Buffer.from([0, 25, 255])
  const response = new Response(data, { headers: { 'content-type': 'image/png' } })
  response.headers.append('set-cookie', 'first=fixture; HttpOnly; Secure')
  response.headers.append('set-cookie', 'second=fixture; HttpOnly; Secure')
  const event = await toHttpApi(response)
  assert.equal(event.statusCode, 200)
  assert.equal(event.headers['set-cookie'], undefined)
  assert.deepEqual(event.cookies, ['first=fixture; HttpOnly; Secure', 'second=fixture; HttpOnly; Secure'])
  assert.equal(event.isBase64Encoded, true)
  assert.deepEqual(Buffer.from(event.body, 'base64'), data)
})
