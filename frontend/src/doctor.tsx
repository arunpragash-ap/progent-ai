import {Suspense,lazy,useEffect,useRef,useState} from 'react'
import type {FormEvent} from 'react'
import {createPortal} from 'react-dom'
import {requests,errorMessage} from './api'
import {audioSupported,beginAudio,recordingLimit} from './audio'
import {Badge,Empty,NoteCard,Panel,PrescriptionList,ReportCards,Status,displayDate,sortVisits,useDialogStatus} from './components'
import {blankPrescription,noteLabels,prescriptionLabels} from './types'
import type {Brief,Config,Draft,NoteFields,PatientDetail,PrescriptionFields,ReviewDecision,Visit,WordingSuggestion} from './types'

const TrendPanel = lazy(() => import('./trend'))

const demoTranscript = [
  'History: Here for a scheduled blood pressure follow-up.',
  'Symptoms: No dizziness or chest pain today.',
  'Findings: Blood pressure readings were reviewed at this visit.',
  'Assessment: Hypertension follow-up.',
  'Plan: Review the pending lab result when it is available.',
  'Prescription: Demo medication A 5 mg oral once daily for 14 days.',
  'Follow-up: Bring the blood pressure log to the next visit.',
].join('\n')

function StructuredReview({draft,regenerating,onCorrect,onReviewed}: {
  draft: Draft; regenerating: boolean; onCorrect: (suggestion: WordingSuggestion) => void; onReviewed: () => void
}) {
  const [note,setNote] = useState(draft.note)
  const [prescriptions,setPrescriptions] = useState(draft.prescriptions.length ? draft.prescriptions : [{...blankPrescription}])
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
    if (regenerating || (isApprovingPrescription && missing)) return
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
      {!!draft.corrections?.length && <details className="disclosure" open>
        <summary>Suggested wording</summary>
        <ul className="plain-list">{draft.corrections.map(suggestion => <li className="wording-suggestion" key={suggestion.source}>
          <span><s>{suggestion.source}</s> → <strong>{suggestion.replacement}</strong></span>
          <button type="button" className="button subtle compact" disabled={status.busy || regenerating}
            onClick={() => onCorrect(suggestion)}>Use wording and redraft</button>
        </li>)}</ul>
      </details>}
      <div className="table-scroll">
        <table className="data-table edit-note-table">
          <tbody>{Object.entries(noteLabels).map(([key,label]) => <tr key={key}>
            <th scope="row"><label htmlFor={`review-${key}`}>{label}</label></th>
            <td><textarea id={`review-${key}`} rows={1} value={note[key as keyof NoteFields] || ''}
              disabled={regenerating} onChange={event => setNote({...note,[key]:event.target.value})}/></td>
          </tr>)}</tbody>
        </table>
      </div>
    </Panel>
    <Panel title="Prescription draft" action={<button type="button" className="button subtle compact"
      disabled={regenerating || prescriptions.length >= 12}
      onClick={() => setPrescriptions(previous => [...previous,{...blankPrescription}])}>Add medication</button>}>
      {!draft.prescriptions.length && <p className="inline-note">No prescription was captured. Enter a medication below if needed.</p>}
      <div className="table-scroll">
        <table className="data-table edit-prescription-table">
          <thead><tr>{Object.values(prescriptionLabels).map(label => <th key={label} scope="col">{label}</th>)}
            <th scope="col">Source</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{prescriptions.map((item,index) => <tr key={index}>
            {Object.entries(prescriptionLabels).map(([key,label]) => {
              const field = key as keyof typeof prescriptionLabels
              const required = ['medication','dose','route','frequency'].includes(field)
              return <td key={key}><input aria-label={`${label} for item ${index + 1}`}
                aria-invalid={required && !item[field].trim() ? true : undefined}
                placeholder={required ? 'Verify' : undefined} required={isApprovingPrescription && required}
                disabled={regenerating} value={item[field]} onChange={event => editPrescription(index,field,event.target.value)}/></td>
            })}
            <td>{item.source ? <details className="rx-evidence"><summary>Transcript</summary><p>{item.source}</p></details> : '—'}</td>
            <td><button type="button" className="button compact text-button" aria-label={`Remove medication ${index + 1}`} disabled={regenerating}
              onClick={() => setPrescriptions(previous => previous.filter((_,position) => position !== index))}>Remove</button></td>
          </tr>)}</tbody>
        </table>
      </div>
      {isApprovingPrescription && missing && <p className="inline-note">Confirm missing medication, dose, route, or frequency before approval.</p>}
      <Status error={status.error}/>
      <div className="review-actions">
        <label>Note decision<select value={noteDecision} onChange={event => setNoteDecision(event.target.value as ReviewDecision)}>
          <option value="approve">Approve note</option><option value="discard">Discard note</option>
        </select></label>
        {!!prescriptions.length && <label>Prescription decision<select value={prescriptionDecision} onChange={event => setPrescriptionDecision(event.target.value as ReviewDecision)}>
          <option value="discard">Discard prescription draft</option><option value="approve">Approve prescription draft</option>
        </select></label>}
        <button className="button primary compact" disabled={status.busy || regenerating || (isApprovingPrescription && missing)}>
          {status.busy ? 'Saving review…' : 'Save review'}
        </button>
      </div>
    </Panel>
  </form>
}

function Scribe({config,visit,onApproved,toolbarSlot,reviewSlot}: {
  config: Config; visit: Visit; onApproved: () => void; toolbarSlot: HTMLDivElement | null; reviewSlot: HTMLDivElement | null
}) {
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

  useEffect(() => {
    if (draft && reviewSlot) reviewSlot.scrollIntoView({behavior:'smooth',block:'start'})
  },[draft,reviewSlot])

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

  async function generate(suggestion?: WordingSuggestion) {
    setError('')
    setCompleted('')
    setWorking('Preparing draft…')
    try {
      const original = rawTranscript || transcript
      const edited = suggestion ? transcript.replace(suggestion.source, () => suggestion.replacement) : transcript
      if (suggestion && draft) {
        await requests.review(draft.id,'discard','discard',draft.note,[])
        if (!mounted.current) return
        setDraft(undefined)
        setRawTranscript(original)
        setTranscript(edited)
      }
      const result = await requests.draft(visit.id,original,edited)
      if (mounted.current) setDraft(result.draft)
    } catch (error) {
      if (mounted.current) setError(errorMessage(error))
    } finally {
      if (mounted.current) setWorking('')
    }
  }

  const toolbar = <div className="button-row voice-controls" aria-label="Recording controls">
    <button type="button" className={`button compact ${recording ? 'recording' : 'subtle'}`}
      disabled={(!voiceUsable && !recording) || !!working || !!draft} onClick={() => void (recording ? stopRecording() : startRecording())}>
      <span className="record-dot" aria-hidden="true"/> {recording ? `Stop recording · 0:${String(seconds).padStart(2,'0')}` : 'Start recording'}
    </button>
    <button type="button" className="button compact text-button" disabled={recording || !!working || !!draft}
      onClick={() => {setTranscript(demoTranscript); setRawTranscript(demoTranscript); setCompleted(''); setError(''); document.getElementById('scribe')?.scrollIntoView({behavior:'smooth',block:'start'})}}>Use sample</button>
    <button type="button" className="button primary compact" disabled={!transcript.trim() || recording || !!working || !!draft}
      onClick={() => void generate()}>{working || 'Draft note'}</button>
  </div>

  const review = draft && <StructuredReview key={draft.id} draft={draft} regenerating={!!working}
    onCorrect={suggestion => void generate(suggestion)} onReviewed={() => {
    setDraft(undefined)
    setTranscript('')
    setRawTranscript('')
    setCompleted('Review recorded.')
    onApproved()
  }}/>

  return <div className="stack" id="scribe">
    <Panel title="Visit scribe" action={<Badge tone="info">Doctor review</Badge>}>
      {toolbarSlot ? createPortal(toolbar,toolbarSlot) : toolbar}
      {!voiceUsable && <p className="inline-note">{voiceConfigured ? 'Microphone capture requires a supported browser and HTTPS.' : 'Paste a recap or try the sample. Transcribe enables recording.'}</p>}
      <label className="stack-label">Current transcript<textarea rows={4} maxLength={6000} value={transcript} onChange={event => setTranscript(event.target.value)} disabled={!!working || !!draft} placeholder="History, symptoms, findings, assessment and plan…"/></label>
      {rawTranscript && rawTranscript !== transcript && <details className="disclosure"><summary>Original transcript</summary><p className="transcript-text">{rawTranscript}</p></details>}
      <Status error={error} success={completed}/>
    </Panel>
    {review && (reviewSlot ? createPortal(review,reviewSlot) : review)}
  </div>
}

export function DoctorWorkspace({config,detail,visit,onApproved,toolbarSlot,onSelectVisit}: {
  config:Config; detail:PatientDetail; visit:Visit; onApproved:()=>void; toolbarSlot:HTMLDivElement|null; onSelectVisit:(id:string)=>void
}) {
  const [history,setHistory] = useState(false)
  const [brief,setBrief] = useState<Brief>()
  const [sourceId,setSourceId] = useState('')
  const [reviewSlot,setReviewSlot] = useState<HTMLDivElement|null>(null)
  const status = useDialogStatus()
  const visitReports = detail.reports.filter(item => item.visitId === visit.id)
  const visits = sortVisits(detail.visits)
  const currentIndex = visits.findIndex(item => item.id === visit.id)
  const preceding = currentIndex >= 0 ? visits.slice(currentIndex + 1) : []
  const earlierIds = new Set(preceding.map(item => item.id))
  const lastNote = [...detail.notes].filter(item => earlierIds.has(item.visitId)).sort((a,b) => b.date.localeCompare(a.date) || (b.createdAt || '').localeCompare(a.createdAt || ''))[0]
  const previousPrescriptionVisit = preceding.find(item => detail.prescriptions.some(prescription => prescription.visitId === item.id))
  const lastPrescriptions = previousPrescriptionVisit ? detail.prescriptions.filter(item => item.visitId === previousPrescriptionVisit.id) : []
  const currentNotes = detail.notes.filter(item => item.visitId === visit.id)
  const currentPrescriptions = detail.prescriptions.filter(item => item.visitId === visit.id)

  useEffect(() => {
    if (history && sourceId) document.getElementById(sourceId)?.scrollIntoView({behavior:'smooth',block:'start'})
  },[history,sourceId])

  useEffect(() => {
    if (!config.autoHistorySummary) return
    let active = true
    status.setBusy(true)
    requests.brief(visit.id).then(value => {if (active) setBrief(value)})
      .catch(error => {if (active) status.setError(errorMessage(error))})
      .finally(() => {if (active) status.setBusy(false)})
    return () => {active = false}
  },[config.autoHistorySummary,visit.id])

  async function makeBrief() {
    status.setBusy(true)
    status.reset()
    try { setBrief(await requests.brief(visit.id)) }
    catch (error) { status.setError(errorMessage(error)) }
    finally { status.setBusy(false) }
  }

  function revealSource(id:string) {
    if (history && sourceId === id) document.getElementById(id)?.scrollIntoView({behavior:'smooth',block:'start'})
    setSourceId(id)
    setHistory(true)
  }

  const historyToggle = <button type="button" className="button compact subtle history-toggle" aria-expanded={history} aria-controls="inline-visit-history"
    onClick={() => {if (history) {setHistory(false);setSourceId('')} else revealSource('inline-visit-history')}}>{history ? 'Hide previous history' : 'See previous history'}</button>

  return <div className="doctor-workspace stack">
    <div className="doctor-grid">
      <div className="stack">
        <Panel title="Patient history summary" action={<div className="button-row compact-actions">
          {brief && <Badge tone="info">{brief.provider === 'bedrock' ? 'AI-selected sources' : brief.provider}</Badge>}
          <button className="button compact subtle" type="button" disabled={status.busy} onClick={() => void makeBrief()}>
            {status.busy ? 'Loading…' : brief ? 'Refresh summary' : 'Generate summary'}
          </button>
        </div>}>
          <Status error={status.error}/>
          {brief?.items.length ? <ul className="brief-list">{brief.items.map((item,index) =>
            <li key={item.sourceId}><span>{item.text}</span>{' '}
              <button type="button" className="citation" aria-label={`View source ${index + 1} · ${item.label}`}
                onClick={() => revealSource('source-' + item.sourceId)}>
                [{index + 1}] {item.label} · {displayDate(item.date)}
              </button>
            </li>
          )}</ul> : <Empty>{status.busy ? 'Retrieving the approved history…' : 'No approved sources to summarize for this visit.'}</Empty>}
        </Panel>
        <Panel title="Current results" action={<Badge>{displayDate(visit.date)}</Badge>}>
          <ReportCards reports={visitReports} templates={config.templates} attachments={detail.attachments} compact/>
        </Panel>
      </div>
      <div className="stack">
        <Scribe config={config} visit={visit} onApproved={onApproved} toolbarSlot={toolbarSlot} reviewSlot={reviewSlot}/>
        {(lastNote || previousPrescriptionVisit) && <Panel title="Previous visit">
          {lastNote && <div className="summary-line">
            <strong>Last approved note</strong><span>{displayDate(lastNote.date)}</span>
            <button type="button" className="text-link" onClick={() => revealSource('source-' + lastNote.id)}>Read note below</button>
          </div>}
          {!!lastPrescriptions.length && <details className="disclosure"><summary>Previous prescription · {displayDate(previousPrescriptionVisit?.date)}</summary><PrescriptionList items={lastPrescriptions}/></details>}
        </Panel>}
        {(currentNotes.length > 0 || currentPrescriptions.length > 0) && <Panel title="Approved on this visit">
          <div className="stack">{currentNotes.map(note => <NoteCard key={note.id} note={note}/>)}{currentPrescriptions.length > 0 && <PrescriptionList items={currentPrescriptions}/>}</div>
        </Panel>}
      </div>
    </div>
    <div className="review-slot" ref={setReviewSlot}/>
    {toolbarSlot ? createPortal(historyToggle,toolbarSlot) : historyToggle}
    {history && <div id="inline-visit-history" className="stack">
      <Panel title="Visit history">
        <div className="timeline">{visits.map(item =>
          <section className="timeline-entry" key={item.id} id={`source-${item.id}`}>
            <header><h3>{item.reason}</h3><div className="button-row compact-actions">
              <span>{displayDate(item.date)}</span>
              {item.id === visit.id ? <Badge>Selected visit</Badge> : <button type="button" className="button compact text-button" onClick={() => onSelectVisit(item.id)}>Open visit workspace</button>}
            </div></header>
            {detail.notes.filter(note => note.visitId === item.id).map(note => <NoteCard key={note.id} note={note} linkable/>)}
            {detail.prescriptions.some(prescription => prescription.visitId === item.id) && <PrescriptionList linkable items={detail.prescriptions.filter(prescription => prescription.visitId === item.id)}/>}
            <ReportCards reports={detail.reports.filter(report => report.visitId === item.id)} templates={config.templates} attachments={detail.attachments} linkable/>
          </section>
        )}</div>
      </Panel>
      <Suspense fallback={<Panel title="Measurement trends"><Empty>Loading chart…</Empty></Panel>}><TrendPanel detail={detail} templates={config.templates}/></Suspense>
    </div>}
  </div>
}
