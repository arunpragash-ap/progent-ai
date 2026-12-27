import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createNvidiaExtractor} from './nvidia.mjs'

test('NVIDIA extraction sends a schema and inline image over the configured endpoint', async () => {
  const env = {IMAGE_EXTRACTION_PROVIDER:'nvidia', NVIDIA_API_KEY:'fixture-key', NVIDIA_VISION_MODEL:'fixture/model'}
  const observation = {fieldId:'ldl',value:'143',unit:'mg/dL',referenceRange:'',flag:'high'}
  const extract = createNvidiaExtractor(env,async (url,options) => {
    assert.equal(url.host,'integrate.api.nvidia.com')
    assert.equal(options.headers.Authorization,'Bearer fixture-key')
    const payload=JSON.parse(options.body)
    assert.equal(payload.model,'fixture/model')
    assert.equal(payload.response_format.type,'json_schema')
    assert.equal(payload.messages[1].content[1].image_url.url,'data:image/png;base64,YWJj')
    assert.match(payload.messages[0].content,/Do not interpret/)
    return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({observations:[observation]})}}]})
  })
  assert.deepEqual(await extract({bytes:Buffer.from('abc'),mime:'image/png',template:{label:'Lipid',fields:[]}}),
    {observations:[observation],provider:'nvidia:fixture/model'})
})

test('NVIDIA extraction stays inactive without configuration and rejects truncated model output', async () => {
  assert.equal(createNvidiaExtractor({IMAGE_EXTRACTION_PROVIDER:'nvidia'}),undefined)
  const extract=createNvidiaExtractor({IMAGE_EXTRACTION_PROVIDER:'nvidia',NVIDIA_API_KEY:'fixture-key'},
    async () => Response.json({choices:[{finish_reason:'length'}]}))
  await assert.rejects(extract({bytes:Buffer.from('abc'),mime:'image/png',template:{label:'Lipid',fields:[]}}),/incomplete/)
})
