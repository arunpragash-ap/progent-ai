import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdtemp, readFile, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {extname, join, resolve, sep} from 'node:path'
import {chromium} from 'playwright'
import {createApp} from '../backend/app.mjs'
import {loadConfig} from '../backend/config.mjs'
import {createLocalAdapters} from '../backend/local.mjs'

const directory = await mkdtemp(join(tmpdir(), 'rounds-browser-'))
const inProcess = process.env.ROUNDS_IN_PROCESS === '1'
const recap = 'History: The fictional patient brought a home blood pressure log.\nAssessment: Hypertension follow-up.\nPlan: Review the log at the next visit.'
let base = process.env.ROUNDS_BROWSER_URL
let instance
let browser

async function startServer() {
  instance = spawn(process.execPath, ['server.mjs'], {
    env:{...process.env, HOST:'127.0.0.1', PORT:'0', DATA_DIR:directory},
    stdio:['ignore','pipe','inherit'],
  })
  return new Promise((resolveURL, reject) => {
    const timer = setTimeout(() => reject(new Error('Rounds did not start in 10 seconds.')), 10_000)
    instance.once('error', error => {clearTimeout(timer); reject(error)})
    instance.once('exit', code => {clearTimeout(timer); reject(new Error(`Rounds exited with ${code}.`))})
    instance.stdout.on('data', chunk => {
      const match = chunk.toString().match(/http:\/\/127\.0\.0\.1:\d+/)
      if (match) {clearTimeout(timer); resolveURL(match[0])}
    })
  })
}

async function routeInProcess(context) {
  const {store, providers} = await createLocalAdapters({dataDir:directory})
  const handle = createApp({
    store,
    providers:{
      ...providers,
      transcribe({pcm}) {
        assert.ok(pcm.length >= 8_000 && pcm.length % 2 === 0, 'valid recorded PCM reached speech adapter')
        return {transcript:recap}
      },
    },
    config:loadConfig({SPEECH_PROVIDER:'aws-transcribe'}),
  })
  const dist = resolve('dist')
  const types = new Map([['.js','application/javascript'], ['.css','text/css'], ['.html','text/html']])
  await context.route('http://localhost/**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/')) {
      const response = await handle(new Request(request.url(), {
        method:request.method(), headers:await request.allHeaders(), body:request.postDataBuffer() || undefined,
      }))
      await route.fulfill({status:response.status, headers:Object.fromEntries(response.headers), body:Buffer.from(await response.arrayBuffer())})
      return
    }
    const asset = resolve(dist, '.' + (extname(path) ? path : '/index.html'))
    if (!asset.startsWith(dist + sep)) {
      await route.fulfill({status:404})
      return
    }
    try {
      await route.fulfill({status:200, contentType:types.get(extname(asset)), body:await readFile(asset)})
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      await route.fulfill({status:404})
    }
  })
}

try {
  base ||= inProcess ? 'http://localhost' : await startServer()
  const args = inProcess ? ['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'] : []
  if (inProcess && process.platform === 'darwin') args.push('--single-process','--no-zygote')
  browser = await chromium.launch({args})
  const context = await browser.newContext({viewport:{width:1400,height:960}})
  if (inProcess) {
    await routeInProcess(context)
    await context.addInitScript(() => {
      // Playwright routes page fetches. Worklet loads use a separate network request.
      const addModule = AudioWorklet.prototype.addModule
      AudioWorklet.prototype.addModule = async function (url, options) {
        const source = await fetch(url)
        if (!source.ok) throw new Error('The built worklet asset is missing.')
        const objectURL = URL.createObjectURL(new Blob([await source.text()], {type:'text/javascript'}))
        try { return await addModule.call(this, objectURL, options) }
        finally { URL.revokeObjectURL(objectURL) }
      }
    })
  }
  const page = await context.newPage()
  page.setDefaultTimeout(process.env.ROUNDS_BROWSER_URL ? 30_000 : 8_000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))

  await page.goto(base)
  const config = await page.evaluate(async () => fetch('/api/config').then(response => response.json()))
  assert.equal(config.roles.length, 4)
  const signIn = page.getByRole('button', {name:/^sign in$/i})
  await signIn.waitFor()
  await page.getByRole('button', {name:/^admin\b/i}).click()
  assert.equal(await page.getByLabel(/username/i).inputValue(), config.roles.find(item => item.role === 'admin').username)
  await signIn.click()
  await page.getByRole('heading', {name:/patients/i}).first().waitFor()

  async function call(path, options) {
    return page.evaluate(async ({path, options}) => {
      const response = await fetch(path, options && {
        method:options.method || 'POST',
        headers:{'Content-Type':'application/json'},
        body:options.body ? JSON.stringify(options.body) : undefined,
      })
      const body = await response.json()
      if (!response.ok) throw new Error(`${response.status} ${body.error}`)
      return body
    }, {path,options})
  }

  async function changeRole(role) {
    const credentials = config.roles.find(item => item.role === role)
    await page.getByRole('button', {name:'Switch role',exact:true}).click()
    await page.getByRole('button', {name:new RegExp('^' + credentials.label + '\\b', 'i')}).click()
    await signIn.click()
  }

  const patientName = 'Rounds Browser Fixture'
  await page.getByRole('button', {name:/new patient|add patient|register patient/i}).first().click()
  await page.getByLabel('Full name').fill(patientName)
  await page.getByLabel('Date of birth').fill('1960-03-08')
  await page.getByRole('button', {name:'Register patient',exact:true}).click()
  await page.getByRole('button', {name:new RegExp(patientName)}).waitFor()
  const patient = (await call('/api/patients')).patients.find(item => item.name === patientName)
  assert.ok(patient?.id)
  await page.getByRole('button', {name:new RegExp(patientName)}).click()
  await page.getByLabel('Visit reason').fill('Browser smoke follow-up')
  await page.getByRole('button', {name:'Open visit',exact:true}).click()
  await page.getByText('Browser smoke follow-up', {exact:true}).first().waitFor()

  await changeRole('lab')
  await page.getByRole('button', {name:new RegExp(patientName)}).click()
  await page.getByLabel('Test or panel').selectOption('renal')
  const creatinine = page.getByRole('group', {name:'Serum creatinine'})
  await creatinine.getByLabel('Lab reference interval').fill('Fictional interval for mg/dL')
  await creatinine.getByLabel('Lab flag').selectOption('high')
  await creatinine.getByLabel('Unit').selectOption('µmol/L')
  assert.equal(await creatinine.getByLabel('Lab reference interval').inputValue(), '')
  assert.equal(await creatinine.getByLabel('Lab flag').inputValue(), 'unflagged')
  const observed = page.getByRole('group', {name:'Potassium'})
  await observed.getByLabel('Reported value').fill('4.1')
  await observed.getByLabel('Lab reference interval').fill('Fictional report interval')
  const fixtureImage = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/1XcAAAAASUVORK5CYII=', 'base64')
  await page.getByLabel(/Source report/i).setInputFiles({name:'fictional-report.png',mimeType:'image/png',buffer:fixtureImage})
  await page.getByRole('button', {name:'Save report',exact:true}).click()
  await page.getByText('4.1', {exact:false}).first().waitFor()
  const record = await call(`/api/patients/${patient.id}`)
  assert.equal(record.attachments.length, 1)

  await changeRole('doctor')
  await page.getByRole('button', {name:new RegExp(patientName)}).click()
  await page.getByText('4.1', {exact:false}).first().waitFor()
  const transcript = page.getByLabel('Current transcript')
  if (inProcess) {
    await page.getByRole('button', {name:'Start recording',exact:true}).click()
    await page.getByRole('button', {name:/Stop recording.*0:01/}).click().catch(async error => {
      throw new Error(await page.locator('#scribe').innerText(), {cause:error})
    })
    await page.getByText('Original transcript', {exact:true}).waitFor()
    assert.equal(await transcript.inputValue(), recap)
    await transcript.fill(recap.replace('brought', 'reviewed'))
  } else {
    await transcript.fill(recap)
  }
  await page.getByRole('button', {name:'Draft note',exact:true}).click()
  await page.getByLabel('Note decision').selectOption('approve')
  await page.locator('.review-form label').filter({hasText:/^Plan/}).locator('textarea').fill('Review the log at the next fictional follow-up.')
  await page.getByRole('button', {name:'Add item',exact:true}).click()
  await page.getByLabel('Prescription decision').selectOption('discard')
  await page.getByRole('button', {name:'Save review',exact:true}).click()
  await page.getByRole('heading', {name:'Approved on this visit'}).waitFor()
  const attachmentType = await page.evaluate(async id => {
    const response = await fetch('/api/attachments/' + id)
    return response.ok && response.headers.get('content-type')
  }, record.attachments[0].id)
  assert.equal(attachmentType, 'image/png')
  if (process.env.ROUNDS_BROWSER_SCREENSHOT) {
    await page.screenshot({path:process.env.ROUNDS_BROWSER_SCREENSHOT.replace(/\.png$/i, '-visit.png'), fullPage:true})
  }
  await page.getByRole('button', {name:'Full history',exact:true}).click()
  await page.locator('.timeline').getByText('Review the log at the next fictional follow-up.', {exact:true}).waitFor()
  const after = await call(`/api/patients/${patient.id}`)
  assert.equal(after.prescriptions.length, 0)
  await page.getByRole('heading', {name:'Measurement trends'}).waitFor()
  await page.getByRole('button', {name:'Open new visit',exact:true}).click()
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0,10)
  await page.getByLabel('Visit date').fill(tomorrow)
  await page.getByLabel('Visit reason').fill('Second browser follow-up')
  await page.getByRole('button', {name:'Open visit',exact:true}).click()
  await page.getByRole('heading', {name:'Last approved note',exact:true}).waitFor()
  await page.getByRole('button', {name:'Generate',exact:true}).click()
  await page.getByRole('button', {name:/View source/}).first().click()
  await page.locator('.timeline').getByText('Review the log at the next fictional follow-up.', {exact:true}).waitFor()
  if (process.env.ROUNDS_BROWSER_SCREENSHOT) {
    await page.screenshot({path:process.env.ROUNDS_BROWSER_SCREENSHOT, fullPage:true})
  }
  await page.setViewportSize({width:390,height:844})
  // The chart's ResizeObserver adjusts its SVG after the viewport change.
  await page.waitForFunction(() => document.documentElement.scrollWidth <= window.innerWidth + 1, undefined, {timeout:3000})

  await changeRole('developer')
  await page.getByRole('heading', {name:'Audit and model traces'}).waitFor()
  const audit = await call('/api/audit')
  assert.ok(audit.events.some(event => event.action.includes('draft')))
  assert.ok(audit.events.some(event => event.action.includes('report')))
  const generation = audit.events.find(event => event.action === 'draft.generated')
  if (process.env.ROUNDS_EXPECT_BEDROCK === '1') {
    assert.equal(generation?.details?.provider, 'bedrock', 'the deployed draft should use Bedrock')
  }
  if (inProcess) {
    assert.ok(audit.events.some(event => event.action === 'transcription.completed'))
    assert.equal(generation.details.rawTranscript, recap)
    assert.ok(generation.details.transcript.includes('reviewed'))
  }
  assert.deepEqual(errors, [])
  console.log('Browser smoke passed for all four roles, report upload, note review, next-visit briefing, and mobile layout.')
  if (inProcess) console.log('Browser microphone capture also passed with synthetic media and a mocked transcription provider.')
} finally {
  await browser?.close()
  if (instance && instance.exitCode == null) {
    const exited = once(instance, 'exit')
    instance.kill()
    await exited
  }
  await rm(directory, {recursive:true,force:true})
}
