import assert from 'node:assert/strict'
import {mkdtemp, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import {createApp} from './app.mjs'
import {loadConfig} from './config.mjs'
import {createLocalAdapters} from './local.mjs'

const emptyNote = {history: '', symptoms: '', findings: '', assessment: '', plan: '', followUp: ''}
const prescription = {
  medication: 'Demo medication', dose: '25 mg', route: 'oral', frequency: 'daily',
  duration: '', instructions: '', source: 'Demo medication 25 mg oral daily.',
}

async function harness(t, options = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'rounds-api-test-'))
  t.after(() => rm(directory, {recursive: true, force: true}))
  const config = loadConfig({SEED_DEMO: 'false', ...options.env})
  const local = createLocalAdapters({dataDir: directory})
  const handle = createApp({store: local.store, providers: {...local.providers, ...options.providers}, config})

  function client() {
    let cookie = ''
    return {
      get cookie() { return cookie },
      async call(path, {method = 'GET', data, headers = {}} = {}) {
        const requestHeaders = new Headers(headers)
        if (cookie && !requestHeaders.has('cookie')) requestHeaders.set('Cookie', cookie)
        if (data !== undefined && !requestHeaders.has('Content-Type')) requestHeaders.set('Content-Type', 'application/json')
        const response = await handle(new Request(`http://local.test${path}`, {
          method, headers: requestHeaders,
          body: data === undefined ? undefined : JSON.stringify(data),
        }))
        const value = response.headers.get('Set-Cookie')
        if (value) cookie = value.split(';')[0]
        const type = response.headers.get('Content-Type')
        const payload = type?.includes('application/json') ? await response.json() : Buffer.from(await response.arrayBuffer())
        return {response, status: response.status, payload}
      },
      logIn(role) {
        const {username, password} = config.roles.find(entry => entry.role === role)
        return this.call('/api/session', {method: 'POST', data: {username, password}})
      },
    }
  }

  return {client, config, store: local.store, directory}
}

async function register(client, name = 'Demo Patient') {
  assert.equal((await client.logIn('admin')).status, 200)
  const patient = await client.call('/api/patients', {
    method: 'POST', data: {name, dateOfBirth: '1968-05-10', sex: 'female'},
  })
  assert.equal(patient.status, 201)
  const visit = await client.call(`/api/patients/${patient.payload.patient.id}/visits`, {
    method: 'POST', data: {date: '2026-12-26', reason: 'Documented demo follow-up'},
  })
  assert.equal(visit.status, 201)
  return {patient: patient.payload.patient, visit: visit.payload.visit}
}

const observation = {fieldId: 'ldl', value: '145', unit: 'mg/dL', referenceRange: '≤130 mg/dL (fictional)', flag: 'high'}
const lipid = {
  templateId: 'lipid', status: 'reported', collectedAt: '2026-12-24',
  reportedAt: '2026-12-25', observations: [observation],
}

test('session rotates on role changes and workspaces isolate patient IDs', async t => {
  const {client} = await harness(t, {env: {SECURE_COOKIE: 'true'}})
  const primary = client()
  const stranger = client()
  assert.equal((await primary.call('/api/patients')).status, 401)
  assert.equal((await primary.call('/api/audit')).status, 401)
  const {patient} = await register(primary)
  const adminCookie = primary.cookie
  const switched = await primary.logIn('lab')
  assert.equal(switched.status, 200)
  assert.match(switched.response.headers.get('set-cookie'), /HttpOnly; SameSite=Strict; Max-Age=\d+; Secure/)
  assert.notEqual(adminCookie, primary.cookie)
  assert.deepEqual((await primary.call('/api/session', {headers: {cookie: adminCookie}})).payload, {role: null})
  assert.equal((await primary.call('/api/patients')).payload.patients[0].id, patient.id)
  assert.equal((await stranger.logIn('doctor')).status, 200)
  assert.equal((await stranger.call(`/api/patients/${patient.id}`)).status, 404)
  assert.equal((await primary.call('/api/session', {method: 'DELETE'})).status, 200)
  assert.equal((await primary.call('/api/patients')).status, 401)
  assert.equal((await primary.logIn('doctor')).status, 200)
  assert.equal((await primary.call(`/api/patients/${patient.id}`)).status, 200)
})

test('browser writes enforce cross-site and content type checks', async t => {
  const {client} = await harness(t)
  const browser = client()
  assert.equal((await browser.call('/api/session', {
    method: 'POST', headers: {'Sec-Fetch-Site': 'cross-site'},
    data: {username: 'admin.demo', password: 'rounds-demo'},
  })).status, 403)
  assert.equal((await browser.call('/api/session', {
    method: 'POST', headers: {'Content-Type': 'text/plain'},
    data: {username: 'admin.demo', password: 'rounds-demo'},
  })).status, 415)
  assert.equal((await browser.call('/api/session', {
    method: 'POST', data: {username: 'admin.demo', password: 'wrong'},
  })).status, 401)
})

test('lab validates template fields, units and dates and can finalize a pending report', async t => {
  const {client} = await harness(t)
  const browser = client()
  const {patient, visit} = await register(browser)
  const path = `/api/visits/${visit.id}/reports`
  assert.equal((await browser.call(path, {method: 'POST', data: lipid})).status, 403)

  await browser.logIn('lab')
  let result = await browser.call(path, {method: 'POST', data: {...lipid, observations: [{...observation, unit: 'bpm'}]}})
  assert.equal(result.status, 400)
  result = await browser.call(path, {method: 'POST', data: {...lipid, reportedAt: '2026-02-31'}})
  assert.equal(result.status, 400)
  result = await browser.call(path, {method: 'POST', data: {...lipid, observations: [observation, observation]}})
  assert.equal(result.status, 400)
  result = await browser.call(path, {method: 'POST', data: {...lipid, observations: [{...observation, value: '-7'}]}})
  assert.equal(result.status, 400)
  result = await browser.call(path, {method: 'POST', data: {...lipid, status: 'pending', observations: [], reportedAt: ''}})
  assert.equal(result.status, 201)
  const pending = result.payload.report
  const invalidSwitch = await browser.call(path, {method: 'POST', data: {...lipid, templateId: 'renal',
    reportId: pending.id, observations: [{...observation, fieldId: 'creatinine'}]}})
  assert.equal(invalidSwitch.status, 404)
  result = await browser.call(path, {method: 'POST', data: {...lipid, reportId: pending.id}})
  assert.equal(result.status, 200)
  assert.equal(result.payload.report.id, pending.id)
  assert.deepEqual(result.payload.report.observations, [observation])

  await browser.logIn('doctor')
  const chart = await browser.call(`/api/patients/${patient.id}`)
  assert.equal(chart.payload.reports.length, 1)
  assert.equal(chart.payload.reports[0].status, 'reported')
  const brief = await browser.call(`/api/visits/${visit.id}/brief`, {method: 'POST'})
  assert.equal(brief.payload.items[0].sourceId, pending.id)
  assert.match(brief.payload.items[0].text, /145 mg\/dL/)
})

test('only one concurrent review wins and note can be approved without prescribing', async t => {
  const {client} = await harness(t)
  const browser = client()
  const {patient, visit} = await register(browser)
  await browser.logIn('doctor')
  const rawTranscript = 'History: Patient says that the home BP log is available.'
  const transcript = `${rawTranscript}\nPrescription: ${prescription.source}`
  const result = await browser.call(`/api/visits/${visit.id}/drafts`, {method: 'POST', data: {rawTranscript, transcript}})
  assert.equal(result.status, 201)
  const {draft} = result.payload
  assert.equal(draft.prescriptions[0].dose, '25 mg')
  const path = `/api/drafts/${draft.id}/review`
  const review = {noteDecision: 'approve', prescriptionDecision: 'discard',
    note: {...draft.note, plan: 'Reviewed and approved by the doctor.'}, prescriptions: []}
  const results = await Promise.all([
    browser.call(path, {method: 'POST', data: review}),
    browser.call(path, {method: 'POST', data: review}),
  ])
  assert.deepEqual(results.map(item => item.status).sort(), [200, 409])
  const chart = (await browser.call(`/api/patients/${patient.id}`)).payload
  assert.equal(chart.notes.length, 1)
  assert.equal(chart.notes[0].plan, review.note.plan)
  assert.equal(chart.prescriptions.length, 0)

  await browser.logIn('lab')
  const labChart = (await browser.call(`/api/patients/${patient.id}`)).payload
  assert.equal(labChart.notes.length, 0)
  assert.equal((await browser.call(path, {method: 'POST', data: review})).status, 403)

  await browser.logIn('developer')
  const events = (await browser.call('/api/audit')).payload.events
  assert.equal(events.filter(event => event.action === 'draft.reviewed').length, 1)
  const generator = events.find(event => event.action === 'draft.generated')
  assert.equal(generator.details.rawTranscript, rawTranscript)
  assert.equal(generator.details.transcript, transcript)
  assert.equal(events.find(event => event.action === 'draft.reviewed').details.noteAfter.plan, review.note.plan)
  assert.equal((await browser.call('/api/patients')).status, 403)
})

test('model medication fields require evidence at the exact word and dose boundary', async t => {
  const {client} = await harness(t, {
    providers: {
      draft: async () => ({
        note: {...emptyNote, assessment: 'Documented follow-up.'},
        prescriptions: [
          {...prescription, dose: '5 mg'},
          {...prescription, source: 'Old medication 25 mg oral daily.'},
        ],
        warnings: [], provider: 'bedrock-test',
      }),
    },
  })
  const browser = client()
  const {visit} = await register(browser)
  await browser.logIn('doctor')
  const {payload, status} = await browser.call(`/api/visits/${visit.id}/drafts`, {
    method: 'POST', data: {transcript: prescription.source},
  })
  assert.equal(status, 201)
  assert.equal(payload.draft.provider, 'bedrock-test')
  assert.equal(payload.draft.prescriptions[0].dose, '')
  assert.equal(payload.draft.prescriptions[0].medication, prescription.medication)
  assert.equal(payload.draft.prescriptions[1].medication, '')
  assert.equal(payload.draft.prescriptions[1].source, '')
  assert.ok(payload.draft.warnings.some(item => item.includes('dose')))

  const rejected = await browser.call(`/api/drafts/${payload.draft.id}/review`, {
    method: 'POST', data: {noteDecision: 'discard', prescriptionDecision: 'approve',
      prescriptions: payload.draft.prescriptions},
  })
  assert.equal(rejected.status, 400)
  const accepted = await browser.call(`/api/drafts/${payload.draft.id}/review`, {
    method: 'POST', data: {noteDecision: 'discard', prescriptionDecision: 'approve', prescriptions: [prescription]},
  })
  assert.equal(accepted.status, 200)
  assert.equal(accepted.payload.note, undefined)
  assert.equal(accepted.payload.prescriptions[0].dose, prescription.dose)
})

test('natural dictation separates symptoms and findings and captures two explicit orders', async t => {
  const {client} = await harness(t)
  const browser = client()
  const {visit} = await register(browser)
  await browser.logIn('doctor')
  const orders = 'For today’s prescription, prescribe Demo tablet A five milligrams by mouth once daily for thirty days and Demo tablet B twenty-five milligrams oral twice daily for fourteen days.'
  const transcript = [
    'The patient reports mild dizziness. No chest pain.',
    'Blood pressure today was one forty over ninety.',
    orders,
    'She previously took Demo tablet C. Do not restart it.',
    'Prescribe Demo tablet D, five or ten milligrams. The dose is unconfirmed.',
    'Prescribe Demo tablet E, five to ten milligrams by mouth daily.',
    'Prescribe Demo tablet F, five milligrams by mouth, not daily.',
    'Follow up in four weeks.',
  ].join(' ')
  const {status,payload} = await browser.call(`/api/visits/${visit.id}/drafts`, {method:'POST', data:{transcript}})
  assert.equal(status,201)
  const {note,prescriptions} = payload.draft
  assert.equal(note.symptoms,'The patient reports mild dizziness.\nNo chest pain.')
  assert.equal(note.findings,'Blood pressure today was one forty over ninety.')
  assert.equal(note.followUp,'Follow up in four weeks.')
  assert.match(note.history,/previously took Demo tablet C/)
  assert.deepEqual(prescriptions.map(({medication,dose,route,frequency,duration}) => [medication,dose,route,frequency,duration]), [
    ['Demo tablet A','5 mg','oral','once daily','30 days'],
    ['Demo tablet B','25 mg','oral','twice daily','14 days'],
    ['','','','',''],
    ['','','','',''],
    ['','','','',''],
  ])
  assert.equal(prescriptions[0].source,orders)
})

test('wording suggestions leave the draft unchanged and exclude unsupported or dose changes', async t => {
  const {client} = await harness(t,{providers:{
    async draft() {
      return {
        note:{...emptyNote,symptoms:'She reports dizzy nuss.'}, prescriptions:[], warnings:[], provider:'bedrock-test',
        corrections:[
          {source:'dizzy nuss',replacement:'dizziness'},
          {source:'five mg',replacement:'ten mg'},
          {source:'No chest pain',replacement:'Chest pain'},
          {source:'unseen text',replacement:'wording'},
        ],
      }
    },
  }})
  const browser = client()
  const {visit} = await register(browser)
  await browser.logIn('doctor')
  const transcript = 'She reports dizzy nuss. No chest pain. Prescribe Demo tablet five mg oral daily.'
  const {status,payload} = await browser.call(`/api/visits/${visit.id}/drafts`, {method:'POST', data:{transcript}})
  assert.equal(status,201)
  assert.deepEqual(payload.draft.corrections,[{source:'dizzy nuss',replacement:'dizziness'}])
  assert.equal(payload.draft.note.symptoms,'She reports dizzy nuss.')
  assert.equal(payload.draft.transcript,transcript)
  assert.equal(payload.draft.prescriptions[0].dose,'5 mg')
})

test('an unpunctuated spoken recap maps findings, symptoms, orders and follow-up', async t => {
  const {client} = await harness(t)
  const browser = client()
  const {visit} = await register(browser)
  await browser.logIn('doctor')
  const transcript = 'this is a follow up for hypertension blood pressure today is one forty over ninety no chest pain for today’s prescription prescribe Demo medication A five milligrams by mouth once daily for thirty days she previously took Demo medication B but it was stopped do not restart it follow up in four weeks'
  const {status,payload} = await browser.call(`/api/visits/${visit.id}/drafts`,{method:'POST',data:{transcript}})
  assert.equal(status,201)
  assert.equal(payload.draft.note.symptoms,'no chest pain')
  assert.equal(payload.draft.note.findings,'blood pressure today is one forty over ninety')
  assert.equal(payload.draft.note.followUp,'follow up in four weeks')
  assert.match(payload.draft.note.history,/previously took Demo medication B/)
  assert.deepEqual(payload.draft.prescriptions.map(item => [item.medication,item.dose,item.duration]),[['Demo medication A','5 mg','30 days']])
})

test('a prescription with an omitted dose retains the medication and spoken directions', async t => {
  const {client} = await harness(t)
  const browser = client()
  const {visit} = await register(browser)
  await browser.logIn('doctor')
  const transcript = 'For today’s prescription, prescribe Demo tablet A by mouth once daily for thirty days.'
  const {status,payload} = await browser.call(`/api/visits/${visit.id}/drafts`,{method:'POST',data:{transcript}})
  assert.equal(status,201)
  assert.deepEqual(payload.draft.prescriptions,[{
    medication:'Demo tablet A',dose:'',route:'oral',frequency:'once daily',duration:'30 days',instructions:'',source:transcript,
  }])
})

test('the recorded recap maps clear orders despite fillers and a restarted name', async t => {
  const {client} = await harness(t)
  const browser = client()
  const {visit} = await register(browser)
  await browser.logIn('doctor')
  const transcript = [
    'I Yes Uh, this is, um, scheduled uh hypertension, uh, follow up, uh, the patient bought her a home blood pressure log. She previously took atenolol, but it was stopped. The patient reports mild dizziness when standing and an occasional late in the evening, she denies. Chest pain? And shortness of breath and fainting clinical blood pressure today is 140/90 plus today is 78',
    "My assessment is hypertension follow-up with the elevated clinical blood pressure. The plan is to review your seven-day home blood pressure log. And the pending lab report, today's prescription, uh, prescribed amlodipine 5 mg by mouth once daily for 30 days, for today's prescription, prescribe uh lor. Losartan 25 mg by mouth, once daily for 30 days. Do not rest all a thinner. No.",
  ].join('\n')
  const {status,payload} = await browser.call(`/api/visits/${visit.id}/drafts`,{method:'POST',data:{transcript}})
  assert.equal(status,201)
  const {note,prescriptions,warnings,rawTranscript} = payload.draft
  assert.deepEqual(prescriptions.map(item => [item.medication.toLowerCase(),item.dose,item.route,item.frequency,item.duration]),[
    ['amlodipine','5 mg','oral','once daily','30 days'],
    ['losartan','25 mg','oral','once daily','30 days'],
  ])
  assert.match(prescriptions[1].source,/prescribe uh lor\. Losartan 25 mg/)
  assert.match(note.symptoms,/she denies\.\nChest pain\?/)
  assert.match(note.findings,/140\/90 plus today is 78/)
  assert.match(note.assessment,/hypertension follow-up with the elevated/)
  assert.match(note.plan,/pending lab report/)
  assert.equal(note.followUp,'')
  assert.ok(warnings.some(warning => warning.includes('symptom wording')))
  assert.equal(rawTranscript,transcript)
})

test('a refreshed same-visit draft replaces its pending version atomically', async t => {
  const {client} = await harness(t)
  const browser = client()
  const {visit} = await register(browser)
  const {visit:otherVisit} = await register(browser,'Other fictional patient')
  await browser.logIn('doctor')
  const path = `/api/visits/${visit.id}/drafts`
  const original = (await browser.call(path,{method:'POST',data:{transcript:'Symptoms: No chest pain.'}})).payload.draft
  const data = {transcript:'Symptoms: No chest pain.\nFindings: Pulse was recorded.',replacesDraftId:original.id}
  const foreign = await browser.call(`/api/visits/${otherVisit.id}/drafts`,{method:'POST',data})
  assert.equal(foreign.status,404)
  const replacements = await Promise.all([browser.call(path,{method:'POST',data}),browser.call(path,{method:'POST',data})])
  assert.deepEqual(replacements.map(result => result.status).sort(),[201,409])
  const next = replacements.find(result => result.status === 201).payload.draft
  const review = {noteDecision:'approve',prescriptionDecision:'discard',note:next.note,prescriptions:[]}
  const oldReview = await browser.call(`/api/drafts/${original.id}/review`,{method:'POST',data:review})
  const newReview = await browser.call(`/api/drafts/${next.id}/review`,{method:'POST',data:review})
  assert.equal(oldReview.status,409)
  assert.equal(newReview.status,200)
  assert.equal(newReview.payload.note.findings,'Pulse was recorded.')
})

test('an explicit spoken dose can fill an incomplete model row using its transcript source', async t => {
  const source = 'Demo tablet five milligrams by mouth once daily.'
  const {client} = await harness(t,{providers:{
    async draft() {
      return {
        note:emptyNote, warnings:[], provider:'bedrock-test',
        prescriptions:[{medication:'Demo tablet', dose:'5 mg', route:'oral', frequency:'once daily', source}],
      }
    },
  }})
  const browser = client()
  const {visit} = await register(browser)
  await browser.logIn('doctor')
  const transcript = `Prescribe ${source}`
  const {status,payload} = await browser.call(`/api/visits/${visit.id}/drafts`, {method:'POST', data:{transcript}})
  assert.equal(status,201)
  assert.deepEqual(payload.draft.prescriptions[0], {
    medication:'Demo tablet', dose:'5 mg', route:'oral', frequency:'once daily', duration:'', instructions:'', source:transcript,
  })
})

test('failed model or foreign briefing source falls back to the correct visit context', async t => {
  const {client} = await harness(t, {
    providers: {
      async draft() { throw new Error('Simulated upstream failure') },
      async brief() { return {provider: 'bedrock-test', items: [{text: 'Wrong chart', sourceId: 'foreign'}]} },
    },
  })
  const browser = client()
  const {visit} = await register(browser)
  await browser.logIn('lab')
  await browser.call(`/api/visits/${visit.id}/reports`, {method: 'POST', data: lipid})
  await browser.logIn('doctor')
  const brief = await browser.call(`/api/visits/${visit.id}/brief`, {method: 'POST'})
  assert.equal(brief.payload.provider, 'source records')
  assert.match(brief.payload.items[0].text, /145 mg\/dL/)
  const draft = await browser.call(`/api/visits/${visit.id}/drafts`, {method: 'POST', data: {transcript: 'History: Fictional recap.'}})
  assert.equal(draft.payload.draft.provider, 'local formatting')
  assert.equal(draft.payload.draft.note.history, 'Fictional recap.')
  assert.match(draft.payload.draft.warnings[0], /Model response was unavailable/)
})

test('uploads are scoped by workspace and visit and local storage returns file bytes', async t => {
  const {client} = await harness(t)
  const browser = client()
  const stranger = client()
  const {patient, visit} = await register(browser)
  const next = await browser.call(`/api/patients/${patient.id}/visits`, {
    method: 'POST', data: {date: '2027-01-09', reason: 'Next synthetic consultation'},
  })
  await browser.logIn('lab')
  const path = `/api/visits/${visit.id}/attachments`
  const content = Buffer.from('%PDF-1.7\n% synthetic report fixture\n')
  const base64 = content.toString('base64')
  const invalid = await browser.call(path, {method: 'POST', data: {name: 'fictional.png', mime: 'image/png', base64}})
  assert.equal(invalid.status, 400)
  const upload = await browser.call(path, {method: 'POST', data: {name: 'fictional.pdf', mime: 'application/pdf', base64}})
  assert.equal(upload.status, 201)
  const {attachment} = upload.payload
  assert.equal(attachment.key, undefined)
  const mismatch = await browser.call(`/api/visits/${next.payload.visit.id}/reports`, {
    method: 'POST', data: {...lipid, attachmentId: attachment.id},
  })
  assert.equal(mismatch.status, 400)
  const attached = await browser.call(`/api/visits/${visit.id}/reports`, {
    method: 'POST', data: {...lipid, attachmentId: attachment.id},
  })
  assert.equal(attached.status, 201)
  await stranger.logIn('doctor')
  assert.equal((await stranger.call(`/api/attachments/${attachment.id}`)).status, 404)
  await browser.logIn('doctor')
  const download = await browser.call(`/api/attachments/${attachment.id}`)
  assert.equal(download.status, 200)
  assert.deepEqual(download.payload, content)
})

test('brief rankings can use only unique source IDs and always display the stored facts', async t => {
  let calls = 0
  const {client} = await harness(t, {
    providers: {
      async brief({context}) {
        const [first, second] = context
        calls++
        if (calls === 1) return {provider: 'bedrock-test', items: [
          {sourceId: second.sourceId, text: 'Lipid profile: LDL cholesterol: 999 mg/dL.'},
          {sourceId: first.sourceId},
        ]}
        return {provider: 'bedrock-test', items: [
          {sourceId: first.sourceId}, {sourceId: first.sourceId},
        ]}
      },
    },
  })
  const browser = client()
  const {visit} = await register(browser)
  await browser.logIn('lab')
  const result = await browser.call(`/api/visits/${visit.id}/reports`, {method: 'POST', data: lipid})
  const pending = await browser.call(`/api/visits/${visit.id}/reports`, {method: 'POST', data: {
    templateId: 'renal', status: 'pending', observations: [],
  }})
  await browser.logIn('doctor')
  const path = `/api/visits/${visit.id}/brief`
  const ranked = await browser.call(path, {method: 'POST'})
  assert.equal(ranked.payload.provider, 'bedrock-test')
  assert.deepEqual(ranked.payload.items.map(item => item.sourceId), [result.payload.report.id, pending.payload.report.id])
  assert.match(ranked.payload.items[0].text, /145 mg\/dL/)
  assert.match(ranked.payload.items[1].text, /pending/)
  assert.doesNotMatch(JSON.stringify(ranked.payload), /999 mg\/dL/)

  const duplicate = await browser.call(path, {method: 'POST'})
  assert.equal(duplicate.payload.provider, 'source records')
  assert.deepEqual(duplicate.payload.items.map(item => item.sourceId), [pending.payload.report.id, result.payload.report.id])
})

test('model note fields retain only exact current-transcript excerpts', async t => {
  const {client} = await harness(t, {
    providers: {
      async draft() {
        return {
          provider: 'bedrock-test', prescriptions: [], warnings: [],
          note: {
            history: 'Home log reviewed.',
            findings: 'Standing BP measured.\nSeated BP measured.',
            assessment: 'Cardiology diagnosis carried forward.',
            plan: 'Review the log.\nOld plan copied from history.',
            followUp: 'Recheck BP 150',
          },
        }
      },
    },
  })
  const browser = client()
  const {visit} = await register(browser)
  await browser.logIn('doctor')
  const {payload, status} = await browser.call(`/api/visits/${visit.id}/drafts`, {
    method: 'POST', data: {transcript: 'History: Home log reviewed.\nFindings: Standing BP measured.\nSeated BP measured.\nPlan: Review the log.\nRecheck BP 150/90.'},
  })
  assert.equal(status, 201)
  assert.deepEqual(payload.draft.note, {
    ...emptyNote, history: 'Home log reviewed.', findings: 'Standing BP measured.\nSeated BP measured.',
  })
  assert.ok(payload.draft.warnings.some(item => item.includes('Verify assessment')))
  assert.ok(payload.draft.warnings.some(item => item.includes('Verify plan')))
  assert.ok(payload.draft.warnings.some(item => item.includes('Verify follow-up')))
})

test('seeded report images are previewable by doctor and mock extraction stays scoped to the visit', async t => {
  const {client} = await harness(t, {env:{SEED_DEMO:'true'}})
  const browser = client()
  await browser.logIn('doctor')
  const detail = (await browser.call('/api/patients/demo-meera')).payload
  const lipidImage = detail.attachments.find(item => item.fixture === 'lipid')
  assert.equal(detail.reports.find(item => item.templateId === 'lipid').attachmentId, lipidImage.id)
  const image = await browser.call(`/api/attachments/${lipidImage.id}?inline=1`)
  assert.equal(image.status, 200)
  assert.match(image.response.headers.get('content-disposition'), /^inline;/)
  assert.equal(image.payload.subarray(1, 4).toString(), 'PNG')
  const wrongVisit = '/api/visits/demo-arjun-current/extract-report'
  const correctVisit = '/api/visits/demo-meera-current/extract-report'
  const data = {templateId:'lipid', attachmentId:lipidImage.id}
  assert.equal((await browser.call(correctVisit,{method:'POST',data})).status,403)
  await browser.logIn('lab')
  assert.equal((await browser.call(wrongVisit,{method:'POST',data})).status,400)
  const suggest = await browser.call(correctVisit,{method:'POST',data})
  assert.equal(suggest.status,200)
  assert.equal(suggest.payload.provider,'mock fixture')
  assert.equal(suggest.payload.observations.find(item => item.fieldId === 'ldl').value,'143')
  const existing = detail.reports.find(item => item.templateId === 'lipid')
  const updated = await browser.call('/api/visits/demo-meera-current/reports',{method:'POST',data:{...existing,reportId:existing.id,observations:[observation]}})
  assert.equal(updated.status,200)
  assert.equal((await browser.call(`/api/attachments/${lipidImage.id}?inline=1`)).status,200)
  const fromOriginal = await browser.call(correctVisit,{method:'POST',data})
  assert.equal(fromOriginal.payload.observations.find(item => item.fieldId === 'ldl').value,'143')
})

test('live extraction accepts only valid template rows and never saves observations', async t => {
  const {client} = await harness(t,{
    env:{IMAGE_EXTRACTION_PROVIDER:'nvidia'},
    providers:{extractReport:async ({template}) => {
      assert.equal(template.id,'lipid')
      return {provider:'nvidia:test',observations:[observation,{...observation,fieldId:'potassium'},{...observation,fieldId:'hdl',unit:'mmHg'}]}
    }},
  })
  const browser=client()
  const {visit,patient}=await register(browser)
  await browser.logIn('lab')
  const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/1XcAAAAASUVORK5CYII=','base64')
  const result=await browser.call(`/api/visits/${visit.id}/extract-report`,{
    method:'POST',data:{templateId:'lipid',mime:'image/png',base64:bytes.toString('base64')},
  })
  assert.equal(result.status,200)
  assert.deepEqual(result.payload.observations,[observation])
  assert.equal((await browser.call(`/api/patients/${patient.id}`)).payload.reports.length,0)
})
