import type { Attachment, AuditEvent, Brief, Config, Draft, ImageExtraction, NoteFields, Observation, Patient, PatientDetail, PrescriptionFields, Report, ReviewDecision, Role, Visit } from './types'

async function api<T>(url: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch('/api/' + url, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!response.ok) {
    const result = await response.json().catch(() => null) as {error?: string} | null
    throw new Error(result?.error || (response.status === 401 ? 'Sign in to continue.' : 'The request could not be completed. Try again.'))
  }
  return response.json() as Promise<T>
}

const key = encodeURIComponent
type Demographics = Pick<Patient, 'name' | 'dateOfBirth' | 'sex'>
interface ReportInput {
  reportId?: string
  templateId: string
  status: Report['status']
  collectedAt?: string
  reportedAt?: string
  observations: Observation[]
  attachmentId?: string
}

export const requests = {
  config: () => api<Config>('config'),
  session: () => api<{role: Role | null}>('session'),
  login: (username: string, password: string) => api<{role: Role}>('session', 'POST', {username,password}),
  logout: () => api<{role: null}>('session', 'DELETE'),
  patients: () => api<{patients: Patient[]}>('patients'),
  patient: (id: string) => api<PatientDetail>('patients/' + key(id)),
  createPatient: (details: Demographics) => api<{patient: Patient}>('patients', 'POST', details),
  updatePatient: (id: string, details: Demographics) => api<{patient: Patient}>('patients/' + key(id), 'PATCH', details),
  openVisit: (patientId: string, date: string, reason: string) =>
    api<{visit: Visit}>('patients/' + key(patientId) + '/visits', 'POST', {date, reason}),
  createReport: (visitId: string, report: ReportInput) => api<{report: Report}>('visits/' + key(visitId) + '/reports', 'POST', report),
  upload: (visitId: string, attachment: {name: string; mime: string; base64: string}) =>
    api<{attachment: Attachment}>('visits/' + key(visitId) + '/attachments', 'POST', attachment),
  extractReport: (visitId: string, image: {templateId: string; attachmentId?: string; mime?: string; base64?: string}) =>
    api<ImageExtraction>('visits/' + key(visitId) + '/extract-report', 'POST', image),
  transcribe: (visitId: string, audioBase64: string) =>
    api<{transcript: string}>('visits/' + key(visitId) + '/transcribe', 'POST', {audioBase64}),
  brief: (visitId: string) => api<Brief>('visits/' + key(visitId) + '/brief', 'POST'),
  draft: (visitId: string, rawTranscript: string, transcript: string, replacesDraftId?: string) =>
    api<{draft: Draft}>('visits/' + key(visitId) + '/drafts', 'POST', {rawTranscript, transcript, replacesDraftId}),
  review: (draftId: string, noteDecision: ReviewDecision, prescriptionDecision: ReviewDecision, note: NoteFields, prescriptions: PrescriptionFields[]) =>
    api<{draft: Draft}>('drafts/' + key(draftId) + '/review', 'POST', {noteDecision, prescriptionDecision, note, prescriptions}),
  audit: () => api<{events: AuditEvent[]}>('audit'),
  attachment: (id: string, inline = false) => '/api/attachments/' + key(id) + (inline ? '?inline=1' : ''),
}

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Try again.'
}

export function base64(bytes: Uint8Array) {
  let text = ''
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    text += String.fromCharCode(...bytes.subarray(offset, offset + 8192))
  }
  return btoa(text)
}
