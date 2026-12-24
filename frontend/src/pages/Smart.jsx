import { useEffect, useRef, useState } from 'react'
import { changePage, WorkspaceHistory } from './Projects'
import { Link, useNavigate } from 'react-router-dom'
import ReturnToDashboard, { ReturnToStudio } from '../components/ReturnToDashboard'
import { analyzeTargets, useAutomatic } from './Automatic'
import { ProjectBar } from './Projects'
import './smart.css'

const names = {
  color: 'Color-Based Extraction', segment: 'Segment Fill', match: 'Point Match',
  contours: 'Contour Detection', manual: 'Manual Digitization',
}
const percent = ['Noise', 'Edge density', 'Foreground', 'Continuity', 'Marker similarity', 'Compact shapes', 'Analysis scale']

function Parameters({ settings: s }) {
  const fields = [
    s.color ? s.color + ' ± ' + s.tolerance + ' RGB' : (s.light ? 'Light' : 'Dark') + ' threshold ' + s.threshold,
    'Min ' + s.minimum + ' px²', 'Denoise ' + s.noise, s.grid ? 'Grid ' + s.grid + ' px' : 'Grid off',
    s.method === 'match' ? 'Similarity ' + s.similarity : s.method === 'points' ? 'Centers' : 'Spacing ' + s.spacing + ' px',
  ]
  return <small>{fields.join(' · ')}</small>
}

function Source({ image, auto, busy }) {
  function position(e) {
    const rect = e.currentTarget.getBoundingClientRect()
    return [(e.clientX - rect.left) * image.width / rect.width, (e.clientY - rect.top) * image.height / rect.height]
  }
  const region = auto.box || auto.settings.roi
  return <div className="source-area">
    <div className="source-frame" onPointerDown={e => {
      if (busy || !e.isPrimary || e.button !== 0) return
      e.currentTarget.setPointerCapture(e.pointerId)
      auto.start(...position(e))
    }} onPointerMove={e => auto.move(...position(e))}
      onPointerUp={e => auto.move(...position(e), true)} onLostPointerCapture={auto.stop}>
      <img src={auto.displayURL} alt={image.filename} draggable={false} />
      {region && <div className="region" style={{
        left: 100*region[0]/image.width + '%', top: 100*region[1]/image.height + '%',
        width: 100*(region[2]-region[0])/image.width + '%', height: 100*(region[3]-region[1])/image.height + '%',
      }} />}
    </div>
  </div>
}

export default function Smart({ image, setImage, project }) {
  const page = image?.pages[image.number]
  const report = page?.recommendation
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef(null)
  const navigate = useNavigate()

  function save(changes) {
    if (changes.travel) return project.travel(changes.travel)
    setImage(old => old?.url !== image.url ? old : { ...old, pages: {
      ...old.pages, [image.number]: changePage(old.pages[image.number],changes),
    } })
  }
  const auto = useAutomatic(image, 'smart', page, save)
  useEffect(() => () => pending.current?.abort(), [])
  const best = report && (report.manual ? 'manual' : report.ranked[0].method)

  async function analyze() {
    const controller = new AbortController()
    pending.current = controller
    setError('')
    setBusy(true)
    try {
      const data = await analyzeTargets(image, page, controller.signal)
      if (!controller.signal.aborted) save({ recommendation: data, filters: {...auto.settings, roi:data.roi} })
    } catch (e) {
      if (!controller.signal.aborted) setError(e.message)
    } finally {
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  function apply(method) {
    const settings = report.ranked.find(item => item.method === method)?.settings
    const recommendation = { ...report, applied: method, applied_settings: settings || null }
    save(settings ? { recommendation, filters: settings } : { recommendation })
    navigate('/studio', { state: { tool: settings ? 'auto' : 'manual' } })
  }

  return <main className="manage smart">
    <div className="studio-head">
      <ReturnToDashboard /><ReturnToStudio /><h1>Smart Method Selection</h1>
      {page && <WorkspaceHistory image={image} save={save} disabled={busy || auto.busy}/>}
      <ProjectBar project={project} image={image} />
    </div>
    {!image ? <div className="box actions">Choose an image before analyzing.
      <Link to="/projects">Open Project</Link>
    </div> : <div className="smart-layout">
      <div className="box">
        <div className="actions">
          <button className="analyze" disabled={busy} onClick={analyze}>{busy ? 'Analyzing…' : 'Analyze Image'}</button>
          <button disabled={busy || !auto.settings.roi} onClick={() => auto.change({ roi: null, reference: null, seed: null })}>Full image</button>
          <span>{image.width} × {image.height} px · Page {image.number}</span>
        </div>
        <Source image={image} auto={auto} busy={busy} />
        <small>Drag on the image to analyze a region. Changing the region clears the ranking.</small>
        {(error || auto.error) && <p role="alert">{error || auto.error}</p>}
        {busy && <p role="status">Measuring image features…</p>}
        {report && <>
          <h2>Measurements</h2>
          <div className="metrics">{Object.entries(report.metrics).map(([label, value]) =>
            <div key={label}><span>{label}</span><b>{value}{percent.includes(label) ? '%' : ''}</b></div>)}</div>
          <div className="swatches">Background <span style={{ background: report.background }} />{report.background}
            <b>Targets</b>{!report.colors.length && 'No distinct colors'}
            {report.colors.map(c => <span key={c} title={c} aria-label={c} style={{ background: c }} />)}
          </div>
        </>}
      </div>
      <div className="box">
        <h2>Method suitability</h2>
        <small>Rule-based scores from 0 to 100. These do not measure extraction accuracy or statistical confidence.</small>
        {!report ? <p>Analyze the current image or region to compare four extraction methods.</p> : <>
          <div className="suggestion">
            <div><b>{names[best]}</b>{report.manual && <small>{report.manual}</small>}</div>
            <button className="primary" disabled={busy} onClick={() => apply(best)}>Apply Recommended Method</button>
          </div>
          <small>Preview in Studio before adding points.</small>
          {report.ranked.map(item => <div className="ranking" key={item.method}>
            <div className="rank-title"><b>{item.score}/100</b><strong>{names[item.method]}</strong>
              {best !== item.method && <button disabled={busy} onClick={() => apply(item.method)} aria-label={'Use ' + names[item.method]}>Use</button>}
            </div>
            <div>{item.reason}</div>
            <Parameters settings={item.settings} />
            {!!item.requires.length && <small className="required">Select in Studio · {item.requires.join(', ')}</small>}
          </div>)}
          {report.applied && <small>Last applied: {names[report.applied]}</small>}
        </>}
      </div>
    </div>}
  </main>
}
