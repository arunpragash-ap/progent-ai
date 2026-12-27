import {useEffect, useState} from 'react'
import type {FormEvent} from 'react'
import {base64,errorMessage,requests} from './api'
import {Badge,Empty,ImagePreview,Panel,ReportCards,RoleBadge,Status,displayDate,displayTime,sortVisits,today,useDialogStatus} from './components'
import type {Attachment,AuditEvent,Observation,ObservationFlag,Patient,PatientDetail,Report,ReportTemplate,Visit} from './types'

type Profile = Pick<Patient,'name'|'dateOfBirth'|'sex'>

export function ProfileForm({patient, onSaved, onCancel}: {patient?: Patient; onSaved: (patient: Patient) => void; onCancel?: () => void}) {
  const [profile,setProfile] = useState<Profile>({name:patient?.name || '',dateOfBirth:patient?.dateOfBirth || '',sex:patient?.sex || 'female'})
  const status = useDialogStatus()
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    status.reset()
    status.setBusy(true)
    try {
      const result = patient ? await requests.updatePatient(patient.id,profile) : await requests.createPatient(profile)
      status.setSuccess('Patient details saved.')
      onSaved(result.patient)
    } catch (error) {
      status.setError(errorMessage(error))
    } finally {
      status.setBusy(false)
    }
  }
  return <Panel title={patient ? 'Demographics' : 'Register patient'}>
    <form className="form-grid" onSubmit={save}>
      <label className="span-2">Full name<input required maxLength={120} value={profile.name} onChange={event => setProfile({...profile,name:event.target.value})} autoComplete="off" placeholder="Fictional patient name" /></label>
      <label>Date of birth<input required type="date" max={today()} value={profile.dateOfBirth} onChange={event => setProfile({...profile,dateOfBirth:event.target.value})}/></label>
      <label>Sex<select value={profile.sex} onChange={event => setProfile({...profile,sex:event.target.value})}>
        <option value="female">Female</option><option value="male">Male</option><option value="other">Other</option><option value="unknown">Unknown</option>
      </select></label>
      <div className="span-2"><Status error={status.error} success={status.success}/></div>
      <div className="button-row span-2">
        <button className="button primary" disabled={status.busy}>{status.busy ? 'Saving…' : patient ? 'Save changes' : 'Register patient'}</button>
        {onCancel && <button className="button subtle" type="button" onClick={onCancel}>Cancel</button>}
      </div>
    </form>
  </Panel>
}

export function VisitForm({patient, onOpened, onCancel}: {patient: Patient; onOpened: (visit: Visit) => void; onCancel?: () => void}) {
  const [date,setDate] = useState(today)
  const [reason,setReason] = useState('Hypertension follow-up')
  const status = useDialogStatus()
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    status.reset()
    status.setBusy(true)
    try {
      const result = await requests.openVisit(patient.id,date,reason)
      setDate(today())
      status.setSuccess('Visit opened.')
      onOpened(result.visit)
    } catch (error) {
      status.setError(errorMessage(error))
    } finally {
      status.setBusy(false)
    }
  }
  return <Panel title="Open a visit">
    <form className="form-grid" onSubmit={submit}>
      <label>Visit date<input required type="date" value={date} onChange={event => setDate(event.target.value)}/></label>
      <label>Visit reason<input required maxLength={160} value={reason} onChange={event => setReason(event.target.value)}/></label>
      <div className="span-2"><Status error={status.error} success={status.success}/></div>
      <div className="button-row span-2"><button className="button primary" disabled={status.busy}>{status.busy ? 'Opening…' : 'Open visit'}</button>
        {onCancel && <button className="button subtle" type="button" onClick={onCancel}>Cancel</button>}
      </div>
    </form>
  </Panel>
}

export function AdminWorkspace({detail,onSaved,onOpened}: {detail: PatientDetail; onSaved: (patient: Patient) => void; onOpened: (visit: Visit) => void}) {
  return <div className="stack">
    <div className="dual"><ProfileForm patient={detail.patient} key={detail.patient.id} onSaved={onSaved}/>
      <VisitForm patient={detail.patient} onOpened={onOpened}/>
    </div>
    <Panel title="Visit history">
      {detail.visits.length ? <ul className="plain-list">{sortVisits(detail.visits).map(visit => <li key={visit.id}>
        <strong>{visit.reason}</strong><span>{displayDate(visit.date)}</span>
      </li>)}</ul> : <Empty>No visits opened.</Empty>}
    </Panel>
  </div>
}

const flags: ObservationFlag[] = ['unflagged','normal','high','low','critical']
function makeObservation(fieldId: string,unit: string): Observation {
  return {fieldId,value:'',unit,referenceRange:'',flag:'unflagged'}
}

function ReportForm({templates,visit,revising,onSaved,onCancel,attachmentBytes,attachments,imageExtractionProvider}: {
  templates:ReportTemplate[]; visit:Visit; revising?:Report; onSaved:()=>void; onCancel?:()=>void;
  attachmentBytes:number; attachments:Attachment[]; imageExtractionProvider:string
}) {
  const [templateId,setTemplateId] = useState(revising?.templateId || templates[0]?.id || '')
  const template = templates.find(item => item.id === templateId)
  const [state,setState] = useState<Report['status']>(revising?.status || 'reported')
  const [collectedAt,setCollectedAt] = useState(revising?.collectedAt?.slice(0,10) || today())
  const [reportedAt,setReportedAt] = useState(revising?.reportedAt?.slice(0,10) || today())
  const [observations,setObservations] = useState<Observation[]>(revising?.observations || [])
  const [files,setFiles] = useState<File | null>(null)
  const [fileKey,setFileKey] = useState(0)
  const [attachmentId,setAttachmentId] = useState(revising?.attachmentId || '')
  const [preview,setPreview] = useState('')
  const [extraction,setExtraction] = useState('')
  const [reviewedExtraction,setReviewedExtraction] = useState(false)
  const source = attachments.find(item => item.id === attachmentId)
  const imageSelected = files ? files.type.startsWith('image/') : source?.mime.startsWith('image/')
  const canExtract = imageExtractionProvider === 'nvidia' ? imageSelected : imageExtractionProvider === 'mock' && !files && !!source?.fixture
  const status = useDialogStatus()
  const fileLimit = new Intl.NumberFormat('en-IN',{maximumFractionDigits:2}).format(attachmentBytes / 1_000_000) + ' MB'

  useEffect(() => {
    if (!files?.type.startsWith('image/')) {
      setPreview('')
      return
    }
    const url = URL.createObjectURL(files)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  },[files])

  async function extract() {
    if (!template || !canExtract) return
    status.reset()
    status.setBusy(true)
    try {
      if (files && files.size > attachmentBytes) throw new Error('Choose an image under ' + fileLimit + '.')
      const image = files ? {base64:base64(new Uint8Array(await files.arrayBuffer())),mime:files.type} : {attachmentId}
      const result = await requests.extractReport(visit.id,{templateId,...image})
      if (!result.observations.length) throw new Error('No matching values were found. Enter the printed results manually.')
      setObservations(previous => {
        const suggestions = result.observations.filter(item => !previous.some(value => value.fieldId === item.fieldId && String(value.value).trim()))
        return [...previous.filter(item => !suggestions.some(suggestion => suggestion.fieldId === item.fieldId)), ...suggestions]
      })
      setExtraction(result.provider)
      setReviewedExtraction(false)
      status.setSuccess('Suggestions loaded. Existing values were kept. Compare them with the source report.')
    } catch (error) {
      status.setError(errorMessage(error))
    } finally {
      status.setBusy(false)
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    status.reset()
    if (!template || (extraction && !reviewedExtraction)) return
    status.setBusy(true)
    try {
      let chosen = attachmentId
      if (files) {
        if (files.size > attachmentBytes) throw new Error('Choose a PDF or image under ' + fileLimit + '.')
        const payload = base64(new Uint8Array(await files.arrayBuffer()))
        const {attachment} = await requests.upload(visit.id,{name:files.name,mime:files.type,base64:payload})
        chosen = attachment.id
        setAttachmentId(chosen)
        setFiles(null)
        setFileKey(value => value + 1)
      }
      await requests.createReport(visit.id,{
        reportId:revising?.id, templateId, status:state, collectedAt:collectedAt || undefined,
        reportedAt:state === 'reported' ? reportedAt || undefined : undefined,
        observations:observations.filter(item => String(item.value).trim() !== ''),
        attachmentId:chosen || undefined,
      })
      setObservations([])
      setAttachmentId('')
      setFiles(null)
      setFileKey(value => value + 1)
      setExtraction('')
      setReviewedExtraction(false)
      status.setSuccess('Report saved and available on the visit.')
      onSaved()
    } catch (error) {
      status.setError(errorMessage(error))
    } finally {
      status.setBusy(false)
    }
  }

  return <Panel title={revising ? 'Update report' : 'Record test results'}>
    {!template ? <Empty>No report templates are configured.</Empty> : <form className="form-grid" onSubmit={submit}>
      <label>Test or panel<select value={templateId} disabled={!!revising || status.busy} onChange={event => {setTemplateId(event.target.value);setObservations([]);status.reset()}}>
        {templates.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
      </select></label>
      <label>Status<select value={state} onChange={event => setState(event.target.value as Report['status'])}><option value="reported">Reported</option><option value="pending">Pending</option></select></label>
      <label>Collection date<input type="date" value={collectedAt} onChange={event => setCollectedAt(event.target.value)}/></label>
      <label>Reported date<input type="date" value={reportedAt} disabled={state === 'pending'} onChange={event => setReportedAt(event.target.value)}/></label>
      <div className="span-2 source-entry stack">
        <label className="file-label">Source report <span>Optional PDF, PNG, JPEG or WebP under {fileLimit}</span>
          <input key={fileKey} type="file" disabled={status.busy} accept="application/pdf,image/png,image/jpeg,image/webp"
            onChange={event => {setFiles(event.target.files?.[0] || null);setReviewedExtraction(false)}}/>
        </label>
        <div className="button-row compact-actions">
          {preview && files ? <ImagePreview name={files.name} src={preview}/> :
            source?.mime.startsWith('image/') ? <ImagePreview name={source.name} src={requests.attachment(source.id,true)} download={requests.attachment(source.id)}/> :
            attachmentId && <a className="text-link" href={requests.attachment(attachmentId)} target="_blank" rel="noreferrer">Open attached source ↗</a>}
          {canExtract && <button type="button" className="button compact subtle" disabled={status.busy} onClick={() => void extract()}>
            {status.busy ? 'Working…' : 'Extract fields from image'}
          </button>}
          {extraction && <Badge tone="info">{extraction === 'mock fixture' ? 'Mock extraction' : 'NVIDIA extraction'}</Badge>}
        </div>
      </div>
      <div className="span-2 observation-list">
        {template.fields.map(field => {
          const observation = observations.find(item => item.fieldId === field.id) || makeObservation(field.id,field.units[0] || '')
          const templateInterval = field.referenceRanges?.[observation.unit]
          const hasTemplateInterval = typeof templateInterval === 'string' && templateInterval.trim() !== ''
          const update = (change: Partial<Observation>) => setObservations(previous => {
            const current = previous.find(item => item.fieldId === field.id) || makeObservation(field.id,field.units[0] || '')
            return [...previous.filter(item => item.fieldId !== field.id),{...current,...change}]
          })
          return <fieldset key={field.id} className="observation"><legend>{field.label}{field.required && state === 'reported' ? ' (required)' : ''}</legend>
            <label>Reported value<input required={field.required && state === 'reported'} inputMode={field.type === 'number' ? 'decimal' : undefined} value={observation.value} onChange={event => update({value:event.target.value})} placeholder={field.type === 'number' ? 'Enter as reported' : 'Enter source impression'}/></label>
            {field.units.length > 0 && <label>Unit<select value={observation.unit} onChange={event => update({unit:event.target.value,referenceRange:'',flag:'unflagged'})}>
              {field.units.map(unit => <option key={unit}>{unit}</option>)}
            </select></label>}
            <div className="reference-editor">
              <label>Lab reference interval<input value={observation.referenceRange} onChange={event => update({referenceRange:event.target.value})} placeholder="If provided"/></label>
              {hasTemplateInterval && <button type="button" className="button text-button compact"
                disabled={!!observation.referenceRange.trim()}
                onClick={() => update({referenceRange:templateInterval})}>Use template interval</button>}
            </div>
            <label>Lab flag<select value={observation.flag} onChange={event => update({flag:event.target.value as ObservationFlag})}>
              {flags.map(flag => <option key={flag} value={flag}>{flag[0].toUpperCase() + flag.slice(1)}</option>)}
            </select></label>
          </fieldset>
        })}
      </div>
      {extraction && <label className="span-2 extraction-confirmation">
        <input type="checkbox" checked={reviewedExtraction} onChange={event => setReviewedExtraction(event.target.checked)}/>
        I checked the extracted results against the report image.
      </label>}
      <div className="span-2"><Status error={status.error} success={status.success}/></div>
      <div className="button-row span-2">
        <button className="button primary" disabled={status.busy || (!!extraction && !reviewedExtraction)}>{status.busy ? 'Saving…' : 'Save report'}</button>
        {onCancel && <button type="button" className="button subtle" onClick={onCancel}>Cancel editing</button>}
      </div>
    </form>}
  </Panel>
}

export function LabWorkspace({detail,visit,templates,onChanged,attachmentBytes,imageExtractionProvider}: {
  detail:PatientDetail; visit:Visit; templates:ReportTemplate[]; onChanged:()=>void; attachmentBytes:number; imageExtractionProvider:string
}) {
  const [editing,setEditing] = useState<Report>()
  const reports = detail.reports.filter(report => report.visitId === visit.id)
  return <div className="stack">
    <ReportForm key={editing?.id || 'new'} templates={templates} visit={visit} revising={editing} attachmentBytes={attachmentBytes} attachments={detail.attachments} imageExtractionProvider={imageExtractionProvider} onCancel={editing ? () => setEditing(undefined) : undefined}
      onSaved={() => {setEditing(undefined); onChanged()}}/>
    <Panel title="Reports on this visit"><ReportCards reports={reports} templates={templates} attachments={detail.attachments} onEdit={setEditing}/></Panel>
  </div>
}

function auditTitle(action: string) {
  const readable = action.replace(/[._-]/g,' ').replace(/\s+/g,' ')
  return readable.charAt(0).toUpperCase() + readable.slice(1)
}

export function DeveloperWorkspace() {
  const [events,setEvents] = useState<AuditEvent[]>([])
  const [error,setError] = useState('')
  const [loading,setLoading] = useState(true)
  const [filter,setFilter] = useState('')
  const [selected,setSelected] = useState('')
  async function refresh() {
    setLoading(true)
    setError('')
    try { setEvents((await requests.audit()).events) }
    catch (error) { setError(errorMessage(error)) }
    finally { setLoading(false) }
  }
  useEffect(() => {void refresh()},[])
  const matching = [...events].sort((a,b) => b.at.localeCompare(a.at)).filter(event =>
    `${event.action} ${event.role} ${event.patientId || ''} ${event.visitId || ''}`.toLowerCase().includes(filter.trim().toLowerCase()))
  const active = matching.find(event => event.id === selected)
  return <main className="workspace standalone">
    <header className="page-heading"><div><h1>Audit and model traces</h1><p>Review activity and model output within this fictional workspace.</p></div><button className="button subtle" type="button" onClick={() => void refresh()} disabled={loading}>Refresh</button></header>
    <Status error={error}/>
    <div className="dual trace-grid">
      <Panel title="Activity">
        <label className="stack-label">Filter activity<input type="search" value={filter} onChange={event => setFilter(event.target.value)} placeholder="Action, role, patient or visit"/></label>
        {loading ? <Empty>Loading activity…</Empty> : matching.length ? <ul className="audit-list">{matching.map(event =>
          <li key={event.id}><button type="button" aria-pressed={event.id === selected} onClick={() => setSelected(event.id)}>
            <span><strong>{auditTitle(event.action)}</strong><small>{displayTime(event.at)}{event.patientId ? ' · ' + event.patientId : ''}</small></span><RoleBadge role={event.role}/>
          </button></li>)}</ul> : <Empty>{filter ? 'No events match that filter.' : 'Events appear after activity in the other role workspaces.'}</Empty>}
      </Panel>
      <Panel title="Event detail">
        {active ? <div className="event-detail">
          <h3>{auditTitle(active.action)}</h3>
          <p>{displayTime(active.at)}{active.visitId ? ' · Visit ' + active.visitId : ''}</p>
          {active.details && typeof active.details === 'object' ? <div className="trace-fields">
            {Object.entries(active.details).map(([name,value]) => <section key={name}><h4>{auditTitle(name.replace(/([a-z])([A-Z])/g,'$1 $2'))}</h4>
              <pre>{typeof value === 'string' ? value || '—' : JSON.stringify(value,null,2) ?? '—'}</pre></section>)}
          </div> : <pre>{active.details == null ? 'No additional data.' : String(active.details)}</pre>}
        </div> : <Empty>Select an event to see what was captured, changed, or approved.</Empty>}
      </Panel>
    </div>
  </main>
}
