import {blankPrescription,noteLabels} from './types'
import type {Draft,NoteFields,PrescriptionFields} from './types'

export interface MedicationRow {
  id: string
  fields: PrescriptionFields
  generated?: PrescriptionFields
}

export interface VisitDraft {
  draft: Draft
  note: NoteFields
  medications: MedicationRow[]
  removed: PrescriptionFields[]
}

const noteKeys = Object.keys(noteLabels) as (keyof NoteFields)[]
const prescriptionKeys = Object.keys(blankPrescription) as (keyof PrescriptionFields)[]
const hasMedicationDetails = (item: PrescriptionFields) => prescriptionKeys.some(key => key !== 'source' && item[key].trim())
const normalize = (value: string) => value.toLowerCase().replace(/\s+/g,' ').trim()
const containsText = (text: string, phrase: string) => !!phrase && normalize(text).includes(normalize(phrase))
const overlaps = (left: string, right: string) => containsText(left,right) || containsText(right,left)

function sameOrder(previous: PrescriptionFields, next: PrescriptionFields) {
  const nameMatches = normalize(previous.medication) === normalize(next.medication)
  if (!previous.medication || !next.medication) return !!previous.source && previous.source === next.source
  if (!nameMatches) return false
  if (previous.dose && next.dose && normalize(previous.dose) !== normalize(next.dose)) return false
  if (previous.source && next.source) return overlaps(previous.source,next.source)
  return prescriptionKeys.every(key => key === 'source' || previous[key] === next[key])
}

export function blankMedication(id: string): MedicationRow {
  return {id,fields:{...blankPrescription}}
}

function mergeNote(previous: VisitDraft, next: Draft, appended: string): NoteFields {
  const merged = {...next.note}
  for (const key of noteKeys) {
    const original = previous.draft.note[key] ?? ''
    const edited = previous.note[key] ?? ''
    if (original === edited) continue
    const added = (next.note[key] ?? '').split('\n').filter(line =>
      containsText(appended,line) && !containsText(original,line) && !containsText(edited,line))
    merged[key] = [edited,...added].filter(Boolean).join('\n').slice(0,1600)
  }
  return merged
}

function mergeMedications(previous: VisitDraft | undefined, next: Draft): MedicationRow[] {
  const incoming = next.prescriptions.filter(item => hasMedicationDetails(item) && !previous?.removed.some(removed => sameOrder(removed,item)))
  const used = new Set<PrescriptionFields>()
  const merged: MedicationRow[] = []
  for (const row of previous?.medications ?? []) {
    const original = row.generated
    if (!original) {
      if (hasMedicationDetails(row.fields)) merged.push(row)
      continue
    }
    const matches = incoming.filter(item => !used.has(item) && sameOrder(original,item))
    const updated = matches.length > 1 ? matches.find(item => item.source === original.source && item.medication === original.medication) : matches[0]
    if (!updated) {
      if (prescriptionKeys.some(key => row.fields[key] !== original[key]) || containsText(next.transcript,original.source)) merged.push(row)
      continue
    }
    used.add(updated)
    const fields = {...updated}
    for (const key of prescriptionKeys) {
      if (key !== 'source' && row.fields[key] !== original[key]) fields[key] = row.fields[key]
    }
    merged.push({...row,fields,generated:updated})
  }
  incoming.forEach((item,index) => {
    if (!used.has(item) && !merged.some(row => row.generated && sameOrder(row.generated,item))) {
      merged.push({id:`${next.id}-${index}`,fields:item,generated:item})
    }
  })
  return merged
}

export function editVisitDraft(next: Draft, previous?: VisitDraft, appended = ''): VisitDraft {
  return {
    draft:next,
    note:previous ? mergeNote(previous,next,appended) : next.note,
    medications:mergeMedications(previous,next),
    removed:previous?.removed ?? [],
  }
}
