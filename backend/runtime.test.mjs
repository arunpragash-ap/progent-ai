import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {test} from 'node:test'
import {createApiLimiter,createRuntime} from './runtime.mjs'

test('the container runtime preserves a workspace across processes with shared AWS storage', async () => {
  const records = new Map()
  const clients = {
    dynamo: {
      async get({TableName,Key}) {
        assert.equal(TableName, 'demo-workspaces')
        return {Item:records.get(Key.workspaceId.S)}
      },
      async put({TableName,Item}) {
        assert.equal(TableName, 'demo-workspaces')
        records.set(Item.workspaceId.S,Item)
      },
    },
  }
  const env = {
    STORAGE_PROVIDER:'aws',
    WORKSPACE_TABLE:'demo-workspaces',
    ATTACHMENT_BUCKET:'demo-attachments',
    SECURE_COOKIE:'true',
  }
  const first = await createRuntime({env,clients})
  const browser = {headers:{'Content-Type':'application/json'}}
  const result = await first(new Request('https://rounds.test/api/session', {
    ...browser, method:'POST', body:JSON.stringify({username:'doctor.demo',password:'rounds-demo'}),
  }))
  assert.equal(result.status,200)
  assert.match(result.headers.get('Set-Cookie'),/; Secure/)
  const session = result.headers.get('Set-Cookie').split(';')[0]

  const replacement = await createRuntime({env,clients})
  const list = await replacement(new Request('https://rounds.test/api/patients',{headers:{Cookie:session}}))
  assert.equal(list.status,200)
  assert.ok((await list.json()).patients.some(patient => patient.id === 'demo-meera'))
})

test('the AWS server refuses to start with missing durable storage configuration', async () => {
  await assert.rejects(createRuntime({env:{STORAGE_PROVIDER:'aws'}}),/ATTACHMENT_BUCKET/)
  await assert.rejects(createRuntime({env:{STORAGE_PROVIDER:'aws',ATTACHMENT_BUCKET:'demo'}}),/WORKSPACE_TABLE/)
})

test('the local preview can transcribe a fictional visit without AWS storage', async context => {
  const directory = await mkdtemp(join(tmpdir(), 'rounds-local-dictation-'))
  context.after(() => rm(directory, {recursive:true, force:true}))
  const handle = await createRuntime({
    env:{DATA_DIR:directory, SPEECH_PROVIDER:'aws-transcribe'},
    clients:{
      transcribe:{
        async stream(input) {
          assert.equal(input.LanguageCode,'en-IN')
          assert.equal(input.MediaSampleRateHertz,16_000)
          const result = {IsPartial:false, Alternatives:[{Transcript:'Fictional follow-up recap.'}]}
          return {TranscriptResultStream:[{TranscriptEvent:{Transcript:{Results:[result]}}}]}
        },
      },
    },
  })
  const headers = new Headers({'Content-Type':'application/json'})
  const login = await handle(new Request('http://localhost/api/session', {
    method:'POST', headers, body:JSON.stringify({username:'doctor.demo',password:'rounds-demo'}),
  }))
  assert.equal(login.status,200)
  headers.set('Cookie',login.headers.get('Set-Cookie').split(';')[0])
  const response = await handle(new Request('http://localhost/api/visits/demo-meera-current/transcribe', {
    method:'POST', headers, body:JSON.stringify({audioBase64:Buffer.alloc(640).toString('base64')}),
  }))
  assert.equal(response.status,200)
  assert.deepEqual(await response.json(),{transcript:'Fictional follow-up recap.'})
})

test('the always-on API limiter permits short bursts and refills at the configured rate', () => {
  let time = 0
  const allow = createApiLimiter({requestsPerSecond:2,burst:2,now:() => time})
  assert.deepEqual([allow(),allow(),allow()],[true,true,false])
  time = 499
  assert.equal(allow(),false)
  time = 500
  assert.deepEqual([allow(),allow()],[true,false])
  time = 10_000
  assert.deepEqual([allow(),allow(),allow()],[true,true,false])
})
