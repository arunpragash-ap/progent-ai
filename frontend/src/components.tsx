import {useRef,useState} from 'react'
import type {ReactNode} from 'react'
import {requests} from './api'
import {noteLabels, prescriptionLabels, roleLabels} from './types'
import type {Attachment, ClinicalNote, Patient, Prescription, Report, ReportTemplate, Role, Visit} from './types'

export function today() {
  const now = new Date()
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
}

export function displayDate(value?: string) {
  if (!value) return '—'
  const day = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(value + 'T00:00:00') : new Date(value)
  return Number.isNaN(day.getTime()) ? value : new Intl.DateTimeFormat('en-IN', {day: 'numeric', month: 'short', year: 'numeric'}).format(day)
}

export function displayTime(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat('en-IN', {dateStyle: 'medium', timeStyle: 'short'}).format(date)
}

export function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map(part => part[0]?.toUpperCase()).join('')
}

export function sortVisits(visits: Visit[]) {
  return [...visits].sort((a,b) => b.date.localeCompare(a.date) || (b.createdAt || '').localeCompare(a.createdAt || '') || b.id.localeCompare(a.id))
}

export function useDialogStatus() {
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [busy, setBusy] = useState(false)
  function reset() { setError(''); setSuccess('') }
  return {error,setError,success,setSuccess,busy,setBusy,reset}
}

export function Status({error,success}: {error?: string; success?: string}) {
  return <>
    {error && <p className="notice notice-error" role="alert">{error}</p>}
    {success && <p className="notice notice-success" role="status">{success}</p>}
  </>
}

export function Empty({children}: {children: ReactNode}) {
  return <p className="empty">{children}</p>
}

export function Badge({children, tone = 'neutral'}: {children: ReactNode; tone?: 'neutral' | 'good' | 'warn' | 'danger' | 'info'}) {
  return <span className={`badge badge-${tone}`}>{children}</span>
}

export function Panel({title, action, children, className = '', id}: {title: string; action?: ReactNode; children: ReactNode; className?: string; id?: string}) {
  return <section className={`panel ${className}`} id={id}>
    <header className="panel-heading"><h2>{title}</h2>{action}</header>
    {children}
  </section>
}

export function PatientBanner({patient, children}: {patient: Patient; children?: ReactNode}) {
  return <header className="patient-banner">
    <div className="avatar avatar-large" aria-hidden="true">{initials(patient.name)}</div>
    <div><h1>{patient.name}</h1><p><span className="mono">{patient.id}</span> · DOB {displayDate(patient.dateOfBirth)} · {patient.sex}</p></div>
    {children && <div className="patient-banner-actions">{children}</div>}
  </header>
}

export function VisitPicker({visits, id, onSelect}: {visits: Visit[]; id: string; onSelect: (id: string) => void}) {
  return <label className="visit-picker">Visit
    <select value={id} onChange={event => onSelect(event.target.value)} disabled={!visits.length}>
      {!visits.length && <option value="">No visits</option>}
      {sortVisits(visits).map(visit => <option key={visit.id} value={visit.id}>{displayDate(visit.date)} · {visit.reason}</option>)}
    </select>
  </label>
}

export function PatientSelector({patients, selectedId, onSelect, action}: {patients: Patient[]; selectedId: string; onSelect: (id: string) => void; action?: ReactNode}) {
  const [query,setQuery] = useState('')
  const matches = patients.filter(patient => (patient.name + ' ' + patient.id).toLowerCase().includes(query.trim().toLowerCase()))
  return <aside className="panel patient-list">
    <div className="panel-heading"><h2>Patients</h2>{action}</div>
    <div className="search-box"><span aria-hidden="true">⌕</span><input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Name or patient ID" aria-label="Search patients" /></div>
    {matches.length ? <ul>
      {matches.map(patient => <li key={patient.id}>
        <button type="button" className={selectedId === patient.id ? 'selected' : ''} aria-pressed={selectedId === patient.id} onClick={() => onSelect(patient.id)}>
          <span className="avatar" aria-hidden="true">{initials(patient.name)}</span>
          <span><strong>{patient.name}</strong><small>{patient.id}</small></span>
          <span className="row-chevron" aria-hidden="true">›</span>
        </button>
      </li>)}
    </ul> : <Empty>{query ? 'No matching patients.' : 'No patients are registered in this workspace.'}</Empty>}
  </aside>
}

const importantFlags = ['critical','high','low'] as const

export function ImagePreview({name, src, download}: {name:string; src:string; download?:string}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [opened,setOpened] = useState(false)
  return <>
    <button type="button" className="text-link" onClick={() => {setOpened(true); dialog.current?.showModal()}}>View report image</button>
    <dialog ref={dialog} className="image-dialog" aria-label={name} onClose={() => setOpened(false)}>
      <header><strong>{name}</strong><form method="dialog"><button className="button compact subtle">Close</button></form></header>
      {opened && <img src={src} alt={name}/>}
      {download && <a className="text-link" href={download}>Download original</a>}
    </dialog>
  </>
}

export function ReportCards({reports, templates, attachments = [], onEdit, linkable, compact}: {
  reports: Report[]; templates: ReportTemplate[]; attachments?: Attachment[]; onEdit?: (report: Report) => void; linkable?: boolean; compact?: boolean
}) {
  if (!reports.length) return <Empty>No results recorded for this visit.</Empty>
  return <div className={compact ? "report-list compact-reports" : "report-list"}>
    {reports.map(report => {
      const template = templates.find(item => item.id === report.templateId && item.version === report.templateVersion)
        || templates.find(item => item.id === report.templateId)
      const attachment = attachments.find(item => item.id === report.attachmentId)
      const pending = report.status === 'pending'
      const critical = report.observations.some(item => item.flag === 'critical')
      return <article className="report-card" id={linkable ? `source-${report.id}` : undefined} key={report.id}>
        <header><div><h3>{report.label || template?.label || report.templateId}</h3><small>{report.reportedAt ? 'Reported ' + displayDate(report.reportedAt) : report.collectedAt ? 'Collected ' + displayDate(report.collectedAt) : ''}</small></div>
          {critical && <Badge tone="danger">Lab flagged critical</Badge>}
          <Badge tone={pending ? 'warn' : 'good'}>{pending ? 'Pending' : 'Reported'}</Badge>
          {onEdit && <button className="button subtle compact" type="button" onClick={() => onEdit(report)}>Edit</button>}
        </header>
        {!!report.observations.length && <ul>
          {report.observations.map(observation => {
            const flagged = importantFlags.some(flag => observation.flag === flag)
            const label = template?.fields.find(field => field.id === observation.fieldId)?.label || observation.fieldId
            return <li key={observation.fieldId}>
              <div><span>{label}</span>{flagged && <Badge tone={observation.flag === 'critical' ? 'danger' : 'warn'}>{observation.flag}</Badge>}</div>
              <div><strong>{observation.value}{observation.unit ? ' ' + observation.unit : ''}</strong>{observation.referenceRange && <small>Lab range {observation.referenceRange}</small>}</div>
            </li>
          })}
        </ul>}
        {attachment?.mime.startsWith('image/') ? <ImagePreview name={attachment.name}
          src={requests.attachment(attachment.id,true)} download={requests.attachment(attachment.id)}/> :
          report.attachmentId && <a className="text-link" href={requests.attachment(report.attachmentId)} target="_blank" rel="noreferrer">Open source report <span aria-hidden="true">↗</span></a>}
      </article>
    })}
  </div>
}

export function NoteCard({note, title = 'Approved note', linkable}: {note: ClinicalNote; title?: string; linkable?: boolean}) {
  return <article className="note-record" id={linkable ? `source-${note.id}` : undefined}>
    <header><div><h3>{title}</h3><small>{displayDate(note.date || note.createdAt)}</small></div><Badge tone="good">Approved</Badge></header>
    <dl>{Object.entries(noteLabels).map(([field,label]) => {
      const value = note[field as keyof typeof noteLabels]
      return value ? <div key={field}><dt>{label}</dt><dd>{value}</dd></div> : null
    })}</dl>
  </article>
}

export function PrescriptionList({items,linkable}: {items: Prescription[]; linkable?: boolean}) {
  if (!items.length) return <Empty>No approved prescription items.</Empty>
  return <div className="table-scroll"><table className="data-table prescription-table">
    <thead><tr>{Object.values(prescriptionLabels).map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
    <tbody>{items.map(item => <tr key={item.id} id={linkable ? `source-${item.id}` : undefined}>
      {Object.keys(prescriptionLabels).map(field => {
        const value = item[field as keyof typeof prescriptionLabels]
        return field === 'medication' ? <th scope="row" key={field}>{value || '—'}</th> : <td key={field}>{value || '—'}</td>
      })}
    </tr>)}</tbody>
  </table></div>
}

export function RoleBadge({role}: {role: Role}) { return <Badge tone="info">{roleLabels[role]}</Badge> }
