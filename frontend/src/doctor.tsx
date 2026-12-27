import {Suspense,lazy,useEffect,useRef,useState} from 'react'
import type {FormEvent} from 'react'
import {createPortal} from 'react-dom'
import {requests,errorMessage} from './api'
import {audioSupported,beginAudio,recordingLimit} from './audio'
import {Badge,Empty,NoteCard,Panel,PrescriptionList,ReportCards,Status,displayDate,sortVisits,useDialogStatus} from './components'
import {noteLabels,prescriptionLabels} from './types'
import type {Brief,Config,NoteFields,PatientDetail,PrescriptionFields,ReviewDecision,Visit,WordingSuggestion} from './types'
import {blankMedication,editVisitDraft} from './visit-draft'
import type {VisitDraft} from './visit-draft'

const TrendPanel = lazy(() => import('./trend'))

const demoTranscript = [
  'The patient returns for a scheduled hypertension review.',
  'The patient denies dizziness and chest pain.',
  'Blood pressure today is 140 over 90.',
  'My assessment is a scheduled hypertension follow-up.',
  'The plan is to review the pending lab result.',
  'For today’s prescription, prescribe Demo medication A five milligrams by mouth once daily for fourteen days.',
  'Follow up in four weeks and bring the blood pressure log.',
].join(' ')

function StructuredReview({review,busy,stale,saving,error,onEdit,onCorrect,onReview}: {
  review: VisitDraft; busy: boolean; stale: boolean; saving: boolean; error: string
  onEdit: (update: (current: VisitDraft) => VisitDraft) => void
  onCorrect: (suggestion: WordingSuggestion) => void
  onReview: (noteDecision: ReviewDecision, prescriptionDecision: ReviewDecision) => void
}) {
  const {draft,note,medications} = review
  const [noteDecision,setNoteDecision] = useState<ReviewDecision>('approve')
  const [prescriptionChoice,setPrescriptionChoice] = useState<{draftId:string;value:ReviewDecision}>()
  const manualId = useRef(0)
  const prescriptionDecision = prescriptionChoice?.draftId === draft.id ? prescriptionChoice.value : 'discard'
  const missing = medications.some(({fields}) => !fields.medication.trim() || !fields.dose.trim() || !fields.route.trim() || !fields.frequency.trim())
  const isApprovingPrescription = prescriptionDecision === 'approve' && medications.length > 0
  const tooMany = medications.length > 12
  const cannotSave = busy || stale || (isApprovingPrescription && (missing || tooMany))

  function editPrescription(rowId: string, key: keyof PrescriptionFields, value: string) {
    onEdit(previous => ({...previous,medications:previous.medications.map(row =>
      row.id === rowId ? {...row,fields:{...row.fields,[key]:value}} : row)}))
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!cannotSave) onReview(noteDecision,isApprovingPrescription ? 'approve' : 'discard')
  }

  return <form className="review-form stack" onSubmit={submit}>
    <Panel title="Review draft" action={<Badge tone="info">{draft.provider}</Badge>}>
      {!!draft.warnings?.length && <aside className="notice notice-warning"><strong>Review needed</strong><ul>{draft.warnings.map((warning,index) => <li key={index}>{warning}</li>)}</ul></aside>}
      {!!draft.corrections?.length && <details className="disclosure" open>
        <summary>Suggested wording</summary>
        <ul className="plain-list">{draft.corrections.map(suggestion => <li className="wording-suggestion" key={suggestion.source}>
          <span><s>{suggestion.source}</s> → <strong>{suggestion.replacement}</strong></span>
          <button type="button" className="button subtle compact" disabled={busy || stale}
            onClick={() => onCorrect(suggestion)}>Use wording and redraft</button>
        </li>)}</ul>
      </details>}
      <div className="table-scroll">
        <table className="data-table edit-note-table">
          <tbody>{Object.entries(noteLabels).map(([key,label]) => <tr key={key}>
            <th scope="row"><label htmlFor={`review-${key}`}>{label}</label></th>
            <td><textarea id={`review-${key}`} rows={1} maxLength={1600} value={note[key as keyof NoteFields] || ''}
              disabled={busy} onChange={event => {
                const value = event.target.value
                onEdit(previous => ({...previous,note:{...previous.note,[key]:value}}))
              }}/></td>
          </tr>)}</tbody>
        </table>
      </div>
    </Panel>
    <Panel title="Prescription draft" action={<button type="button" className="button subtle compact"
      disabled={busy || medications.length >= 12}
      onClick={() => {
        const row = blankMedication(`manual-${++manualId.current}`)
        onEdit(previous => ({...previous,medications:[...previous.medications,row]}))
      }}>Add medication</button>}>
      {!draft.prescriptions.length && <p className="inline-note">No prescription was captured. Enter a medication below if needed.</p>}
      <div className="table-scroll">
        <table className="data-table edit-prescription-table">
          <thead><tr>{Object.values(prescriptionLabels).map(label => <th key={label} scope="col">{label}</th>)}
            <th scope="col">Source</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{medications.map(({id,fields:item,generated},index) => <tr key={id}>
            {Object.entries(prescriptionLabels).map(([key,label]) => {
              const field = key as keyof typeof prescriptionLabels
              const required = ['medication','dose','route','frequency'].includes(field)
              return <td key={key}><input aria-label={`${label} for item ${index + 1}`}
                aria-invalid={required && !item[field].trim() ? true : undefined}
                placeholder={required ? 'Verify' : undefined} required={isApprovingPrescription && required}
                disabled={busy} value={item[field]} onChange={event => editPrescription(id,field,event.target.value)}/></td>
            })}
            <td>{item.source ? <details className="rx-evidence"><summary>Transcript</summary><p>{item.source}</p></details> : '—'}</td>
            <td><button type="button" className="button compact text-button" aria-label={`Remove medication ${index + 1}`} disabled={busy}
              onClick={() => onEdit(previous => ({...previous,medications:previous.medications.filter(row => row.id !== id),
                removed:generated ? [...previous.removed,generated] : previous.removed}))}>Remove</button></td>
          </tr>)}</tbody>
        </table>
      </div>
      {isApprovingPrescription && missing && <p className="inline-note">Confirm missing medication, dose, route, or frequency before approval.</p>}
      {isApprovingPrescription && tooMany && <p className="inline-note">Remove rows until there are at most 12 medications.</p>}
      {stale && <p className="inline-note">Update the draft with the current transcript before saving.</p>}
      <Status error={error}/>
      <div className="review-actions">
        <label>Note decision<select value={noteDecision} disabled={busy} onChange={event => setNoteDecision(event.target.value as ReviewDecision)}>
          <option value="approve">Approve note</option><option value="discard">Discard note</option>
        </select></label>
        {!!medications.length && <label>Prescription decision<select value={prescriptionDecision} disabled={busy}
          onChange={event => setPrescriptionChoice({draftId:draft.id,value:event.target.value as ReviewDecision})}>
          <option value="discard">Discard prescription draft</option><option value="approve">Approve prescription draft</option>
        </select></label>}
        <button className="button primary compact" disabled={cannotSave}>
          {saving ? 'Saving review…' : 'Save review'}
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
  const [review,setReview] = useState<VisitDraft>()
  const [recording,setRecording] = useState(false)
  const [seconds,setSeconds] = useState(0)
  const [working,setWorking] = useState('')
  const [error,setError] = useState('')
  const [reviewError,setReviewError] = useState('')
  const [completed,setCompleted] = useState('')
  const recorder = useRef<Awaited<ReturnType<typeof beginAudio>> | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const mounted = useRef(false)
  const voiceConfigured = /^(aws|aws[- ]transcribe|transcribe|amazon[- ]transcribe)$/i.test(config.speechProvider)
  const voiceUsable = voiceConfigured && audioSupported()
  const maxSeconds = recordingLimit(config.limits.audioBytes)
  const reviewReady = !!review
  const stale = !!review && review.draft.transcript !== transcript.trim()

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      recorder.current?.cancel()
      window.clearInterval(timer.current)
    }
  },[])

  useEffect(() => {
    if (reviewReady && reviewSlot) reviewSlot.scrollIntoView({behavior:'smooth',block:'start'})
  },[reviewReady,reviewSlot])

  async function prepareDraft(original: string, current: string) {
    const normalizedOriginal = original.trim()
    const normalizedCurrent = current.trim()
    const previousOriginal = review?.draft.rawTranscript
    const appended = previousOriginal && normalizedOriginal.startsWith(`${previousOriginal}\n`)
      ? normalizedOriginal.slice(previousOriginal.length + 1) : ''
    setRawTranscript(normalizedOriginal)
    setTranscript(normalizedCurrent)
    setWorking('Preparing draft…')
    const {draft} = await requests.draft(visit.id,normalizedOriginal,normalizedCurrent,review?.draft.id)
    if (mounted.current) setReview(previous => editVisitDraft(draft,previous,appended))
  }

  async function stopRecording() {
    const active = recorder.current
    if (!active) return
    recorder.current = null
    window.clearInterval(timer.current)
    setRecording(false)
    setWorking('Transcribing…')
    setError('')
    setReviewError('')
    setCompleted('')
    try {
      const result = await requests.transcribe(visit.id,await active.finish())
      const clip = result.transcript.trim()
      if (!clip) throw new Error('No speech was recognised. Try a shorter recap or paste the transcript.')
      if (!mounted.current) return
      const original = [rawTranscript || transcript,clip].filter(Boolean).join('\n')
      const current = [transcript,clip].filter(Boolean).join('\n')
      await prepareDraft(original,current)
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

  async function generate(original: string, current: string) {
    setError('')
    setReviewError('')
    setCompleted('')
    try {
      await prepareDraft(original,current)
    } catch (error) {
      if (mounted.current) setError(errorMessage(error))
    } finally {
      if (mounted.current) setWorking('')
    }
  }

  async function saveReview(noteDecision: ReviewDecision, prescriptionDecision: ReviewDecision) {
    if (!review || recording || working || stale) return
    setReviewError('')
    setWorking('Saving review…')
    try {
      await requests.review(review.draft.id,noteDecision,prescriptionDecision,review.note,review.medications.map(row => row.fields))
      if (!mounted.current) return
      setReview(undefined)
      setTranscript('')
      setRawTranscript('')
      setCompleted('Review recorded.')
      onApproved()
    } catch (error) {
      if (mounted.current) setReviewError(errorMessage(error))
    } finally {
      if (mounted.current) setWorking('')
    }
  }

  const toolbar = <div className="button-row voice-controls" aria-label="Recording controls">
    <button type="button" className={`button compact ${recording ? 'recording' : 'subtle'}`}
      disabled={(!voiceUsable && !recording) || !!working} onClick={() => void (recording ? stopRecording() : startRecording())}>
      <span className="record-dot" aria-hidden="true"/> {recording ? `Stop recording · 0:${String(seconds).padStart(2,'0')}` : 'Start recording'}
    </button>
    <button type="button" className="button compact text-button" disabled={recording || !!working || !!review}
      onClick={() => void generate(demoTranscript,demoTranscript)}>Use sample</button>
    <button type="button" className="button primary compact" disabled={!transcript.trim() || recording || !!working}
      onClick={() => void generate(rawTranscript || transcript,transcript)}>{working || (review ? 'Update draft' : 'Draft note')}</button>
  </div>

  const editor = review && <StructuredReview review={review} busy={recording || !!working} stale={stale}
    saving={working === 'Saving review…'} error={reviewError}
    onEdit={update => setReview(previous => previous && update(previous))}
    onCorrect={suggestion => void generate(rawTranscript || transcript,transcript.replace(suggestion.source,() => suggestion.replacement))}
    onReview={(noteDecision,prescriptionDecision) => void saveReview(noteDecision,prescriptionDecision)}/>

  return <div className="stack" id="scribe">
    <Panel title="Visit scribe" action={<Badge tone="info">Doctor review</Badge>}>
      {toolbarSlot ? createPortal(toolbar,toolbarSlot) : toolbar}
      {!voiceUsable && <p className="inline-note">{voiceConfigured ? 'Microphone capture requires a supported browser and HTTPS.' : 'Paste a recap or try the sample. Transcribe enables recording.'}</p>}
      <label className="stack-label">Current transcript<textarea rows={4} maxLength={6000} value={transcript} onChange={event => setTranscript(event.target.value)} disabled={recording || !!working} placeholder="History, symptoms, findings, assessment and plan…"/></label>
      {rawTranscript && rawTranscript !== transcript && <details className="disclosure"><summary>Original transcript</summary><p className="transcript-text">{rawTranscript}</p></details>}
      <Status error={error} success={completed}/>
    </Panel>
    {editor && (reviewSlot ? createPortal(editor,reviewSlot) : editor)}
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
