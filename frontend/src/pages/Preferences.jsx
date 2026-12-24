import { Fragment, useState } from 'react'
import { Link } from 'react-router-dom'
import ReturnToDashboard from '../components/ReturnToDashboard'
import { request } from './Projects'

const defaults = {
  presets: [], threshold: 180, tolerance: 45, spacing: 8, minimum: 8, similarity: .85,
  marker: 'circle', size: 10, format: 'csv', precision: 10, headers: true,
  visible: false, color: '#8976c2', x: 1, y: 1,
}
const key = 'flowing.preferences'
const steps = [
  ['Import', '/studio', 'Choose an image or PDF, paste it, or drop it into Studio.'],
  ['Calibrate', '/studio', 'Choose Calibration. Detect Cartesian axes or click known ticks, enter values and check the axes.'],
  ['Digitize', '/studio', 'Create a curve in Manual Digitization or preview Automatic Extraction before applying.'],
  ['Analyze', '/data', 'Inspect the data, compare two curves or analyze candidate models.'],
  ['Export', '/exports', 'Choose curves and sampling, then preview before downloading or copying.'],
]

function read(name, fallback) {
  try { return JSON.parse(localStorage.getItem(name)) ?? fallback } catch { return fallback }
}
export function preferences() { return { ...defaults, ...read(key,{}) } }
export function savePreset(name,curve) {
  const current = preferences()
  const presets = current.presets.filter(p=>p.name!==name)
  if (name.length>40 || presets.length>=40) throw new Error('Use at most 40 presets and 40 characters per name.')
  const {marker,color,size,stroke,lines,markers,dashed,pattern} = curve
  presets.push({name,marker,color,size,stroke,lines,markers,dashed,pattern})
  localStorage.setItem(key, JSON.stringify({...current,presets}))
  return presets
}

function Help() {
  return <details className="box help"><summary>Workflow help</summary>
    <div className="help-topics">
    <p><Link to="/projects">Projects</Link> · Save locally, export .fgp for a complete portable copy, or import a compatible .dig. Replacing a source requires identical framing and page order.</p>
    <p><Link to="/studio">Studio</Link> · Select Calibration. Check detected references or click three known XY locations. Enter matching units for measurements. Shift-drag pans.</p>
    <p>Layers &amp; guides · Place a guide, move it in Pan mode or change its angle. Snapping uses the closest visible line. Choose distance, angle or area and click the vertices. The middle vertex defines an angle. Finish area closes a simple polygon.</p>
    <p>Manual Digitization · New Curve adds a layer. Click to add points and drag to correct them. Save style stores a named preset. Ctrl+Z and Ctrl+Y follow project edits.</p>
    <p><Link to="/smart">Smart Method Selection</Link> · Review suggestions, pick a color, segment or reference marker, preview and then apply. Use a smaller region to exclude labels.</p>
    <p><Link to="/data">Data Explorer</Link> · Choose an Analysis Type. Check duplicate X values before fitting. Compare only curves sharing calibration and units. Residuals describe fit on observed data.</p>
    <p><Link to="/exports">Export</Link> · Choose curves, sample locations and precision. Preview before copying, dragging text or downloading. Extrapolation can distort endpoints.</p>
    <p><Link to="/reports">Reports</Link> · Select sections and source curves. Run scientific analyses first and include both curves in comparisons. Generate a fresh preview after edits.</p>
    </div>
  </details>
}

export function gridDefaults() {
  const { x,y,color,visible } = preferences()
  return { x,y,color,visible,checker:false }
}

export function Tutorial({ restart = false }) {
  const [open,show] = useState(!restart && !read('flowing.skip',false))
  const [done,setDone] = useState(read('flowing.done',[]))
  function close() { localStorage.setItem('flowing.skip','true'); show(false) }
  function check(values) { localStorage.setItem('flowing.done', JSON.stringify(values)); setDone(values) }
  if (!open) return <button className="tour-link" onClick={() => {
    if (restart || done.length === steps.length) check([])
    localStorage.removeItem('flowing.skip')
    show(true)
  }}>{restart ? 'Restart tutorial' : 'Workflow checklist'}</button>
  const next = steps.findIndex((_,i) => !done.includes(i))
  return <div className="tour" role="region" aria-label="First-use tutorial">
    <b>{next < 0 ? 'Workflow complete' : steps[next][2]}</b>
    <div className="actions">{steps.map(([title,path],i) => <label key={title}>
      <input type="checkbox" checked={done.includes(i)} onChange={e =>
        check(e.target.checked ? [...done,i] : done.filter(n => n !== i))} />
      <Link to={path} state={{tool:['pan','calibration','manual'][i]}}>{title}</Link>
    </label>)}<button onClick={close}>{next < 0 ? 'Finish' : 'Skip tutorial'}</button></div>
  </div>
}

function NumberSetting({value,min,max,step,change}) {
  const [draft,setDraft] = useState(null)
  return <input type="number" min={min} max={max} step={step} value={draft ?? value}
    onChange={e=>{
      const input=e.target
      setDraft(input.value)
      if (input.value && input.validity.valid) change(input.valueAsNumber)
    }} onBlur={()=>setDraft(null)}/>
}

export default function Preferences({ focus }) {
  const [values,set] = useState(preferences)
  const [error,warn] = useState('')
  async function restore(file) {
    if (!file) return
    try {
      if (file.size > 32768) throw new Error('Select a small preferences JSON file.')
      const response = await request('preferences',{method:'POST',headers:{'Content-Type':'application/json'},body:file})
      save(await response.json())
      warn('')
    } catch(e) { warn(e.message) }
  }
  function save(next) {
    localStorage.setItem(key, JSON.stringify(next))
    set(next)
  }
  function field(id,title,min,max,step=1) {
    const value = values[id]
    const change = v => save({ ...values,[id]:v })
    return <label>{title}
      {Array.isArray(min) ? <select value={value} onChange={e => change(e.target.value)}>
        {min.map(v => <option key={v}>{v}</option>)}</select>
        : typeof value === 'boolean' ? <input type="checkbox" checked={value} onChange={e => change(e.target.checked)} />
        : id === 'color' ? <input type="color" value={value} onChange={e => change(e.target.value)} />
        : <NumberSetting value={value} min={min} max={max} step={step} change={change}/>}
    </label>
  }
  const panels = {
    templates: <div className="box"><h2>Extraction defaults</h2>
      {field('threshold','Grayscale threshold',0,255)}
      {field('tolerance','Color tolerance',0,442)}
      {field('spacing','Spacing (px)',1,100)}
      {field('minimum','Minimum area (px²)',1,500)}
      {field('similarity','Point Match similarity',.1,1,.01)}
      <small>Higher similarity accepts fewer matches. Larger spacing reduces point density.</small>
    </div>,
    palettes: <div className="box"><h2>Markers and grid</h2>
      {field('marker','Shape',['circle','square','diamond','triangle','cross','plus'])}
      {field('size','Diameter (px)',4,20)}
      {field('color','Grid color')}{field('visible','Show calibrated grid')}
      {field('x','X step',.000000001,1e15,'any')}{field('y','Y step',.000000001,1e15,'any')}
      {values.presets.map(p=><button className="danger" key={p.name} onClick={()=>save({...values,presets:values.presets.filter(v=>v!==p)})}>Remove {p.name}</button>)}
      <small>Grid steps use data units, decades on log scales and seconds on dates.</small>
    </div>,
    exports: <div className="box"><h2>Export defaults</h2>
      {field('format','Format',['csv','tsv','txt','json','gnuplot'])}
      {field('headers','Include text headers')}{field('precision','Significant digits',1,17)}
      <small>Project settings take precedence. JSON always retains column metadata.</small>
    </div>
  }
  return <main className="manage preferences">
    <div className="studio-head"><ReturnToDashboard/><h1>Settings</h1><Tutorial restart/></div>
    <p>Browser-local defaults apply to new curves and pages without saved overrides.</p>
    <div className="pref-panels">{Object.keys(panels).sort((a,b) => (b===focus)-(a===focus))
      .map(id => <Fragment key={id}>{panels[id]}</Fragment>)}</div>
    <div className="actions controls"><button className="danger" onClick={() => save(defaults)}>Reset defaults</button>
      <a download="flowing-preferences.json" href={'data:application/json;charset=utf-8,'+encodeURIComponent(JSON.stringify(values))}>Save preferences file</a>
      <label>Load preferences<input type="file" accept=".json" onChange={e=>{restore(e.target.files[0]); e.target.value=''}}/></label>
      <Link to="/studio">Open Studio</Link><Link to="/exports">Export data</Link></div>
    {error && <p role="alert">{error}</p>}
    <Help/>
  </main>
}
