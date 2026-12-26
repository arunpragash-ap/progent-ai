function fixtureDate(days, clock) {
  return new Date(clock.getTime() + days * 86_400_000).toISOString().slice(0, 10)
}

const observation = (fieldId, value, unit, referenceRange = '', flag = 'unflagged') => ({
  fieldId, value, unit, referenceRange, flag,
})

export function seedWorkspace(id, session, {seedDemo = true, templates = []} = {}, clock = new Date()) {
  const workspace = {
    id, session, patients: [], visits: [], reports: [], notes: [],
    prescriptions: [], attachments: [], drafts: [], events: [], inferenceCalls: 0,
  }
  if (!seedDemo) return workspace
  const now = clock.toISOString()
  const today = fixtureDate(0, clock)
  const previous = fixtureDate(-21, clock)
  const prior = fixtureDate(-48, clock)

  workspace.patients = [
    {id: 'demo-meera', name: 'Meera Rao', dateOfBirth: '1968-08-11', sex: 'female', createdAt: now},
    {id: 'demo-arjun', name: 'Arjun Menon', dateOfBirth: '1962-03-09', sex: 'male', createdAt: now},
    {id: 'demo-farah', name: 'Farah Ali', dateOfBirth: '1979-05-18', sex: 'female', createdAt: now},
  ]
  const visit = (visitId, patientId, date, reason) => ({
    id: visitId, patientId, date, reason, createdAt: `${date}T06:00:00.000Z`,
  })
  workspace.visits = [
    visit('demo-meera-current', 'demo-meera', today, 'Hypertension follow-up'),
    visit('demo-meera-prior', 'demo-meera', previous, 'Medication and home BP review'),
    visit('demo-meera-initial', 'demo-meera', prior, 'Initial blood pressure review'),
    visit('demo-arjun-current', 'demo-arjun', today, 'Medication adherence review'),
    visit('demo-farah-current', 'demo-farah', today, 'Home blood pressure review'),
  ]
  const seeds = [
    ['demo-meera-bp1', 'demo-meera', 'demo-meera-initial', 'vitals', prior, 'reported', [
      observation('systolic', '160', 'mmHg'), observation('diastolic', '94', 'mmHg'),
    ]],
    ['demo-meera-bp2', 'demo-meera', 'demo-meera-prior', 'vitals', previous, 'reported', [
      observation('systolic', '154', 'mmHg'), observation('diastolic', '92', 'mmHg'),
    ]],
    ['demo-meera-bp3', 'demo-meera', 'demo-meera-current', 'vitals', today, 'reported', [
      observation('systolic', '142', 'mmHg'), observation('diastolic', '86', 'mmHg'), observation('pulse', '74', 'bpm'),
    ]],
    ['demo-meera-lipid', 'demo-meera', 'demo-meera-current', 'lipid', today, 'reported', [
      observation('cholesterol', '212', 'mg/dL'),
      observation('ldl', '143', 'mg/dL', 'Source report flag', 'high'),
      observation('hdl', '52', 'mg/dL'), observation('triglycerides', '117', 'mg/dL'),
    ]],
    ['demo-meera-renal', 'demo-meera', 'demo-meera-current', 'renal', today, 'reported', [
      observation('creatinine', '0.9', 'mg/dL', '0.6–1.2 mg/dL (fictional source)', 'normal'),
      observation('egfr', '>90', 'mL/min/1.73 m²'),
    ]],
    ['demo-meera-potassium', 'demo-meera', 'demo-meera-current', 'renal', today, 'pending', []],
    ['demo-arjun-ecg', 'demo-arjun', 'demo-arjun-current', 'ecg', today, 'reported', [
      observation('impression', 'Signed report available for clinician review.', ''),
    ]],
  ]

  for (const [reportId, patientId, visitId, templateId, date, status, values] of seeds) {
    const template = templates.find(item => item.id === templateId)
    if (!template) continue
    const observations = values.filter(value => template.fields.some(field =>
      field.id === value.fieldId && (field.type === 'text' || field.units.includes(value.unit))))
    if (!observations.length && status === 'reported') continue
    workspace.reports.push({
      id: reportId, patientId, visitId, templateId, templateVersion: template.version,
      label: reportId === 'demo-meera-potassium' ? 'Potassium (renal panel)' : template.label, status, collectedAt: date, reportedAt: status === 'reported' ? date : '',
      observations, createdAt: now, updatedAt: now,
    })
  }

  workspace.notes.push({
    id: 'demo-meera-note', patientId: 'demo-meera', visitId: 'demo-meera-prior', date: previous, createdAt: `${previous}T06:30:00.000Z`,
    history: 'Patient brought their home BP log.', findings: 'Clinic BP recorded at this visit.',
    assessment: 'Hypertension follow-up.', plan: 'Review the home log alongside kidney and lipid results at the next visit.',
    followUp: 'Bring the updated home BP log and review the pending potassium result.',
  })
  workspace.prescriptions.push({
    id: 'demo-meera-prescription', patientId: 'demo-meera', visitId: 'demo-meera-prior', date: previous,
    createdAt: `${previous}T06:30:00.000Z`, medication: 'Demo medication A', dose: '5 mg',
    route: 'oral', frequency: 'once daily', duration: '', instructions: 'Fictional fixture.', source: '',
  })
  return workspace
}
