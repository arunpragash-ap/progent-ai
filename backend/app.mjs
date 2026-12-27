import {randomUUID} from 'node:crypto'
import {loadConfig} from './config.mjs'
import {localDraft,noteFields} from './dictation.mjs'
import {seedWorkspace} from './seed.mjs'
import {mockReportAttachments, mockReportBytes, mockReportObservations} from './mock-reports.mjs'

const cookieName = 'rounds_session'
const clinicalRoles = ['doctor']
const visitRoles = ['admin', 'doctor']
const patientReaders = ['admin', 'doctor', 'lab']
const labRoles = ['lab']
const prescriptionFields = ['medication', 'dose', 'route', 'frequency', 'duration', 'instructions', 'source']
const suggestionPhrase = /^[\p{L}]+(?:[ -][\p{L}]+){0,5}$/u
const protectedSuggestionWords = /\b(?:no|not|deny|denies|denied|without|never|none|possible|possibly|maybe|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|mg|mcg|ml|daily|weekly|monthly|once|twice|oral|days?|weeks?|months?|positive|negative)\b/i
const flags = ['normal', 'high', 'low', 'critical', 'unflagged']
const timestamp = () => new Date().toISOString()

class RequestError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function fail(status, message) {
  throw new RequestError(status, message)
}

function json(value, status = 200, headers = {}) {
  return Response.json(value, {
    status,
    headers: {'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers},
  })
}

function ensureObject(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) fail(400, 'Expected an object.')
  return value
}

function string(value, max, label, required = false) {
  if (value == null && !required) return ''
  if (typeof value !== 'string' || value.length > max) fail(400, `${label} must be text up to ${max} characters.`)
  const text = value.toWellFormed().trim()
  if (!text && required) fail(400, `${label} is required.`)
  return text
}

async function body(request, maxBytes = 48_000) {
  if (!request.headers.get('Content-Type')?.match(/^application\/json(?:\s*;|$)/i)) {
    fail(415, 'Use application/json.')
  }
  if (Number(request.headers.get('content-length')) > maxBytes) fail(413, 'Request is too large.')
  const reader = request.body?.getReader()
  if (!reader) fail(400, 'A JSON body is required.')
  const chunks = []
  let length = 0
  try {
    while (true) {
      const {done, value} = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > maxBytes) {
        await reader.cancel()
        fail(413, 'Request is too large.')
      }
      chunks.push(value)
    }
    return ensureObject(JSON.parse(Buffer.concat(chunks).toString('utf8')))
  } catch (error) {
    if (error instanceof RequestError) throw error
    fail(400, 'Invalid JSON body.')
  }
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(value)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

function dateOnly(value, label) {
  if (typeof value !== 'string' || !validDate(value)) fail(400, `${label} must be a valid date.`)
  return value
}

function optionalDate(value, label) {
  if (value == null || value === '') return ''
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:[0-5]\d)$/.test(value)) {
    const parsed = new Date(value)
    if (validDate(value.slice(0, 10)) && Number.isFinite(parsed.getTime())) return parsed.toISOString()
  }
  return dateOnly(value, label)
}

function lookup(records, id, label) {
  const item = records.find(record => record.id === id)
  if (!item) fail(404, `${label} could not be found.`)
  return item
}

function optionalId(value, label) {
  if (value == null || value === '') return undefined
  if (typeof value !== 'string' || !/^[a-z\d][a-z\d-]{0,79}$/i.test(value)) fail(400, `Invalid ${label}.`)
  return value
}

function pendingVisitDraft(state, draftId, visitId) {
  const draft = state.drafts.find(item => item.id === draftId && item.visitId === visitId)
  if (!draft) fail(404, 'Draft could not be found for this visit.')
  if (draft.status !== 'pending') fail(409, 'This draft has already been reviewed or replaced.')
  return draft
}

function audit(state, role, action, details, target = {}) {
  state.events.unshift({
    id: randomUUID(), at: timestamp(), role, action,
    patientId: target.patientId, visitId: target.visitId, details,
  })
}

function refToken(request) {
  const token = request.headers.get('cookie')?.split(';').map(item => item.trim())
    .find(item => item.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1)
  const match = token?.match(/^([a-f0-9-]{36})\.([a-f0-9-]{36})$/)
  if (match) return {workspaceId: match[1], sessionId: match[2]}
  return null
}

function sessionCookie(id, token, config) {
  return `${cookieName}=${id}.${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${config.workspaceTtl}${config.secureCookie ? '; Secure' : ''}`
}

function validSession(state, token) {
  return state?.session?.token === token && state.session.expiresAt > Date.now()
}

function sessionRecord(role, config) {
  return {token: randomUUID(), role, expiresAt: Date.now() + config.workspaceTtl * 1000}
}

function patientPayload(input, enforcePast = true) {
  const name = string(input.name, 120, 'Patient name', true)
  const dateOfBirth = dateOnly(input.dateOfBirth, 'Date of birth')
  if (enforcePast && dateOfBirth > timestamp().slice(0, 10)) fail(400, 'Date of birth cannot be in the future.')
  const sex = string(input.sex, 20, 'Sex', true)
  if (!['female', 'male', 'other', 'unknown', 'unspecified'].includes(sex)) fail(400, 'Unsupported sex value.')
  return {name, dateOfBirth, sex}
}

function reportPayload(input, template) {
  const status = input.status
  if (!['pending', 'reported'].includes(status)) fail(400, 'Report status must be pending or reported.')
  if (!Array.isArray(input.observations) || input.observations.length > template.fields.length) {
    fail(400, 'Observations must fit the selected report template.')
  }
  const collectedAt = optionalDate(input.collectedAt, 'Collection date')
  const reportedAt = optionalDate(input.reportedAt, 'Report date')
  if (collectedAt && reportedAt && reportedAt.slice(0, 10) < collectedAt.slice(0, 10)) {
    fail(400, 'Report date cannot precede the collection date.')
  }
  if (status === 'reported' && !reportedAt) fail(400, 'A report date is required for a reported result.')
  const used = new Set()
  const observations = input.observations.map(raw => {
    const item = ensureObject(raw)
    const field = template.fields.find(candidate => candidate.id === item.fieldId)
    if (!field || used.has(field.id)) fail(400, 'Unknown or duplicate report field.')
    used.add(field.id)
    const rawValue = field.type !== 'text' && Number.isFinite(item.value) ? String(item.value) : item.value
    const value = string(rawValue, field.type === 'text' ? 1_000 : 80, field.label, true)
    const unit = string(item.unit, 40, 'Unit')
    const referenceRange = string(item.referenceRange, 140, 'Reference range')
    const flag = item.flag || 'unflagged'
    if (!flags.includes(flag)) fail(400, 'Choose a report flag from the list.')
    if (field.type === 'text') {
      if (unit && !field.units.includes(unit)) fail(400, `Invalid unit for ${field.label}.`)
    } else {
      if (!field.units.includes(unit)) fail(400, `Invalid unit for ${field.label}.`)
      const match = value.match(/^(?:<=|>=|<|>|≤|≥)??\s*(\d+(?:\.\d+)?|\.\d+)$/)
      const magnitude = match && Number(match[1])
      const max = field.maximum ?? field.max ?? (field.id === 'lvef' ? 100 : Infinity)
      const min = field.minimum ?? field.min ?? 0
      if (!match || !Number.isFinite(magnitude) || magnitude < min || magnitude > max) {
        fail(400, `${field.label} must be a valid nonnegative measurement in the supported format.`)
      }
    }
    return {fieldId: field.id, value, unit, referenceRange, flag}
  })
  if (status === 'reported') {
    if (!observations.length) fail(400, 'Enter at least one measurement.')
    const missing = template.fields.find(field => field.required && !used.has(field.id))
    if (missing) fail(400, `${missing.label} is required for this report.`)
  }
  const attachmentId = optionalId(input.attachmentId, 'attachment ID')
  return {status, collectedAt, reportedAt, observations, attachmentId}
}

function rawBytes(input, limit, label) {
  if (typeof input !== 'string' || !input) fail(400, `${label} is required.`)
  if (input.length > Math.ceil(limit / 3) * 4) fail(413, `${label} is too large.`)
  if (input.length % 4 || !/^[A-Za-z\d+/]+={0,2}$/.test(input)) fail(400, `Invalid ${label} encoding.`)
  const bytes = Buffer.from(input, 'base64')
  if (!bytes.length || bytes.length > limit || bytes.toString('base64') !== input) fail(400, `Invalid ${label} data.`)
  return bytes
}

function validAttachment(bytes, mime) {
  if (mime === 'application/pdf') return bytes.subarray(0, 5).toString() === '%PDF-'
  if (mime === 'image/jpeg') return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
  if (mime === 'image/png') return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  if (mime === 'image/webp') return bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP'
  return false
}

const formatDate = value => value.slice(0, 10)
const recency = (first, second) => second.date.localeCompare(first.date) || second.createdAt.localeCompare(first.createdAt)

function reportContext(report) {
  const summary = report.observations.map(item => `${item.fieldId}: ${item.value} ${item.unit}${item.flag === 'unflagged' ? '' : ` (${item.flag})`}`).join(', ')
  const date = formatDate(report.reportedAt || report.collectedAt || report.createdAt)
  return {
    sourceId: report.id, kind: 'report', date, label: report.label, visitId: report.visitId,
    text: `${report.label}: ${report.status === 'pending' ? 'pending' : summary}.`,
  }
}

function retrieveContext(state, visit, templates) {
  const otherVisits = new Set(state.visits.filter(item => item.patientId === visit.patientId &&
    item.id !== visit.id && item.date <= visit.date &&
    (item.date < visit.date || item.createdAt <= visit.createdAt)).map(item => item.id))
  const priorNotes = state.notes.filter(item => item.patientId === visit.patientId && otherVisits.has(item.visitId)).sort(recency)
  const previousPrescriptions = state.prescriptions.filter(item => item.patientId === visit.patientId && otherVisits.has(item.visitId)).sort(recency)
  const lastPrescriptionVisit = previousPrescriptions[0]?.visitId
  const reports = state.reports.filter(report => report.patientId === visit.patientId)
  const current = reports.filter(report => report.visitId === visit.id)
    .sort((a, b) => Number(b.status === 'pending') - Number(a.status === 'pending') || b.updatedAt.localeCompare(a.updatedAt))
  const prior = reports.filter(report => otherVisits.has(report.visitId))
    .sort((a, b) => (b.collectedAt || b.createdAt).localeCompare(a.collectedAt || a.createdAt))
  const labelObservation = report => {
    const template = templates.find(candidate => candidate.id === report.templateId)
    return {...report, observations: report.observations.map(item => ({
      ...item,
      fieldId: (template?.version === report.templateVersion
        ? template.fields.find(field => field.id === item.fieldId)?.label : undefined) ?? item.fieldId,
    }))}
  }
  return [
    ...priorNotes.slice(0, 2).map(note => ({
      sourceId: note.id, kind:'approved note', label:'Approved visit note', date:note.date, visitId:note.visitId,
      text: [note.assessment, note.history, note.symptoms, note.findings, note.plan, note.followUp].filter(Boolean).join(' ').slice(0, 850) || 'Prior approved note is available.',
    })),
    ...previousPrescriptions.filter(item => item.visitId === lastPrescriptionVisit).slice(0, 2).map(item => ({
      sourceId:item.id, kind:'prescription', label:'Approved prescription', date:item.date, visitId:item.visitId,
      text: [item.medication, item.dose, item.route, item.frequency, item.duration].filter(Boolean).join(' · '),
    })),
    ...current.slice(0, 4).map(labelObservation).map(reportContext),
    ...prior.slice(0, 2).map(labelObservation).map(reportContext),
  ]
}

function validateNote(value) {
  const input = ensureObject(value)
  return Object.fromEntries(noteFields.map(field => [field, string(input[field], 1_600, field)]))
}

function validatePrescription(value) {
  const input = ensureObject(value)
  return Object.fromEntries(prescriptionFields.map(field => [
    field, string(input[field], field === 'instructions' || field === 'source' ? 800 : 140, field),
  ]))
}

function validatePrescriptions(values) {
  if (!Array.isArray(values) || values.length > 12) fail(400, 'Up to 12 prescription rows are allowed.')
  return values.map(validatePrescription)
}

function normalizeEvidence(value) {
  return value.normalize('NFKC').toLocaleLowerCase('en-IN').replace(/\s+/g, ' ').trim()
}

function includesExcerpt(source, phrase) {
  if (!phrase) return false
  for (let at = source.indexOf(phrase); at >= 0; at = source.indexOf(phrase, at + 1)) {
    const before = source[at - 1] ?? ''
    const end = at + phrase.length
    const after = source[end] ?? ''
    const startsInsideNumber = /^\d/.test(phrase) && /[.,+\-/]/.test(before)
    const endsInsideNumber = /\d$/.test(phrase) && /[.,/]/.test(after) && /\d/.test(source[end + 1] ?? '')
    const startsInsideWord = /^[\p{L}\p{N}]/u.test(phrase) && /[\p{L}\p{N}]/u.test(before)
    const endsInsideWord = /[\p{L}\p{N}]$/u.test(phrase) && /[\p{L}\p{N}]/u.test(after)
    if (!startsInsideNumber && !endsInsideNumber && !startsInsideWord && !endsInsideWord) return true
  }
  return false
}

function sameEvidence(transcript, candidate) {
  return includesExcerpt(normalizeEvidence(transcript), normalizeEvidence(candidate))
}

function verifiedDraft(generated, transcript) {
  const note = validateNote(generated.note)
  const warnings = []
  for (const field of noteFields) {
    const value = note[field]
    if (!value || includesExcerpt(transcript, value)) continue
    const excerpts = value.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
    if (excerpts.every(excerpt => includesExcerpt(transcript, excerpt))) continue
    note[field] = ''
    const label = field === 'followUp' ? 'follow-up' : field
    warnings.push(`Verify ${label}. The draft text was not found in the current transcript.`)
  }

  const prescriptions = validatePrescriptions(generated.prescriptions).map(item => {
    const source = sameEvidence(transcript, item.source) ? item.source : ''
    return Object.fromEntries(prescriptionFields.map(field => {
      if (field === 'source') return [field, source]
      if (item[field] && !sameEvidence(source, item[field])) {
        warnings.push(`The transcript does not support the suggested ${field}.`)
        return [field, '']
      }
      return [field, item[field]]
    }))
  })
  const corrections = []
  for (const candidate of Array.isArray(generated.corrections) ? generated.corrections.slice(0, 8) : []) {
    const {source, replacement} = candidate ?? {}
    if (typeof source !== 'string' || typeof replacement !== 'string' || source.length > 80 || replacement.length > 80 ||
        source === replacement || !suggestionPhrase.test(source) || !suggestionPhrase.test(replacement) ||
        protectedSuggestionWords.test(source) || protectedSuggestionWords.test(replacement) || !includesExcerpt(transcript, source) ||
        transcript.indexOf(source) !== transcript.lastIndexOf(source) || corrections.some(item => item.source === source)) continue
    corrections.push({source, replacement})
  }
  return {
    note, prescriptions, corrections,
    warnings: [...new Set([
      ...warnings,
      ...(Array.isArray(generated.warnings) ? generated.warnings.slice(0, 12)
        .map(item => string(item, 140, 'Warning')).filter(Boolean) : []),
    ])].slice(0, 16),
    provider: string(generated.provider, 80, 'Draft provider', true),
  }
}

function fillExplicitPrescriptionFields(result, transcript) {
  const local = localDraft(transcript)
  const explicit = local.prescriptions.filter(item => item.medication)
  if (!explicit.length) return
  const proposed = result.prescriptions.filter(item => item.medication)
  if (!proposed.length) {
    result.prescriptions = local.prescriptions
    result.warnings.push(...local.warnings)
    return
  }

  for (const item of explicit) {
    const sameMedication = entry => normalizeEvidence(entry.medication) === normalizeEvidence(item.medication)
    const matches = proposed.filter(sameMedication)
    if (matches.length === 0 && result.prescriptions.length < 12) result.prescriptions.push(item)
    if (matches.length !== 1 || explicit.filter(sameMedication).length !== 1) continue
    const [row] = matches
    if (!sameEvidence(item.source, row.source)) continue
    for (const key of ['dose', 'route', 'frequency', 'duration']) {
      if (!row[key] && item[key]) {
        row[key] = item[key]
        row.source = item.source
      }
    }
  }
}

export function createApp({store, providers = {}, config = loadConfig()} = {}) {
  if (!store) throw new Error('A workspace store is required.')

  async function authenticate(request, roles) {
    const ref = refToken(request)
    const state = ref && await store.read(ref.workspaceId)
    if (!ref || !validSession(state, ref.sessionId) || !state.session.role) fail(401, 'Sign in to continue.')
    if (!roles.includes(state.session.role)) fail(403, 'This action is unavailable for the current role.')
    return {ref, state, role: state.session.role}
  }

  function checkCapacity(state) {
    // Leave room for the DynamoDB item envelope and versioning attributes.
    if (Buffer.byteLength(JSON.stringify(state), 'utf8') > config.maxWorkspaceBytes) {
      fail(409, 'This demo workspace has reached its storage limit.')
    }
  }

  function change(access, action) {
    return store.transact(access.ref.workspaceId, state => {
      if (!validSession(state, access.ref.sessionId) || state.session.role !== access.role) {
        fail(401, 'Sign in again to continue.')
      }
      const result = action(state)
      checkCapacity(state)
      return result
    })
  }

  function reserveInference(access) {
    return change(access, state => {
      if ((state.inferenceCalls ?? 0) >= config.maxInferenceCalls) {
        fail(429, 'This workspace has reached its inference limit for the demo.')
      }
      state.inferenceCalls = (state.inferenceCalls ?? 0) + 1
    })
  }

  async function switchSession(request, role) {
    const ref = refToken(request)
    const existing = ref && await store.read(ref.workspaceId)
    const active = ref && validSession(existing, ref.sessionId)
    if (!active && !role) return json({role: null}, 200)
    const session = sessionRecord(role, config)
    const id = active ? ref.workspaceId : randomUUID()
    if (active) {
      await store.transact(id, state => {
        if (!validSession(state, ref.sessionId)) fail(409, 'The session changed. Refresh and sign in again.')
        state.session = session
      })
    } else {
      const initial = seedWorkspace(id, session, config)
      await store.transact(id, state => checkCapacity(state), initial)
    }
    return json({role}, 200, {'Set-Cookie': sessionCookie(id, session.token, config)})
  }

  async function handle(request) {
    const {pathname} = new URL(request.url)
    const method = request.method
    if (method !== 'GET' && request.headers.get('Sec-Fetch-Site') === 'cross-site') {
      fail(403, 'Cross-site requests are disabled.')
    }
    if (pathname === '/api/config' && method === 'GET') {
      return json({
        roles: config.roles, templates: config.templates, aiProvider: config.aiProvider, speechProvider: config.speechProvider,
        autoHistorySummary: config.autoHistorySummary,
        imageExtractionProvider: providers.extractReport ? config.imageExtractionProvider :
          config.imageExtractionProvider === 'mock' && config.seedReportImages ? 'mock' : 'off',
        limits: {attachmentBytes: config.maxAttachmentBytes, audioBytes: config.maxAudioBytes},
      })
    }

    if (pathname === '/api/session') {
      if (method === 'GET') {
        const ref = refToken(request)
        const state = ref && await store.read(ref.workspaceId)
        return json({role: ref && validSession(state, ref.sessionId) ? state.session.role : null})
      }
      if (method === 'POST') {
        const input = await body(request)
        const username = string(input.username, 100, 'Username', true)
        const password = string(input.password, 160, 'Password', true)
        const profile = config.roles.find(role => role.username === username && role.password === password)
        if (!profile) fail(401, 'The demo username or password is incorrect.')
        return switchSession(request, profile.role)
      }
      if (method === 'DELETE') return switchSession(request, null)
    }

    if (pathname === '/api/patients') {
      if (method === 'GET') {
        const {state} = await authenticate(request, patientReaders)
        return json({patients: state.patients})
      }
      if (method === 'POST') {
        const access = await authenticate(request, ['admin'])
        const fields = patientPayload(await body(request))
        const patient = {id: randomUUID(), ...fields, createdAt: timestamp()}
        await change(access, state => {
          if (state.patients.length >= 50) fail(409, 'This demo workspace has room for 50 patients.')
          state.patients.push(patient)
          audit(state, access.role, 'patient.created', fields, {patientId: patient.id})
        })
        return json({patient}, 201)
      }
    }

    const patientRoute = pathname.match(/^\/api\/patients\/([a-z\d-]+)(?:\/(visits))?$/i)
    if (patientRoute) {
      const [, id, child] = patientRoute
      if (!child && method === 'GET') {
        const {state, role} = await authenticate(request, patientReaders)
        const patient = lookup(state.patients, id, 'Patient')
        const owns = record => record.patientId === patient.id
        const fixtures = role === 'admin' ? [] : mockReportAttachments(state, config.seedReportImages).filter(owns)
        const reports = role === 'admin' ? [] : state.reports.filter(owns).map(report => {
          const fixture = fixtures.find(item => item.reportId === report.id)
          return fixture ? {...report, attachmentId:fixture.id} : report
        })
        return json({
          patient, visits: state.visits.filter(owns).sort(recency), reports,
          attachments: role === 'admin' ? [] : [...state.attachments.filter(owns).map(({key, ...file}) => file), ...fixtures],
          notes: role === 'doctor' ? state.notes.filter(owns).sort(recency) : [],
          prescriptions: role === 'doctor' ? state.prescriptions.filter(owns).sort(recency) : [],
        })
      }
      if (!child && method === 'PATCH') {
        const access = await authenticate(request, ['admin'])
        const payload = patientPayload(await body(request))
        const patient = await change(access, state => {
          const record = lookup(state.patients, id, 'Patient')
          const previous = {...record}
          Object.assign(record, payload, {updatedAt: timestamp()})
          audit(state, access.role, 'patient.updated', {previous, revised: record}, {patientId: id})
          return record
        })
        return json({patient})
      }
      if (child === 'visits' && method === 'POST') {
        const access = await authenticate(request, visitRoles)
        const input = await body(request)
        const visit = {
          id: randomUUID(), patientId: id, date: dateOnly(input.date, 'Visit date'),
          reason: string(input.reason, 220, 'Visit reason', true), createdAt: timestamp(),
        }
        await change(access, state => {
          lookup(state.patients, id, 'Patient')
          state.visits.push(visit)
          audit(state, access.role, 'visit.opened', {reason: visit.reason, date: visit.date}, {patientId: id, visitId: visit.id})
        })
        return json({visit}, 201)
      }
    }

    const visitRoute = pathname.match(/^\/api\/visits\/([a-z\d-]+)\/(reports|attachments|extract-report|transcribe|brief|drafts)$/i)
    if (visitRoute && method === 'POST') {
      const [, visitId, action] = visitRoute
      const access = await authenticate(request, ['reports', 'attachments', 'extract-report'].includes(action) ? labRoles : clinicalRoles)
      const visit = lookup(access.state.visits, visitId, 'Visit')
      const target = {patientId: visit.patientId, visitId}
      const context = retrieveContext(access.state, visit, config.templates)

      if (action === 'reports') {
        const input = await body(request)
        const template = config.templates.find(candidate => candidate.id === input.templateId)
        if (!template) fail(400, 'Select a valid report template.')
        const fields = reportPayload(input, template)
        const reportId = optionalId(input.reportId, 'report ID')
        const report = await change(access, state => {
          if (fields.attachmentId && !state.attachments.some(item => item.id === fields.attachmentId && item.visitId === visitId) &&
              !mockReportAttachments(state, config.seedReportImages).some(item => item.id === fields.attachmentId && item.reportId === reportId)) {
            fail(400, 'The selected attachment is unavailable for this visit.')
          }
          const records = state.reports.filter(item => item.visitId === visitId && item.templateId === template.id)
          const existing = reportId ? lookup(records, reportId, 'Report') : null
          if (existing && existing.templateVersion !== template.version) fail(409, 'The report uses a different template version.')
          const next = {
            id: existing?.id ?? randomUUID(), ...target, templateId: template.id, templateVersion: template.version,
            label: template.label, ...fields, createdAt: existing?.createdAt ?? timestamp(), updatedAt: timestamp(),
          }
          if (existing) state.reports[state.reports.indexOf(existing)] = next
          else state.reports.push(next)
          audit(state, access.role, existing ? 'report.updated' : 'report.saved', {previous: existing, report: next}, target)
          return next
        })
        return json({report}, reportId ? 200 : 201)
      }

      if (action === 'attachments') {
        if (!providers.putAttachment) fail(503, 'Attachment storage is unavailable.')
        const input = await body(request, Math.ceil(config.maxAttachmentBytes / 3) * 4 + 2_048)
        const name = string(input.name, 180, 'Filename', true)
        const mime = string(input.mime, 80, 'Media type', true)
        const bytes = rawBytes(input.base64, config.maxAttachmentBytes, 'attachment')
        if (!validAttachment(bytes, mime)) fail(400, 'Upload a PDF, JPEG, PNG or WebP with a matching file signature.')
        const fileId = randomUUID()
        const key = `${access.ref.workspaceId}/${fileId}`
        const file = {id: fileId, ...target, key, name, mime, size: bytes.length, createdAt: timestamp()}

        // Write outside the workspace transaction so a conditional retry cannot duplicate file uploads.
        await providers.putAttachment({key, bytes, mime})
        await change(access, state => {
          state.attachments.push(file)
          audit(state, access.role, 'attachment.uploaded', {attachmentId: fileId, name, mime}, target)
        })
        const {key: ignored, ...attachment} = file
        return json({attachment}, 201)
      }

      if (action === 'extract-report') {
        const input = await body(request, Math.ceil(config.maxAttachmentBytes / 3) * 4 + 2_048)
        const template = config.templates.find(candidate => candidate.id === input.templateId)
        if (!template) fail(400, 'Select a valid report template.')
        const attachmentId = optionalId(input.attachmentId, 'attachment ID')
        const fixture = attachmentId && mockReportAttachments(access.state, config.seedReportImages)
          .find(item => item.id === attachmentId && item.visitId === visitId)
        let raw, provider
        if (config.imageExtractionProvider === 'mock') {
          const report = fixture && access.state.reports.find(item => item.id === fixture.reportId && item.templateId === template.id)
          if (!report) fail(400, 'Select the attached demo image and its matching report template.')
          raw = mockReportObservations(fixture.fixture)
          provider = 'mock fixture'
        } else {
          if (!providers.extractReport) fail(503, 'Image extraction is unavailable. Enter the printed fields manually.')
          let mime, bytes
          if (attachmentId) {
            const file = fixture || lookup(access.state.attachments.filter(item => item.visitId === visitId), attachmentId, 'Attachment')
            mime = file.mime
            if (!['image/png', 'image/jpeg', 'image/webp'].includes(mime)) fail(400, 'Use a PNG, JPEG or WebP report image for extraction.')
            bytes = (fixture ? await mockReportBytes(fixture) : await providers.getAttachment?.({key:file.key}))?.bytes
          } else {
            mime = string(input.mime, 80, 'Media type', true)
            bytes = rawBytes(input.base64, config.maxAttachmentBytes, 'report image')
          }
          if (!bytes || !['image/png', 'image/jpeg', 'image/webp'].includes(mime) || !validAttachment(bytes, mime)) {
            fail(400, 'Use a readable PNG, JPEG or WebP report image.')
          }
          await reserveInference(access)
          try {
            const result = await providers.extractReport({bytes, mime, template})
            raw = result.observations
            provider = string(result.provider, 100, 'Provider', true)
          } catch {
            fail(502, 'Image extraction could not read the report. Retry or enter the values manually.')
          }
        }

        // Invalid suggestions are discarded individually. Report save still performs its full validation.
        const observations = []
        const used = new Set()
        for (const item of Array.isArray(raw) ? raw.slice(0, 50) : []) {
          if (!item || used.has(item.fieldId)) continue
          try {
            const parsed = reportPayload({status:'pending', observations:[item]}, template).observations[0]
            observations.push(parsed)
            used.add(parsed.fieldId)
          } catch (error) {
            if (!(error instanceof RequestError)) throw error
          }
        }
        await change(access, state => audit(state, access.role, 'report.extraction.review_required', {
          provider, templateId:template.id, attachmentId, observations,
        }, target))
        return json({observations, provider})
      }

      if (action === 'transcribe') {
        if (!providers.transcribe) fail(503, 'Speech is unavailable here. Paste a fictional transcript to continue.')
        const input = await body(request, Math.ceil(config.maxAudioBytes / 3) * 4 + 2_048)
        const pcm = rawBytes(input.audioBase64, config.maxAudioBytes, 'audio clip')
        if (pcm.length % 2 || pcm.length < 640) fail(400, 'Use a short 16 kHz mono PCM recording.')
        await reserveInference(access)
        let transcript
        try {
          const result = await providers.transcribe({pcm})
          transcript = string(result.transcript, 7_000, 'Recognized transcript', true)
        } catch {
          fail(502, 'Speech transcription failed. Retry or paste the recap.')
        }
        await change(access, state => audit(state, access.role, 'transcription.completed', {provider: config.speechProvider, transcript}, target))
        return json({transcript})
      }

      if (action === 'brief') {
        const facts = context
        let result = {items: facts.slice(0, 6), provider:'source records'}
        if (providers.brief && facts.length) {
          try {
            await reserveInference(access)
            const candidate = await providers.brief({context})
            const sourceIds = Array.isArray(candidate.items) ? candidate.items.map(item => item?.sourceId) : []
            const knownFacts = new Map(facts.map(item => [item.sourceId, item]))
            if (sourceIds.length && new Set(sourceIds).size === sourceIds.length &&
              sourceIds.every(id => knownFacts.has(id))) {
              result = {items: sourceIds.map(id => knownFacts.get(id)),
                provider: string(candidate.provider, 80, 'Provider', true)}
            }
          } catch {
            // Show the retrieved facts even when a briefing model is unavailable.
          }
        }
        await change(access, state => audit(state, access.role, 'brief.generated', {
          provider: result.provider, sourceIds: result.items.map(item => item.sourceId),
        }, target))
        return json(result)
      }

      if (action === 'drafts') {
        const input = await body(request)
        const transcript = string(input.transcript, 6_000, 'Transcript', true)
        const rawTranscript = string(input.rawTranscript ?? transcript, 7_000, 'Original transcript')
        const replacesDraftId = optionalId(input.replacesDraftId, 'draft ID')
        if (replacesDraftId) pendingVisitDraft(access.state, replacesDraftId, visitId)
        let result
        const started = Date.now()
        let failure
        if (providers.draft) {
          await reserveInference(access)
          try {
            result = verifiedDraft(await providers.draft({transcript, context}), transcript)
          } catch {
            failure = 'Model response was unavailable or could not be validated.'
          }
        }

        if (result) fillExplicitPrescriptionFields(result, transcript)
        result ??= localDraft(transcript)
        if (failure) result.warnings.unshift(failure)
        const draft = {
          id: randomUUID(), ...target, rawTranscript, transcript, ...result, status: 'pending',
          createdAt: timestamp(), durationMs: Date.now() - started,
          sourceIds: context.map(item => item.sourceId), replacesDraftId,
        }
        await change(access, state => {
          if (replacesDraftId) {
            const previous = pendingVisitDraft(state, replacesDraftId, visitId)
            previous.status = 'superseded'
            previous.supersededBy = draft.id
          }
          state.drafts.push(draft)
          audit(state, access.role, 'draft.generated', {draftId: draft.id, ...result, rawTranscript, transcript,
            durationMs: draft.durationMs, sourceIds: draft.sourceIds, failure, replacesDraftId}, target)
        })
        return json({draft}, 201)
      }
    }

    const download = pathname.match(/^\/api\/attachments\/([a-z\d-]+)$/i)
    if (download && method === 'GET') {
      const {state} = await authenticate(request, ['lab', 'doctor'])
      const fixture = mockReportAttachments(state, config.seedReportImages).find(item => item.id === download[1])
      const file = fixture || lookup(state.attachments, download[1], 'Attachment')
      if (!fixture && !providers.getAttachment) fail(503, 'Attachment storage is unavailable.')
      const result = fixture ? await mockReportBytes(file) : await providers.getAttachment({key: file.key})
      if (result.url) return new Response(null, {
        status: 302, headers: {'Location': result.url, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer'},
      })
      const inline = new URL(request.url).searchParams.get('inline') === '1' && ['image/png','image/jpeg','image/webp'].includes(file.mime)
      return new Response(result.bytes, {headers: {
        'Content-Type': file.mime, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.name).replace(/'/g, '%27')}`,
      }})
    }

    const review = pathname.match(/^\/api\/drafts\/([a-z\d-]+)\/review$/i)
    if (review && method === 'POST') {
      const access = await authenticate(request, clinicalRoles)
      const input = await body(request)
      if (![input.noteDecision, input.prescriptionDecision].every(value => ['approve', 'discard'].includes(value))) {
        fail(400, 'Choose approve or discard for the note and prescription separately.')
      }
      const note = input.noteDecision === 'approve' ? validateNote(input.note) : null
      const prescriptions = input.prescriptionDecision === 'approve' ? validatePrescriptions(input.prescriptions) : []
      if (note && !Object.values(note).some(Boolean)) fail(400, 'Enter at least one note field before approval.')
      if (prescriptions.some(item => !item.medication || !item.dose || !item.route || !item.frequency)) {
        fail(400, 'Confirm the medication, dose, route and frequency for every approved prescription.')
      }
      const result = await change(access, state => {
        const draft = lookup(state.drafts, review[1], 'Draft')
        if (draft.status !== 'pending') fail(409, 'This draft has already been reviewed or replaced.')
        const visit = lookup(state.visits, draft.visitId, 'Visit')
        const target = {patientId: draft.patientId, visitId: draft.visitId}
        const reviewedAt = timestamp()
        const base = {...target, date: visit.date, createdAt: reviewedAt, draftId: draft.id}
        const approvedNote = note ? {...base, id: randomUUID(), ...note} : undefined
        const approvedPrescriptions = prescriptions.map(item => ({
          ...base, id: randomUUID(), ...item, source: sameEvidence(draft.transcript, item.source) ? item.source : '',
        }))
        if (approvedNote) state.notes.push(approvedNote)
        if (approvedPrescriptions.length) state.prescriptions.push(...approvedPrescriptions)
        draft.status = approvedNote || approvedPrescriptions.length ? 'approved' : 'discarded'
        draft.reviewedAt = reviewedAt
        draft.noteDecision = input.noteDecision
        draft.prescriptionDecision = input.prescriptionDecision
        audit(state, access.role, 'draft.reviewed', {
          draftId: draft.id, noteDecision: input.noteDecision, prescriptionDecision: input.prescriptionDecision,
          noteBefore: draft.note, noteAfter: approvedNote, prescriptionsBefore: draft.prescriptions,
          prescriptionsAfter: approvedPrescriptions,
        }, target)
        return {draft, note: approvedNote, prescriptions: approvedPrescriptions}
      })
      return json(result)
    }

    if (pathname === '/api/audit' && method === 'GET') {
      const {state} = await authenticate(request, ['developer'])
      return json({events: state.events})
    }

    fail(404, 'The requested endpoint does not exist.')
  }

  return async request => {
    try {
      return await handle(request)
    } catch (error) {
      if (error instanceof RequestError) return json({error: error.message}, error.status)
      if (error?.status === 409 || error?.code === 'STORE_CONFLICT') {
        return json({error: 'The record changed while saving. Refresh and try again.'}, 409)
      }
      return json({error: 'The application could not complete the request.'}, 500)
    }
  }
}
