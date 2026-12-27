import assert from 'node:assert/strict'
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
