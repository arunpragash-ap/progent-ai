import {useEffect,useState} from 'react'
import type {FormEvent} from 'react'
import {createRoot} from 'react-dom/client'
import {errorMessage,requests} from './api'
import {Badge,Empty,PatientBanner,PatientSelector,Status,VisitPicker,displayDate,sortVisits} from './components'
import {DoctorWorkspace} from './doctor'
import {AdminWorkspace,DeveloperWorkspace,LabWorkspace,ProfileForm,VisitForm} from './operations'
import {roleLabels} from './types'
import type {Config,DemoRole,Patient,PatientDetail,Role,Visit} from './types'
import './style.css'

function Wordmark() {
  return <span className="brand"><span className="brand-mark" aria-hidden="true"><i/><i/><i/></span><span>Rounds<small>OPD SCRIBE</small></span></span>
}

const roleText: Record<Role,string> = {
  doctor:'Dictate, review and approve visit notes',
  admin:'Register patients and open visits',
  lab:'Record lab results and reports',
  developer:'Inspect audit events and model traces',
}
const roleMarks: Record<Role,string> = {doctor:'Dr',admin:'Ad',lab:'La',developer:'De'}

function Login({config,onLogin}: {config: Config; onLogin: (role: Role) => void}) {
  const preferred = config.roles.find(item => item.role === 'doctor') || config.roles[0]
  const [role,setRole] = useState(preferred)
  const [username,setUsername] = useState(preferred?.username || '')
  const [password,setPassword] = useState(preferred?.password || '')
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)

  function choose(item: DemoRole) {
    setRole(item)
    setUsername(item.username)
    setPassword(item.password)
    setError('')
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try { onLogin((await requests.login(username,password)).role) }
    catch (error) { setError(errorMessage(error)) }
    finally { setBusy(false) }
  }

  return <main className="login-shell">
    <aside className="login-intro"><Wordmark/>
      <div className="intro-copy">
        <h1>OPD follow-up</h1>
        <p>Review the last visit, record what changed, and approve a new note for the next check-up.</p>
        <div className="intro-flow" aria-label="Clinical workflow">
          <span>Patient record</span><span>Visit dictation</span><span>Approved note</span>
        </div>
      </div>
      <p className="login-foot"><span aria-hidden="true"/> Fictional patient data only</p>
    </aside>
    <div className="login-main">
      <section className="login-card" aria-labelledby="login-title">
        <header><h2 id="login-title">Sign in to Rounds</h2><p>Choose a role to fill in its demo credentials.</p></header>
        <div className="role-grid" aria-label="Demo roles">
          {config.roles.map(item => <button type="button" className={role?.role === item.role ? 'active' : ''} key={item.role} disabled={busy} aria-pressed={role?.role === item.role} onClick={() => choose(item)}>
            <span className="role-icon" aria-hidden="true">{roleMarks[item.role]}</span>
            <span><strong>{item.label || roleLabels[item.role]}</strong><small>{roleText[item.role]}</small></span>
          </button>)}
        </div>
        <form className="stack fields" onSubmit={submit}>
          <label>Username<input required value={username} onChange={event => setUsername(event.target.value)} autoComplete="username"/></label>
          <label>Password<input required type="password" value={password} onChange={event => setPassword(event.target.value)} autoComplete="current-password"/></label>
          <Status error={error}/>
          <button className="button primary login-submit" disabled={busy || !role}>{busy ? 'Signing in…' : 'Sign in'}</button>
        </form>
      </section>
    </div>
  </main>
}

function PatientWorkspace({config,role}: {config: Config; role: Exclude<Role,'developer'>}) {
  const [patients,setPatients] = useState<Patient[]>([])
  const [patientId,setPatientId] = useState('')
  const [detail,setDetail] = useState<PatientDetail>()
  const [visitId,setVisitId] = useState('')
  const [adding,setAdding] = useState(false)
  const [opening,setOpening] = useState(false)
  const [error,setError] = useState('')
  const [listLoading,setListLoading] = useState(true)
  const [loading,setLoading] = useState(false)
  const [version,setVersion] = useState(0)
  const [assignment,setAssignment] = useState(0)
  const [toolbarSlot,setToolbarSlot] = useState<HTMLDivElement|null>(null)

  useEffect(() => {
    let active = true
    requests.patients().then(({patients: list}) => {
      if (!active) return
      setPatients(list)
      setPatientId(previous => previous || list[0]?.id || '')
    }).catch(error => { if (active) setError(errorMessage(error)) })
      .finally(() => {if (active) setListLoading(false)})
    return () => {active = false}
  },[assignment])

  useEffect(() => {
    if (!patientId) return
    let active = true
    setLoading(true)
    setError('')
    requests.patient(patientId).then(result => {
      if (!active) return
      setDetail(result)
      setVisitId(previous => result.visits.some(visit => visit.id === previous) ? previous : sortVisits(result.visits)[0]?.id || '')
    }).catch(error => { if (active) setError(errorMessage(error)) })
      .finally(() => {if (active) setLoading(false)})
    return () => {active = false}
  },[patientId,version])

  function select(id: string) {
    setAdding(false)
    setOpening(false)
    if (id === patientId) return
    setDetail(undefined)
    setVisitId('')
    setPatientId(id)
  }

  function refresh() {setVersion(previous => previous + 1)}

  function saved(patient: Patient) {
    select(patient.id)
    setAssignment(previous => previous + 1)
    refresh()
  }

  function opened(visit: Visit) {
    setVisitId(visit.id)
    setOpening(false)
    refresh()
  }

  const visit = detail?.visits.find(item => item.id === visitId) || sortVisits(detail?.visits || [])[0]
  return <main className={`workspace ${role === 'doctor' ? 'doctor-shell' : ''}`}>
    <aside className="workspace-aside">
      <PatientSelector patients={patients} selectedId={adding ? '' : patientId} onSelect={select}
        action={role === 'admin' ? <button type="button" className="button compact subtle" onClick={() => setAdding(true)}>New patient</button> : undefined}/>
    </aside>
    <div className="workspace-content">
      <Status error={error}/>
      {adding && role === 'admin' ? <ProfileForm onSaved={saved} onCancel={() => setAdding(false)}/> :
        !detail ? <div className="panel workspace-empty"><Empty>{listLoading || loading ? 'Loading patient records…' : 'Select a patient to open the record.'}</Empty></div> :
      <>
        <div className={role === 'doctor' ? 'doctor-sticky' : undefined}>
          <PatientBanner patient={detail.patient}>
            {role === 'lab' && <VisitPicker visits={detail.visits} id={visit?.id || ''} onSelect={setVisitId}/>}
            {role === 'doctor' && visit && <Badge>{displayDate(visit.date)} · {visit.reason}</Badge>}
            {role === 'doctor' && <button className="button subtle compact" type="button" onClick={() => setOpening(!opening)}>{opening ? 'Close visit form' : 'Open new visit'}</button>}
          </PatientBanner>
          {role === 'doctor' && visit && <div className="recording-slot" ref={setToolbarSlot}/>}
        </div>
        {opening && role === 'doctor' && <VisitForm patient={detail.patient} onOpened={opened} onCancel={() => setOpening(false)}/>}
        {role === 'admin' && <AdminWorkspace detail={detail} onSaved={saved} onOpened={opened}/>}
        {role === 'lab' && (visit ? <LabWorkspace key={visit.id} detail={detail} visit={visit} templates={config.templates} attachmentBytes={config.limits.attachmentBytes} imageExtractionProvider={config.imageExtractionProvider} onChanged={refresh}/> :
          <div className="panel workspace-empty"><Empty>Open a visit in the Admin or Doctor workspace before entering results.</Empty></div>)}
        {role === 'doctor' && (visit ? <DoctorWorkspace key={visit.id} config={config} detail={detail} visit={visit} onApproved={refresh} toolbarSlot={toolbarSlot} onSelectVisit={id => {setVisitId(id); window.scrollTo({top:0,behavior:'smooth'})}}/> :
          <div className="panel workspace-empty"><Empty>Open a visit to view its results and start dictation.</Empty></div>)}
      </>}
    </div>
  </main>
}

function App() {
  const [config,setConfig] = useState<Config>()
  const [role,setRole] = useState<Role | null>(null)
  const [error,setError] = useState('')
  const [initializing,setInitializing] = useState(true)

  async function initialize() {
    setError('')
    setInitializing(true)
    try {
      const [configuration,session] = await Promise.all([requests.config(),requests.session()])
      setConfig(configuration)
      setRole(session.role)
    } catch (error) {
      setError(errorMessage(error))
    } finally {
      setInitializing(false)
    }
  }
  useEffect(() => {void initialize()},[])

  async function switchRole() {
    setError('')
    try { await requests.logout(); setRole(null) }
    catch (error) { setError(errorMessage(error)) }
  }

  if (!config || initializing) return <main className="loading-screen"><Wordmark/><Status error={error}/>
    {initializing ? <p role="status">Opening the workspace…</p> : <button className="button primary" type="button" onClick={() => void initialize()}>Retry</button>}
  </main>
  if (!role) return <Login config={config} onLogin={setRole}/>
  return <div className="app-shell">
    <header className="topbar"><div className="topbar-inner"><Wordmark/>
      <div className="topbar-right"><Badge tone="info">Fictional data</Badge><span className="role-current">{config.roles.find(item => item.role === role)?.label || roleLabels[role]}</span>
        <button className="button subtle compact" type="button" onClick={() => void switchRole()}>Switch role</button>
      </div></div>
    </header>
    {error && <div className="outer-status"><Status error={error}/></div>}
    {role === 'developer' ? <DeveloperWorkspace/> : <PatientWorkspace key={role} config={config} role={role}/>}
  </div>
}

const root = document.getElementById('root')
if (!root) throw new Error('Rounds root is missing')
createRoot(root).render(<App/>)
