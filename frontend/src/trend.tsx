import {useId,useState} from 'react'
import {CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis} from 'recharts'
import {Empty,Panel,displayDate} from './components'
import type {PatientDetail,Report,ReportTemplate,Visit} from './types'

type Point = {date: string; time: number; value: number; reportId: string}
type Trend = {label: string; unit: string; points: Point[]}
const millisecondsPerDay = 86400000

function chartTime(date: string) {
  return new Date(/^\d{4}-\d{2}-\d{2}$/.test(date) ? date + 'T00:00:00' : date).getTime()
}

function formatChartDate(time: number) {
  return displayDate(new Date(time).toISOString())
}

function chartSeries(reports: Report[], templates: ReportTemplate[], visits: Visit[]) {
  const groups = new Map<string,Trend>()
  for (const report of reports) {
    if (report.status !== 'reported') continue
    const template = templates.find(item => item.id === report.templateId && item.version === report.templateVersion)
      || templates.find(item => item.id === report.templateId)
    const date = report.collectedAt || report.reportedAt || visits.find(visit => visit.id === report.visitId)?.date
    if (!date) continue
    const time = chartTime(date)
    if (!Number.isFinite(time)) continue
    for (const observation of report.observations) {
      const field = template?.fields.find(item => item.id === observation.fieldId)
      if (field?.type !== 'number' || !/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(String(observation.value).trim())) continue
      const value = Number(observation.value)
      if (!Number.isFinite(value)) continue
      const key = `${report.templateId}/${observation.fieldId}/${observation.unit}`
      const series = groups.get(key) || {label: field.label, unit: observation.unit, points: []}
      series.points.push({date, time, value, reportId: report.id})
      groups.set(key,series)
    }
  }
  return [...groups.entries()].map(([key,group]) => ({key,...group,points:group.points.sort((a,b) => a.time - b.time)}))
}

export default function TrendPanel({detail,templates}: {detail: PatientDetail; templates: ReportTemplate[]}) {
  const series = chartSeries(detail.reports,templates,detail.visits)
  const [selected,setSelected] = useState('')
  const [period,setPeriod] = useState('all')
  const trend = series.find(item => item.key === selected) || series[0]
  const labelId = useId()
  const latestPoint = trend?.points.at(-1)
  const startTime = latestPoint && period !== 'all'
    ? latestPoint.time - (Number(period) - 1) * millisecondsPerDay
    : -Infinity
  const points = trend?.points.filter(point => point.time >= startTime) || []
  const firstTime = points[0]?.time
  const lastTime = points.at(-1)?.time
  const oneTimestamp = firstTime !== undefined && firstTime === lastTime
  const padding = oneTimestamp ? millisecondsPerDay / 2 : 0
  return <Panel title="Measurement trends">
    {trend ? <>
      <div className="trend-controls">
        <label>Measurement<select value={trend.key} onChange={event => setSelected(event.target.value)}>
          {series.map(item => <option key={item.key} value={item.key}>{item.label} · {item.unit}</option>)}
        </select></label>
        <label>History window<select value={period} onChange={event => setPeriod(event.target.value)}>
          <option value="all">All history</option><option value="30">30 days ending at latest value</option><option value="90">90 days ending at latest value</option>
        </select></label>
      </div>
      <figure className="trend-chart" aria-labelledby={labelId}>
        <figcaption id={labelId}>{trend.label} <span>({trend.unit})</span></figcaption>
        <ResponsiveContainer width="100%" height={200}>
          <LineChart data={points} margin={{top:12,right:14,bottom:4,left:0}}>
            <CartesianGrid strokeDasharray="4 5" vertical={false} stroke="#d6e2e9"/>
            <XAxis dataKey="time" type="number" scale="time"
              domain={[(firstTime ?? 0) - padding,(lastTime ?? 0) + padding]}
              ticks={oneTimestamp ? [firstTime] : undefined} tickFormatter={formatChartDate}
              tick={{fill:'#526879',fontSize:11}} minTickGap={12} padding={{left:8,right:8}}/>
            <YAxis width={45} domain={['auto','auto']} tick={{fill:'#526879',fontSize:11}}/>
            <Tooltip labelFormatter={time => formatChartDate(Number(time))}/>
            <Line dataKey="value" name={trend.label + ' (' + trend.unit + ')'} stroke="#087f79" strokeWidth={3} dot={{r:4}} isAnimationActive={false}/>
          </LineChart>
        </ResponsiveContainer>
      </figure>
      <details className="disclosure"><summary>View plotted values</summary>
        <table className="data-table"><caption className="sr-only">Values in {trend.unit}</caption><thead><tr><th>Date</th><th>{trend.label}</th></tr></thead>
          <tbody>{points.map((point,index) => <tr key={point.reportId + index}><td>{displayDate(point.date)}</td><td>{point.value} {trend.unit}</td></tr>)}</tbody>
        </table>
      </details>
    </> : <Empty>Comparable numeric results will appear here once reported.</Empty>}
  </Panel>
}
