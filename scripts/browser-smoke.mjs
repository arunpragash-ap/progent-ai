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
const recap = 'The fictional patient brought a home blood pressure log. No chest pain. Blood pressure today is 140 over 90. My assessment is hypertension follow-up. The plan is to review the log at the next visit. For today’s prescription, prescribe Demo medication A five milligrams oral once daily for fourteen days.'
const secondClip = 'The patient reports mild dizziness. Pulse today is 78. For today’s prescription, prescribe uh dem. Demo medication B ten milligrams oral once daily for fourteen days. The plan is to bring the home log. Follow up in four weeks.'
let base = process.env.ROUNDS_BROWSER_URL
let instance
let browser

async function startServer() {
  instance = spawn(process.execPath, ['server.mjs'], {
    env:{...process.env, HOST:'127.0.0.1', PORT:'0', DATA_DIR:directory, API_RATE_LIMIT:'100', API_BURST_LIMIT:'200'},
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
  let recordedClips = 0
  const handle = createApp({
    store,
    providers:{
      ...providers,
      transcribe({pcm}) {
        assert.ok(pcm.length >= 8_000 && pcm.length % 2 === 0, 'valid recorded PCM reached speech adapter')
        return {transcript:recordedClips++ === 0 ? recap : secondClip}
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
    await page.getByRole('button', {name:'Switch role',exact:true}).waitFor()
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

  const meera = (await call('/api/patients')).patients.find(item => item.name === 'Meera Rao')
  if (config.imageExtractionProvider === 'mock' && meera) {
    await page.getByRole('button', {name:/Meera Rao/}).click()
    const lipid = page.locator('.report-card').filter({has:page.getByRole('heading',{name:'Lipid profile',exact:true})})
    await lipid.getByRole('button',{name:'Edit',exact:true}).click()
    const ldl = page.getByRole('group',{name:'LDL cholesterol'}).getByLabel('Reported value')
    await ldl.fill('')
    await page.getByRole('button',{name:'Extract fields from image',exact:true}).click()
    await page.getByText('Mock extraction',{exact:true}).waitFor()
    assert.equal(await ldl.inputValue(),'143')
    assert.equal(await page.getByRole('button',{name:'Save report',exact:true}).isEnabled(),false)
    await page.getByRole('checkbox',{name:/checked the extracted results/}).check()
    assert.equal(await page.getByRole('button',{name:'Save report',exact:true}).isEnabled(),true)
    await page.getByRole('button',{name:'Cancel editing',exact:true}).click()
  }

  await changeRole('doctor')
  if (meera && (await call(`/api/patients/${meera.id}`)).attachments.some(item => item.fixture)) {
    await page.getByRole('button', {name:/Meera Rao/}).click()
    await page.getByRole('button', {name:'View report image'}).first().click()
    await page.waitForFunction(() => document.querySelector('dialog[open] img')?.naturalWidth > 0)
    if (process.env.ROUNDS_BROWSER_SCREENSHOT) {
      await page.screenshot({path:process.env.ROUNDS_BROWSER_SCREENSHOT.replace(/\.png$/i, '-image.png')})
    }
    await page.getByRole('button', {name:'Close',exact:true}).click()
    if (process.env.ROUNDS_BROWSER_SCREENSHOT) {
      if (config.autoHistorySummary) await page.getByRole('button',{name:/View source/}).first().waitFor()
      await page.evaluate(() => window.scrollTo({top:0,behavior:'instant'}))
      await page.screenshot({path:process.env.ROUNDS_BROWSER_SCREENSHOT.replace(/\.png$/i, '-demo.png')})
    }
  }
  await page.getByRole('button', {name:new RegExp(patientName)}).click()
  await page.getByText('4.1', {exact:false}).first().waitFor()
  const transcript = page.getByLabel('Current transcript')
  if (inProcess) {
    await page.getByRole('button',{name:'Use sample',exact:true}).click()
    const sampleMedication = page.getByLabel('Medication for item 1')
    await sampleMedication.waitFor()
    assert.equal(await sampleMedication.inputValue(),'Demo medication A')
    assert.equal(await page.getByLabel('Dose for item 1').inputValue(),'5 mg')
    assert.equal(await page.getByLabel('Route for item 1').inputValue(),'oral')
    assert.equal(await page.getByLabel('Frequency for item 1').inputValue(),'once daily')
    assert.equal(await page.getByLabel('Duration for item 1').inputValue(),'14 days')
    assert.equal(await page.getByLabel('Symptoms',{exact:true}).inputValue(),'The patient denies dizziness and chest pain.')
    await page.getByLabel('Note decision').selectOption('discard')
    await page.getByRole('button',{name:'Save review',exact:true}).click()
    await transcript.fill('Symptoms: No chest pain.')
    await page.getByRole('button',{name:'Draft note',exact:true}).click()
    await page.getByText('No prescription details were captured. Use Add medication to enter a row.',{exact:true}).waitFor()
    assert.equal(await page.getByRole('textbox',{name:'Medication for item 1'}).count(),0)
    await page.getByRole('button',{name:'Add medication',exact:true}).click()
    const manualMedication = page.getByRole('textbox',{name:'Medication for item 1'})
    assert.equal(await manualMedication.getAttribute('placeholder'),null)
    await manualMedication.fill('Fictional manual entry')
    assert.equal(await manualMedication.inputValue(),'Fictional manual entry')
    await page.getByLabel('Note decision').selectOption('discard')
    await page.getByRole('button',{name:'Save review',exact:true}).click()
    await transcript.fill('')
    await page.getByRole('button', {name:'Start recording',exact:true}).click()
    await page.getByRole('button', {name:/Stop recording.*0:01/}).click().catch(async error => {
      throw new Error(await page.locator('#scribe').innerText(), {cause:error})
    })
    await page.waitForFunction(expected => document.querySelector('#scribe textarea')?.value === expected, recap)
    const firstDose = page.getByLabel('Dose for item 1')
    await firstDose.fill('7 mg')
    await page.getByLabel('Plan',{exact:true}).fill('Review the log at the next fictional follow-up.')
    await page.getByRole('button',{name:'Add medication',exact:true}).click()
    await page.getByLabel('Medication for item 2').fill('Fictional manual entry')
    await page.getByLabel('Dose for item 2').fill('1 mg')
    await page.getByLabel('Route for item 2').fill('oral')
    await page.getByLabel('Frequency for item 2').fill('once daily')
    await transcript.fill(recap.replace('brought', 'reviewed'))
    await page.getByText('Original transcript', {exact:true}).waitFor()
    assert.equal(await page.getByRole('button',{name:'Save review',exact:true}).isEnabled(),false)
    await page.getByRole('button',{name:'Start recording',exact:true}).click()
    await page.getByRole('button',{name:/Stop recording.*0:01/}).click()
    const additionalMedication = page.getByLabel('Medication for item 3')
    await additionalMedication.waitFor()
    assert.equal(await additionalMedication.inputValue(),'Demo medication B')
    assert.equal(await page.getByLabel('Medication for item 2').inputValue(),'Fictional manual entry')
    assert.equal(await firstDose.inputValue(),'7 mg')
    assert.equal(await page.getByLabel('Plan',{exact:true}).inputValue(),'Review the log at the next fictional follow-up.\nThe plan is to bring the home log.')
    assert.equal(await transcript.inputValue(),`${recap.replace('brought','reviewed')}\n${secondClip}`)
  } else {
    await transcript.fill(recap)
    await page.getByRole('button', {name:'Draft note',exact:true}).click()
  }
  await page.getByLabel('Note decision').selectOption('approve')
  const reviewTitle = page.locator('#scribe').getByRole('heading',{name:'Review draft',exact:true})
  const reviewPosition = await reviewTitle.boundingBox()
  const transcriptPosition = await transcript.boundingBox()
  const historyPosition = await page.getByRole('heading',{name:'Patient history summary',exact:true}).boundingBox()
  assert.ok(reviewPosition.y >= transcriptPosition.y + transcriptPosition.height && reviewPosition.x < historyPosition.x)
  assert.ok(Math.abs(reviewPosition.x - transcriptPosition.x) < 8)
  const summary = page.locator('.patient-summary')
  const panelPosition = await summary.boundingBox()
  const scribePosition = await page.locator('#scribe').boundingBox()
  assert.ok(Math.abs(scribePosition.width / (scribePosition.width + panelPosition.width) - 0.6) < 0.01)
  const actionPosition = await summary.getByRole('button',{name:/^(refresh summary|generate summary|loading…)$/i}).boundingBox()
  assert.ok(actionPosition.x + actionPosition.width <= panelPosition.x + panelPosition.width)
  assert.ok(await page.locator('.edit-prescription-table').evaluate(table => table.parentElement.scrollWidth <= table.parentElement.clientWidth + 1))
  await page.setViewportSize({width:390,height:844})
  await page.waitForFunction(() => document.documentElement.scrollWidth <= window.innerWidth + 1)
  await page.locator('#scribe').getByRole('heading',{name:'Prescription draft',exact:true}).waitFor()
  await page.setViewportSize({width:1400,height:960})
  assert.match(await page.getByLabel('Symptoms',{exact:true}).inputValue(),/No chest pain/i)
  assert.match(await page.getByLabel('Findings',{exact:true}).inputValue(),/Blood pressure today is 140 over 90/i)
  if (inProcess) {
    assert.match(await page.getByLabel('Symptoms',{exact:true}).inputValue(),/mild dizziness/i)
    assert.match(await page.getByLabel('Findings',{exact:true}).inputValue(),/Pulse today is 78/i)
    assert.equal(await page.getByLabel('Follow-up',{exact:true}).inputValue(),'Follow up in four weeks.')
  }
  if (!inProcess) await page.getByLabel('Plan',{exact:true}).fill('Review the log at the next fictional follow-up.')
  assert.equal(await page.getByLabel('Medication for item 1').inputValue(),'Demo medication A')
  await page.getByLabel('Dose for item 1').fill('7 mg')
  await page.getByLabel('Prescription decision').selectOption('approve')
  if (process.env.ROUNDS_BROWSER_SCREENSHOT) {
    await page.screenshot({path:process.env.ROUNDS_BROWSER_SCREENSHOT.replace(/\.png$/i, '-review.png')})
  }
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
  await page.getByRole('button', {name:'See previous history',exact:true}).click()
  await page.locator('.timeline').getByText(/Review the log at the next fictional follow-up\./).waitFor()
  const after = await call(`/api/patients/${patient.id}`)
  assert.equal(after.prescriptions.find(item => item.medication === 'Demo medication A')?.dose, '7 mg')
  if (inProcess) assert.equal(after.prescriptions.length,3)
  await page.getByRole('heading', {name:'Measurement trends'}).waitFor()
  await page.getByRole('button', {name:'Open new visit',exact:true}).click()
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0,10)
  await page.getByLabel('Visit date').fill(tomorrow)
  await page.getByLabel('Visit reason').fill('Second browser follow-up')
  await page.getByRole('button', {name:'Open visit',exact:true}).click()
  await page.getByText('Last approved note',{exact:true}).waitFor()
  if (!config.autoHistorySummary) await page.getByRole('button', {name:'Generate summary',exact:true}).click()
  await page.getByRole('button', {name:/View source .*Approved visit note/}).first().click()
  await page.locator('.timeline').getByText(/Review the log at the next fictional follow-up\./).waitFor()
  if (process.env.ROUNDS_BROWSER_SCREENSHOT) {
    await page.screenshot({path:process.env.ROUNDS_BROWSER_SCREENSHOT, fullPage:true})
  }
  await page.setViewportSize({width:390,height:844})
  // The chart's ResizeObserver adjusts its SVG after the viewport change.
  await page.waitForFunction(() => document.documentElement.scrollWidth <= window.innerWidth + 1, undefined, {timeout:3000})
  await page.locator('#inline-visit-history').scrollIntoViewIfNeeded()
  await page.waitForFunction(() => {
    const heading = document.querySelector('.doctor-sticky h1')?.getBoundingClientRect()
    const record = document.querySelector('.doctor-sticky .voice-controls')?.getBoundingClientRect()
    return scrollY > 0 && heading?.top >= 0 && record?.bottom <= innerHeight
  })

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
    assert.equal(generation.details.rawTranscript, `${recap}\n${secondClip}`)
    assert.ok(generation.details.transcript.includes('reviewed'))
    assert.ok(generation.details.replacesDraftId)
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
