import {Suspense,lazy,useEffect,useRef,useState} from 'react'
import type {FormEvent} from 'react'
import {requests,errorMessage} from './api'
import {audioSupported,beginAudio,recordingLimit} from './audio'
import {Badge,Empty,NoteCard,Panel,PrescriptionList,ReportCards,Status,displayDate,sortVisits,useDialogStatus} from './components'
import {blankPrescription,noteLabels,prescriptionLabels} from './types'
import type {Brief,Config,Draft,NoteFields,PatientDetail,PrescriptionFields,ReviewDecision,Visit} from './types'

const TrendPanel = lazy(() => import('./trend'))

const demoTranscript = [
  'History: Here for a scheduled blood pressure follow-up.',
  'Findings: Blood pressure readings were reviewed at this visit.',
  'Assessment: Hypertension follow-up.',
  'Plan: Review the pending lab result when it is available.',
  'Follow-up: Bring the blood pressure log to the next visit.',
].join('\n')

function StructuredReview({draft,onReviewed}: {draft: Draft; onReviewed: () => void}) {
  const [note,setNote] = useState(draft.note)
  const [prescriptions,setPrescriptions] = useState(draft.prescriptions)
  const [noteDecision,setNoteDecision] = useState<ReviewDecision>('approve')
  const [prescriptionDecision,setPrescriptionDecision] = useState<ReviewDecision>('discard')
  const status = useDialogStatus()
  const missing = prescriptions.some(item => !item.medication.trim() || !item.dose.trim() || !item.route.trim() || !item.frequency.trim())
  const isApprovingPrescription = prescriptionDecision === 'approve' && prescriptions.length > 0

  function editPrescription(index: number, key: keyof PrescriptionFields, value: string) {
    setPrescriptions(previous => previous.map((item, position) => position === index ? {...item,[key]:value} : item))
  }

  async function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (isApprovingPrescription && missing) return
    status.reset()
    status.setBusy(true)
    try {
      await requests.review(draft.id,noteDecision,isApprovingPrescription ? 'approve' : 'discard',note,prescriptions)
      onReviewed()
    } catch (error) {
      status.setError(errorMessage(error))
    } finally {
      status.setBusy(false)
    }
  }

  return <form className="review-form stack" onSubmit={review}>
    <Panel title="Review draft" action={<Badge tone="info">{draft.provider}</Badge>}>
      {!!draft.warnings?.length && <aside className="notice notice-warning"><strong>Review needed</strong><ul>{draft.warnings.map((warning,index) => <li key={index}>{warning}</li>)}</ul></aside>}
      <div className="stack fields">
        {Object.entries(noteLabels).map(([key,label]) => <label key={key}>{label}
          <textarea rows={2} value={note[key as keyof NoteFields] || ''} onChange={event => setNote({...note,[key]:event.target.value})}/>
        </label>)}
        <label>Note decision<select value={noteDecision} onChange={event => setNoteDecision(event.target.value as ReviewDecision)}>
          <option value="approve">Approve note</option><option value="discard">Discard note</option>
        </select></label>
      </div>
    </Panel>
    <Panel title="Prescription draft" action={<button type="button" className="button subtle compact" onClick={() => setPrescriptions(previous => [...previous,{...blankPrescription}])}>Add item</button>}>
      {prescriptions.length === 0 ? <Empty>No prescription fields were captured.</Empty> : <div className="prescription-drafts">
        {prescriptions.map((item,index) => <fieldset className="prescription-draft" key={index}>
          <legend>Medication {index + 1}</legend>
          <div className="form-grid">
            {Object.entries(prescriptionLabels).map(([key,label]) => {
              const field = key as keyof typeof prescriptionLabels
              const required = ['medication','dose','route','frequency'].includes(field)
              return <label key={key} className={field === 'instructions' ? 'span-2' : undefined}>
                <span>{label} {required && !item[field].trim() && <Badge tone="warn">Verify</Badge>}</span>
                <input required={isApprovingPrescription && required} value={item[field]} onChange={event => editPrescription(index,field,event.target.value)}/>
              </label>
            })}
          </div>
          {item.source && <blockquote><small>Transcript excerpt</small>{item.source}</blockquote>}
          <button type="button" className="button text-button" onClick={() => setPrescriptions(previous => previous.filter((_,position) => position !== index))}>Remove item</button>
        </fieldset>)}
        <label>Prescription decision<select value={prescriptionDecision} onChange={event => setPrescriptionDecision(event.target.value as ReviewDecision)}>
          <option value="discard">Discard prescription draft</option><option value="approve">Approve prescription draft</option>
        </select></label>
      </div>}
      {isApprovingPrescription && missing && <p className="inline-note">Confirm missing medication, dose, route, or frequency before approval.</p>}
      <Status error={status.error}/>
      <div className="button-row review-controls"><button className="button primary" disabled={status.busy || (isApprovingPrescription && missing)}>
        {status.busy ? 'Saving review…' : 'Save review'}
      </button></div>
    </Panel>
  </form>
}

function Scribe({config,visit,onApproved}: {config: Config;visit: Visit;onApproved: () => void}) {
  const [transcript,setTranscript] = useState('')
  const [rawTranscript,setRawTranscript] = useState('')
  const [draft,setDraft] = useState<Draft>()
  const [recording,setRecording] = useState(false)
  const [seconds,setSeconds] = useState(0)
  const [working,setWorking] = useState('')
  const [error,setError] = useState('')
  const [completed,setCompleted] = useState('')
  const recorder = useRef<Awaited<ReturnType<typeof beginAudio>> | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const mounted = useRef(false)
  const voiceConfigured = /^(aws|aws[- ]transcribe|transcribe|amazon[- ]transcribe)$/i.test(config.speechProvider)
  const voiceUsable = voiceConfigured && audioSupported()
  const maxSeconds = recordingLimit(config.limits.audioBytes)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      recorder.current?.cancel()
      window.clearInterval(timer.current)
    }
  },[])

  async function stopRecording() {
    const active = recorder.current
    if (!active) return
    recorder.current = null
    window.clearInterval(timer.current)
    setRecording(false)
    setWorking('Transcribing…')
    try {
      const result = await requests.transcribe(visit.id,await active.finish())
      if (!result.transcript.trim()) throw new Error('No speech was recognised. Try a shorter recap or paste the transcript.')
      if (mounted.current) {
        setRawTranscript(previous => [previous,result.transcript].filter(Boolean).join('\n'))
        setTranscript(previous => [previous,result.transcript].filter(Boolean).join('\n'))
      }
    } catch (error) {
      if (mounted.current) setError(errorMessage(error))
    } finally {
      if (mounted.current) setWorking('')
    }
  }

  async function startRecording() {
    setWorking('Opening microphone…')
    setError('')
    try {
      const device = await beginAudio(maxSeconds)
      if (!mounted.current) { device.cancel(); return }
      recorder.current = device
      setSeconds(0)
      setRecording(true)
      let elapsed = 0
      timer.current = window.setInterval(() => {
        elapsed += 1
        setSeconds(elapsed)
        if (elapsed >= maxSeconds) void stopRecording()
      }, 1000)
    } catch (error) {
      if (mounted.current) setError(errorMessage(error))
    } finally {
      if (mounted.current) setWorking('')
    }
  }

  async function generate() {
    setError('')
    setCompleted('')
    setWorking('Preparing draft…')
    try {
      const result = await requests.draft(visit.id,rawTranscript || transcript,transcript)
      if (mounted.current) setDraft(result.draft)
    } catch (error) {
      if (mounted.current) setError(errorMessage(error))
    } finally {
      if (mounted.current) setWorking('')
    }
  }

  return <div className="stack" id="scribe">
    <Panel title="Visit scribe" action={<Badge tone="info">Doctor review</Badge>}>
      <p className="section-description">Dictate the current visit, or paste a recap. Review the draft before it becomes part of the record.</p>
      <div className="button-row voice-controls">
        <button type="button" className={`button ${recording ? 'recording' : 'subtle'}`} disabled={(!voiceUsable && !recording) || !!working || !!draft} onClick={() => void (recording ? stopRecording() : startRecording())}>
          <span className="record-dot" aria-hidden="true"/> {recording ? `Stop recording · 0:${String(seconds).padStart(2,'0')}` : 'Start recording'}
        </button>
        <button type="button" className="button text-button" disabled={recording || !!working || !!draft}
          onClick={() => { setTranscript(demoTranscript); setRawTranscript(demoTranscript); setCompleted(''); setError('') }}>Use sample</button>
      </div>
      {!voiceUsable && <p className="inline-note">{voiceConfigured ? 'Microphone capture requires a supported browser and HTTPS.' : 'Microphone transcription is available when AWS Transcribe is configured.'} You can paste or use the sample here.</p>}
      <label className="stack-label">Current transcript<textarea rows={7} maxLength={6000} value={transcript} onChange={event => setTranscript(event.target.value)} disabled={!!working || !!draft} placeholder="History, findings, assessment, plan and follow-up…"/></label>
      {rawTranscript && <details className="disclosure"><summary>Original transcript</summary><p className="transcript-text">{rawTranscript}</p></details>}
      <Status error={error} success={completed}/>
      <div className="button-row review-controls">
        <button className="button primary" type="button" disabled={!transcript.trim() || recording || !!working || !!draft} onClick={() => void generate()}>{working || 'Draft note'}</button>
      </div>
    </Panel>
    {draft && <StructuredReview key={draft.id} draft={draft} onReviewed={() => {
      setDraft(undefined)
      setTranscript('')
      setRawTranscript('')
      setCompleted('Review recorded.')
      onApproved()
    }}/>}
  </div>
}

export function DoctorWorkspace({config,detail,visit,onApproved}: {config:Config;detail:PatientDetail;visit:Visit;onApproved:()=>void}) {
  const [tab,setTab] = useState<'visit'|'history'>('visit')
  const [brief,setBrief] = useState<Brief>()
  const [sourceId,setSourceId] = useState('')
  const status = useDialogStatus()
  const visitReports = detail.reports.filter(item => item.visitId === visit.id)
  const earlier = sortVisits(detail.visits)
  const currentIndex = earlier.findIndex(item => item.id === visit.id)
  const precedingVisits = currentIndex >= 0 ? earlier.slice(currentIndex + 1) : []
  const earlierIds = new Set(precedingVisits.map(item => item.id))
  const lastNote = [...detail.notes].filter(item => earlierIds.has(item.visitId)).sort((a,b) => b.date.localeCompare(a.date) || (b.createdAt || '').localeCompare(a.createdAt || ''))[0]
  const previousPrescriptionVisit = precedingVisits.find(item =>
    detail.prescriptions.some(prescription => prescription.visitId === item.id))
  const lastPrescriptions = previousPrescriptionVisit
    ? detail.prescriptions.filter(item => item.visitId === previousPrescriptionVisit.id)
    : []
  const currentNotes = detail.notes.filter(item => item.visitId === visit.id)
  const currentPrescriptions = detail.prescriptions.filter(item => item.visitId === visit.id)

  useEffect(() => {
    if (tab === 'history' && sourceId) document.getElementById('source-' + sourceId)?.scrollIntoView({behavior:'smooth',block:'start'})
  },[tab,sourceId])

  async function makeBrief() {
    status.setBusy(true)
    status.reset()
    try { setBrief(await requests.brief(visit.id)) }
    catch (error) { status.setError(errorMessage(error)) }
    finally { status.setBusy(false) }
  }

  return <div className="stack">
    <nav className="tabs" aria-label="Patient record">
      <button type="button" className={tab === 'visit' ? 'active' : ''} aria-pressed={tab === 'visit'} onClick={() => setTab('visit')}>Visit workspace</button>
      <button type="button" className={tab === 'history' ? 'active' : ''} aria-pressed={tab === 'history'} onClick={() => {setSourceId('');setTab('history')}}>Full history</button>
    </nav>
    <div hidden={tab !== 'visit'}>
      <div className="doctor-grid">
        <div className="stack">
          <Panel title="Current results" action={<Badge>{displayDate(visit.date)}</Badge>}>
            <ReportCards reports={visitReports} templates={config.templates}/>
          </Panel>
          <Panel title="Previous approved visit">
            {lastNote ? <NoteCard note={lastNote} title="Last approved note"/> : <Empty>No earlier approved note recorded.</Empty>}
            {previousPrescriptionVisit && <details className="disclosure">
              <summary>Previous prescription</summary>
              <p className="inline-note">Visit on {displayDate(previousPrescriptionVisit.date)}</p>
              <PrescriptionList items={lastPrescriptions}/>
            </details>}
          </Panel>
          <Panel title="Pre-visit briefing" action={<button className="button compact subtle" type="button" disabled={status.busy} onClick={() => void makeBrief()}>{status.busy ? 'Generating…' : brief ? 'Refresh' : 'Generate'}</button>}>
            <Status error={status.error}/>
            {brief ? <><Badge tone="info">{brief.provider}</Badge>
              {brief.items.length ? <ul className="brief-list">{brief.items.map((item,index) => <li key={item.sourceId + index}>
                <p>{item.text}</p><button type="button" className="text-link" onClick={() => {setSourceId(item.sourceId);setTab('history')}}>View source ↗</button>
              </li>)}</ul> : <Empty>No approved sources for this visit yet.</Empty>}
            </> : <Empty>Generate a briefing from this patient’s previous note and results.</Empty>}
          </Panel>
        </div>
        <div className="stack">
          <Scribe config={config} visit={visit} onApproved={onApproved}/>
          {(currentNotes.length > 0 || currentPrescriptions.length > 0) && <Panel title="Approved on this visit">
            <div className="stack">{currentNotes.map(note => <NoteCard key={note.id} note={note}/>)}{currentPrescriptions.length > 0 && <PrescriptionList items={currentPrescriptions}/>}</div>
          </Panel>}
        </div>
      </div>
    </div>
    {tab === 'history' && <div className="stack">
      <Suspense fallback={<Panel title="Measurement trends"><Empty>Loading chart…</Empty></Panel>}><TrendPanel detail={detail} templates={config.templates}/></Suspense>
      <Panel title="Visit history">
        {!detail.visits.length ? <Empty>No visit history.</Empty> : <div className="timeline">
          {sortVisits(detail.visits).map(item => <section className="timeline-entry" key={item.id} id={`source-${item.id}`}>
            <header><h3>{item.reason}</h3><span>{displayDate(item.date)}</span></header>
            {detail.notes.filter(note => note.visitId === item.id).map(note => <NoteCard key={note.id} note={note} linkable/>)}
            <PrescriptionList linkable items={detail.prescriptions.filter(prescription => prescription.visitId === item.id)}/>
            <ReportCards reports={detail.reports.filter(report => report.visitId === item.id)} templates={config.templates} linkable/>
          </section>)}
        </div>}
      </Panel>
    </div>}
  </div>
}
