export type Role = 'admin' | 'lab' | 'doctor' | 'developer'
export interface DemoRole { role: Role; label: string; username: string; password: string }
export interface TemplateField {
  id: string
  label: string
  type: 'number' | 'text'
  units: string[]
  required: boolean
  referenceRanges?: Record<string,string>
}
export interface ReportTemplate { id: string; label: string; version: number; fields: TemplateField[] }
export interface Config { roles: DemoRole[]; templates: ReportTemplate[]; speechProvider: string; aiProvider: string; autoHistorySummary: boolean; imageExtractionProvider: string; limits: {attachmentBytes: number; audioBytes: number} }
export interface Patient { id: string; name: string; dateOfBirth: string; sex: string }
export interface Visit { id: string; patientId: string; date: string; reason: string; createdAt?: string }
export type ObservationFlag = 'normal' | 'high' | 'low' | 'critical' | 'unflagged'
export interface Observation { fieldId: string; value: string | number; unit: string; referenceRange: string; flag: ObservationFlag }
export interface Report {
  id: string
  visitId: string
  patientId: string
  templateId: string
  label?: string
  templateVersion?: number
  status: 'pending' | 'reported'
  collectedAt?: string
  reportedAt?: string
  attachmentId?: string
  observations: Observation[]
}
export interface Attachment { id: string; fixture?: string; name: string; mime: string; visitId: string; patientId: string }
export interface NoteFields { history: string; symptoms?: string; findings: string; assessment: string; plan: string; followUp: string }
export interface ClinicalNote extends NoteFields { id: string; visitId: string; patientId: string; date: string; createdAt?: string }
export interface PrescriptionFields { medication: string; dose: string; route: string; frequency: string; duration: string; instructions: string; source: string }
export interface Prescription extends PrescriptionFields { id: string; visitId: string; patientId: string; date?: string; createdAt?: string }
export interface WordingSuggestion { source: string; replacement: string }
export interface Draft {
  id: string
  rawTranscript: string
  transcript: string
  note: NoteFields
  prescriptions: PrescriptionFields[]
  warnings: string[]
  corrections?: WordingSuggestion[]
  provider: string
  status: string
}
export interface PatientDetail {
  patient: Patient
  visits: Visit[]
  reports: Report[]
  notes: ClinicalNote[]
  prescriptions: Prescription[]
  attachments: Attachment[]
}
export interface AuditEvent { id: string; at: string; role: Role; action: string; patientId?: string; visitId?: string; details?: unknown }
export interface BriefItem {text: string; sourceId: string; kind: string; label: string; date: string; visitId: string}
export interface Brief { items: BriefItem[]; provider: string }
export interface ImageExtraction { observations: Observation[]; provider: string }
export type ReviewDecision = 'approve' | 'discard'

export const noteLabels: Record<keyof NoteFields, string> = {
  history: 'History', symptoms: 'Symptoms', findings: 'Findings', assessment: 'Assessment',
  plan: 'Plan', followUp: 'Follow-up',
}

export const prescriptionLabels: Record<Exclude<keyof PrescriptionFields, 'source'>, string> = {
  medication: 'Medication', dose: 'Dose', route: 'Route', frequency: 'Frequency',
  duration: 'Duration', instructions: 'Instructions',
}

export const blankPrescription: PrescriptionFields = {
  medication: '', dose: '', route: '', frequency: '', duration: '', instructions: '', source: '',
}

export const roleLabels: Record<Role, string> = {
  admin: 'Admin', lab: 'Lab Assistant', doctor: 'Doctor', developer: 'Developer',
}
