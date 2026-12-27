import {readFile} from 'node:fs/promises'

const reportImages = new Map([
  ['demo-meera-lipid','lipid'],
  ['demo-meera-renal','renal'],
  ['demo-arjun-ecg','ecg'],
])

const observation = (fieldId, value, unit, referenceRange = '', flag = 'unflagged') =>
  ({fieldId, value, unit, referenceRange, flag})
const fixtureObservations = {
  lipid: [
    observation('cholesterol', '212', 'mg/dL'),
    observation('ldl', '143', 'mg/dL', '', 'high'),
    observation('hdl', '52', 'mg/dL'),
    observation('triglycerides', '117', 'mg/dL'),
  ],
  renal: [
    observation('creatinine', '0.9', 'mg/dL', '0.6–1.2 mg/dL'),
    observation('egfr', '>90', 'mL/min/1.73 m²'),
  ],
  ecg: [observation('impression', 'Signed report available for clinician review.', '')],
}

export function mockReportObservations(kind) {
  return structuredClone(fixtureObservations[kind])
}

export function mockReportAttachments(state, enabled) {
  if (!enabled) return []
  return state.reports.flatMap(report => {
    const kind = reportImages.get(report.id)
    const fixtureId = `image-${report.id}`
    if (!kind || (report.attachmentId ? report.attachmentId !== fixtureId : report.updatedAt !== report.createdAt)) return []
    return [{
      id:fixtureId, reportId:report.id, patientId:report.patientId, visitId:report.visitId,
      name:`sample-${kind}-report.png`, mime:'image/png', fixture:kind,
    }]
  })
}

export async function mockReportBytes(file) {
  return {bytes:await readFile(new URL(`../shared/mock-reports/${file.fixture}.png`, import.meta.url))}
}
