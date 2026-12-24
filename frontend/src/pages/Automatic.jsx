import { useEffect, useMemo, useRef, useState } from 'react'
import { useCalibration } from './Calibration'
import { request } from './Projects'
import { preferences } from './Preferences'

// Cache only the current rendering. The project and undo stack store the recipe.
let rendered
function sourceURL(image) {
  const cleaning = image.pages?.[image.number]?.cleaning
  if (!cleaning) return Promise.resolve(image.url)
  if (rendered?.source !== image.url || rendered.cleaning !== cleaning) {
    const url = processImage(image, {cleaning}, 'clean').then(data => data.processed)
    rendered = {source:image.url, cleaning, url}
    url.catch(() => { if (rendered?.url === url) rendered = null })
  }
  return rendered.url
}

export async function processImage(image, options, endpoint, signal) {
  const blob = await (await fetch(endpoint === 'clean' ? image.url : await sourceURL(image), { signal })).blob()
  const query = new URLSearchParams({ settings: JSON.stringify(options) })
  const response = await request(endpoint + '?' + query, { method: 'POST', body: blob, signal })
  return response.json()
}

// Use only upright, widely spaced references. Three arbitrary ticks need not bound a plot.
function plotBounds(image, points, calibrated = false) {
  if (points?.length !== 3) return null
  const [[left,bottom],[right,y],[x,top]] = points
  const span = calibrated ? .55 : .35
  if (Math.abs(y-bottom)>3 || Math.abs(x-left)>3 ||
      right-left < image.width*span || bottom-top < image.height*span) return null
  const box = [Math.ceil(left)+2, Math.ceil(top), Math.floor(right)+1, Math.floor(bottom)-1]
  return box[0]<box[2] && box[1]<box[3] ? box : null
}

export async function analyzeTargets(image, page, signal) {
  let roi = page.filters?.roi
  if (!page.filters) {
    const system = page.systems[page.active]
    try {
      const axes = await processImage(image, {}, 'axes', signal)
      roi = plotBounds(image, axes)
    } catch (error) {
      if (signal.aborted) throw error
    }
    if (!roi && system.mode === 'cartesian') {
      roi = plotBounds(image, system.points.map(p => [p.x,p.y]), true)
    }
  }
  return processImage(image, {roi}, 'recommendations', signal)
}

const defaults = {
  method: 'color', color: null, tolerance: 45, threshold: 180, light: false,
  grid: 0, noise: 0, minimum: 8, spacing: 8, similarity: 0.85,
  roi: null, reference: null, seed: null,
}
const guidance = {
  color: 'Choose a detected line or pick its color on the graph.',
  segment: 'Pick one connected stroke or keep all segments.',
  match: 'Draw a tight box around one marker to find similar points.',
  contours: 'Trace the edges of shapes in the image or a selected region.',
  points: 'Find the center of each separate shape in the selected area.',
}
const methods = {
  color: 'Color-Based Extraction', segment: 'Segment Fill', match: 'Point Match',
  contours: 'Contour outlines', points: 'Contour centers',
}

export function useAutomatic(image, mode, page, save) {
  const [initial] = useState(() => {
    const { threshold, tolerance, spacing, minimum, similarity } = preferences()
    return { ...defaults, threshold, tolerance, spacing, minimum, similarity }
  })
  const base = page?.filters || initial
  const [detection, setDetection] = useState(null)
  const [detecting, setDetecting] = useState(false)
  const colorMode = mode === 'auto' && base.method === 'color'
  const regionKey = JSON.stringify(page?.filters ? base.roi : 'auto')
  const report = colorMode && detection?.key === regionKey ? detection.report : null
  const targets = report?.metrics['Trace colors'] ? report.colors : []
  // Suggestions stay transient until the user edits settings or applies the preview.
  const suggested = report && !report.manual ? targets[0] : null
  const settings = useMemo(() => report
    ? { ...base, roi:report.roi, color:base.color || suggested || null }
    : base, [base, report, suggested])
  const [result, setResult] = useState(null)
  const [processed, show] = useState(false)
  const [action, arm] = useState('')
  const [box, setBox] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [draft, setDraft] = useState(null)
  const [display, setDisplay] = useState(null)
  useEffect(() => {
    let active = true
    setDisplay(null)
    if (image && page?.cleaning) sourceURL(image).then(url => {
      if (active) setDisplay(url)
    }).catch(e => { if (active) setError(e.message) })
    return () => { active = false }
  }, [image?.url, page?.cleaning])
  const drag = useRef(null)
  const pending = useRef(null)

  function cancel() {
    pending.current?.abort()
    pending.current = null
    drag.current = null
    setBusy(false)
    setBox(null)
    setDraft(null)
    setResult(null)
    show(false)
    setError('')
    arm('')
  }

  useEffect(() => {
    cancel()
    return () => pending.current?.abort()
  }, [mode, page?.revision])

  useEffect(() => {
    // Selecting a swatch makes the suggested crop explicit without changing its pixels.
    if (colorMode && detection && JSON.stringify(detection.report.roi) === regionKey) {
      setDetection({key:regionKey, report:detection.report})
      setDetecting(false)
      return
    }
    setDetection(null)
    setDetecting(colorMode)
    if (!colorMode) return
    const controller = new AbortController()
    const { signal } = controller
    analyzeTargets(image, page, signal).then(report => {
      if (!signal.aborted) setDetection({key:regionKey, report})
    }).catch(() => {
      if (!signal.aborted) setError('Could not detect a curve. Draw a region or pick the line color.')
    }).finally(() => { if (!signal.aborted) setDetecting(false) })
    return () => controller.abort()
  }, [colorMode, regionKey, image?.url, page?.revision])

  async function clean(cleaning) {
    cancel()
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    try {
      const data = await processImage(image, {roi:settings.roi, cleaning}, 'clean', controller.signal)
      if (!controller.signal.aborted) {
        setDraft({...data, ready:true})
        show(true)
      }
    } catch (e) {
      if (!controller.signal.aborted) setError(e.message)
    } finally {
      if (pending.current === controller) setBusy(false)
    }
  }

  function applyCleaning() {
    const cleaning = draft.settings
    rendered = {source:image.url, cleaning, url:Promise.resolve(draft.processed)}
    cancel()
    save({cleaning, recommendation:null})
  }

  function restoreOriginal() {
    cancel()
    save({cleaning:null, recommendation:null})
  }

  function reset() {
    cancel()
    save({filters:null, recommendation:null, ...(mode === 'processing' && {cleaning:null})})
  }

  function change(values) {
    cancel()
    const filters = { ...base, roi: settings.roi, ...values }
    const changedRegion = JSON.stringify(settings.roi) !== JSON.stringify(filters.roi)
    save(changedRegion ? { filters, recommendation: null } : { filters })
  }

  async function preview(pick) {
    cancel()
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    try {
      const options = { ...settings, pick, method: mode === 'processing' ? 'mask' : settings.method }
      const data = await processImage(image, options, 'extraction', controller.signal)
      if (controller.signal.aborted) return
      if (pick) save({ filters: { ...settings, color: data.color } })
      else {
        setResult(data)
        show(mode === 'processing')
      }
    } catch (e) {
      if (!controller.signal.aborted) setError(e.message)
    } finally {
      if (pending.current === controller) {
        pending.current = null
        setBusy(false)
      }
    }
  }

  function start(x, y) {
    if (busy || x < 0 || y < 0 || x >= image.width || y >= image.height) return
    drag.current = [x, y]
  }

  function move(x, y, end = false) {
    if (!drag.current) return
    const [a, b] = drag.current
    if (end) drag.current = null
    if (action === 'pick' || action === 'seed') {
      if (!end || Math.hypot(x-a, y-b) > 4) return
      const pixel = [Math.floor(a), Math.floor(b)]
      if (action === 'pick') preview(pixel)
      else change({ seed: pixel })
      return
    }
    const bounds = [Math.max(0, Math.floor(Math.min(a, x))), Math.max(0, Math.floor(Math.min(b, y))),
      Math.min(image.width, Math.ceil(Math.max(a, x))), Math.min(image.height, Math.ceil(Math.max(b, y)))]
    if (!end) setBox(bounds)
    else if (bounds[2] - bounds[0] >= 2 && bounds[3] - bounds[1] >= 2) {
      change(mode === 'smart' || action === 'roi' ? { roi: bounds, seed: null, reference: null } : { reference: bounds })
    } else { setBox(null); setError('Drag to draw a rectangle.') }
  }

  const displayURL = draft ? (processed && draft.ready ? draft.processed : image.url) : display || image?.url
  return { displayURL, restoreOriginal, draft, clean, applyCleaning,
    adjust(patch) { setDraft({...draft, settings:{...draft.settings,...patch}, ready:false}) },
    settings, change, reset, targets, detecting, result, processed, show, action, arm, box,
    busy:busy || detecting, error, preview, cancel,
    start, move, drag, stop() { drag.current = null; setBox(null) } }
}

export function ExtractionOverlay({ auto, view }) {
  const { settings, result, processed, box } = auto
  const { x, y, scale } = view
  function style([l,t,r,b]) {
    return { left: x+l*scale, top: y+t*scale, width: (r-l)*scale, height: (b-t)*scale }
  }
  return <div className="extraction-layer">
    {processed && result && <img alt="Processed region" src={result.processed} style={style(result.box)} />}
    {settings.roi && <div className="region" style={style(settings.roi)} />}
    {settings.method === 'match' && settings.reference && <div className="region ref-box" style={style(settings.reference)} />}
    {box && <div className="region" style={style(box)} />}
    <svg>
      {settings.method === 'segment' && settings.seed &&
        <circle cx={x+settings.seed[0]*scale} cy={y+settings.seed[1]*scale} r="7" fill="none" stroke="#f68a19" strokeWidth="3" />}
      {result?.paths.map((path,i) => <g key={i}>
        {path.length > 1 && <polyline fill="none" stroke="#00aa96" strokeWidth="1.5"
          points={path.map(([a,b]) => [x+a*scale, y+b*scale].join(',')).join(' ')} />}
        {path.map(([a,b],j) => <circle key={j} cx={x+a*scale} cy={y+b*scale} r="3.5"
          fill="#00635d" stroke="white" />)}
      </g>)}
    </svg>
  </div>
}

function possibleDuplicate(curves, result, settings, target) {
  if (!result?.count) return null
  // Compare a read-only view of the preview. Apply always receives the original paths.
  const points = result.paths.flat()
  const others = curves.filter(c => c.id !== target && c.points.length)
  const exact = others.find(c => c.points.length === points.length &&
    c.points.every(([x,y], i) => x === points[i][0] && y === points[i][1]))
  if (exact) return '“' + exact.name + '” already has these ' + points.length + ' points.'
  if (settings.method === 'color' && settings.color) {
    const similar = others.find(c => c.extraction?.method === 'color' &&
      c.extraction.color === settings.color &&
      JSON.stringify(c.extraction.roi) === JSON.stringify(settings.roi))
    if (similar) return '“' + similar.name + '” was extracted from the same color and region.'
  }
  return null
}

function ManualSettings({processing, children}) {
  return processing ? <details open><summary>Manual &amp; Advanced Settings</summary>{children}</details> : children
}

function CleaningPanel({auto, applied, disabled}) {
  const d = auto.draft
  const s = d?.settings
  return <section className="clean-panel">
    <button className="primary" disabled={disabled} onClick={() => auto.clean()}>Auto Clean</button>
    {applied && !d && <div className="row">
      <button disabled={disabled} onClick={() => auto.clean(applied)}>Review cleaning</button>
      <button disabled={disabled} onClick={auto.restoreOriginal}>Reset</button>
    </div>}
    {d && <>
      <p><b>Detected Issues</b><br/>{d.issues.join(' / ') || 'None detected'}</p>
      <p><b>Applied Improvements</b> (preview)<br/>{d.ready ? d.improvements.join(' / ') || 'No changes' : 'Preview your adjustments'}</p>
      {d.ready && d.warnings.length > 0 && <small role="alert">{d.warnings.join(' ')}</small>}
      <div className="row">
        <button aria-pressed={!auto.processed} onClick={() => auto.show(false)}>Original</button>
        <button disabled={!d.ready} aria-pressed={auto.processed} onClick={() => auto.show(true)}>Processed</button>
      </div>
      <details><summary>Cleaning settings</summary>
        <small>{d.colors.map((c,i) => c+' ~'+d.widths[i]+' px').join(', ')} / {d.continuity}% continuity / {d.markers}% compact shapes</small>
        {Object.entries({denoise:'Background denoise',normalize:'Normalize lighting',grid:'Clear pale grid',contrast:'Boost faint contrast'}).map(([k,label]) =>
          <label key={k}><input type="checkbox" checked={s[k]} onChange={e => auto.adjust({[k]:e.target.checked})}/>{label}</label>)}
        <label>Speck area &le; {s.specks} px&sup2;<input type="range" min="0" max="6" value={s.specks} onChange={e => auto.adjust({specks:+e.target.value})}/></label>
        {d.candidates.map(c => <label key={c}><input type="checkbox" checked={s.exclude.includes(c)}
          onChange={e => auto.adjust({exclude:e.target.checked ? [...s.exclude,c] : s.exclude.filter(v => v!==c)})}/>
          Exclude <b style={{color:c}}>{c}</b></label>)}
      </details>
      <div className="row">
        {d.ready ? <button className="primary" disabled={disabled} onClick={auto.applyCleaning}>Apply Cleaning</button>
          : <button className="primary" disabled={disabled} onClick={() => auto.clean(s)}>Preview adjustments</button>}
        <button onClick={auto.cancel}>Reset</button>
      </div>
    </>}
  </section>
}

export default function Automatic({ auto, mode, setTool, page, manual }) {
  const { settings: s, change, result, busy, action, arm } = auto
  const [target, setTarget] = useState('')
  const [system, setSystem] = useState(page.systems[page.active].id)
  const curves = manual.drawing?.curves || []
  const curve = curves.find(c => c.id === target)
  const submitted = useRef(null)
  const duplicate = useMemo(() => possibleDuplicate(curves, result, s, target), [curves, result, s, target])
  const canApply = !!result?.count && !action && !busy && !manual.busy && (!target || !!curve)
  const processing = mode === 'processing'
  const selectedSystem = page.systems.find(item => item.id === (curve?.system || system))
  const calibration = useCalibration(processing ? null : selectedSystem, manual.image, null, null)
  const validSystem = calibration.status === 'Calibrated'
  const disabled = busy || manual.busy
  const applied = page.recommendation?.ranked.find(item => item.method === page.recommendation.applied)
  const missing = !processing && (
    applied?.method === s.method && applied.requires.includes('region') ? 'Draw a smaller region before previewing.' :
    s.method === 'match' && !s.reference ? 'Draw one reference marker before previewing.' :
    s.method === 'color' && !s.color ? 'No clear line selected. Pick its color or draw a tighter region. For grayscale, try Segment Fill.' : '')
  useEffect(() => { manual.setError('') }, [result, target, system, mode, manual.setError])
  useEffect(() => {
    if (processing || (target && !curve)) setTarget('')
    if (!page.systems.some(item => item.id === system)) setSystem(page.systems[page.active].id)
  }, [processing, target, curve, system, page.systems, page.active])
  function range(key, title, min, max, step = 1) {
    return <label>{title}<input type="range" min={min} max={max} step={step} value={s[key]}
      onChange={e => change({ [key]: Number(e.target.value) })} /><output>{s[key]}</output></label>
  }
  function button(key, label) {
    return <button aria-pressed={action === key} onClick={() => {
      auto.show(false)
      arm(action === key ? '' : key)
    }}>{label}</button>
  }

  async function apply() {
    if (!validSystem || !canApply || submitted.current === result) return
    if (curve) {
      const message = 'Replace all ' + curve.points.length + ' points in “' + curve.name +
        '” with ' + result.count + ' preview points?'
      if (!window.confirm(duplicate ? message + '\n\n' + duplicate : message)) return
    } else if (duplicate && !window.confirm(duplicate + '\n\nCreate a separate curve anyway?')) return

    // Lock this preview synchronously, before React updates the disabled state.
    submitted.current = result
    const ok = await manual.run('extract', {
      system: curve?.system || system, paths: result.paths, replace_id: curve?.id, confirmed: !!curve, extraction: s,
      connect: !['points','match'].includes(s.method),
    })
    if (ok) setTool('manual')
    else submitted.current = null
  }

  return <aside className="cal automatic">
    <h2>{processing ? 'Image Processing' : 'Automatic Extraction'}</h2>
    {processing && <CleaningPanel auto={auto} applied={page.cleaning} disabled={disabled} />}
    <ManualSettings processing={processing}>
    <fieldset disabled={disabled}>
      {!processing && <label className="method"><b>1. Select method</b><select aria-label="Method" value={s.method}
        onChange={e => change({ method: e.target.value })}>
        {Object.entries(methods).map(([key,name]) => <option key={key} value={key}>{name}</option>)}
      </select></label>}
      {!processing && <>
        <b>2. Select curve or target</b>
        {applied?.method === s.method && <span className="smart-origin">Smart selection</span>}
        <p>{guidance[s.method]}</p>
        {s.method === 'color' && !auto.detecting && !s.roi &&
          <small>Using the full image. Draw a region to exclude labels and legends.</small>}
        {!!auto.targets.length && <div className="row targets" aria-label="Detected line colors">
          {auto.targets.map(color => <button key={color} aria-pressed={s.color === color}
            onClick={() => change({color})}><span style={{background:color}}/>{color}</button>)}
        </div>}
      </>}
      {!processing && s.method === 'segment' && <div className="row">{button('seed','Pick segment')}
        <button disabled={!s.seed} onClick={() => change({ seed: null })}>All segments</button></div>}
      {!processing && s.method === 'match' &&
        <div className="row">{button('reference',s.reference ? 'Redraw marker' : 'Draw marker')}</div>}
      <div className="row">{button('roi','Draw region')}
        <button disabled={!s.roi} onClick={() => change({ roi: null })}>Full image</button>
        {button('pick','Pick color')}</div>
      <div className="row"><input type="color" aria-label="Filter color" value={s.color || '#000000'}
        onChange={e => change({ color: e.target.value })} />
        <span>{s.color || (!processing && s.method === 'color' ? 'No color selected' : 'Grayscale')}</span>
        {(processing || s.method !== 'color') &&
          <button disabled={!s.color} onClick={() => change({ color: null })}>Grayscale</button>}
      </div>
      <details key={mode} open={processing}><summary>{processing ? 'Image filters' : 'Advanced Settings'}</summary>
      {s.color ? range('tolerance','Tolerance',0,442) : <>
        {range('threshold','Threshold',0,255)}
        <label><input type="checkbox" checked={s.light} onChange={e => change({ light: e.target.checked })} />Light foreground</label>
      </>}
      {range('minimum','Min area (px²)',1,500)}
      {range('noise','Denoise',0,4)}
      <label><input type="checkbox" checked={!!s.grid} onChange={e => change({ grid: e.target.checked ? 60 : 0 })} />Remove grid</label>
      {!!s.grid && range('grid','Line length (px)',5,1000)}
      {!processing && ['color','segment','contours'].includes(s.method) && range('spacing','Spacing (px)',1,100)}
      {!processing && s.method === 'match' && <>
        {range('similarity','Similarity',.1,1,.01)}
      </>}
      </details>
    </fieldset>
    </ManualSettings>
    <p>{({ roi: 'Drag over the area to include.', reference: 'Drag around one marker with a small margin.',
      pick: 'Click a curve pixel.', seed: 'Click a connected segment.' })[action] || 'Drag to pan. Shift-drag pans during selection.'}</p>
    <div className="row">
      <button className="primary" disabled={disabled || !!missing || !!action} onClick={() => auto.preview()}>{processing ? 'Preview' : '3. Preview Extraction'}</button>
      <button disabled={!result} onClick={() => auto.show(!auto.processed)}>{auto.processed ? 'Original' : 'Processed'}</button>
      <button disabled={manual.busy} onClick={() => {
        auto.reset()
        setTarget('')
        setSystem(page.systems[page.active].id)
      }}>Reset</button>
      <button disabled={manual.busy} onClick={auto.cancel}>Cancel</button>
    </div>
    {disabled && <p role="status">{auto.detecting ? 'Finding lines in the plot…' : 'Processing…'}</p>}
    {!disabled && !action && missing && <p className="notice">{missing}</p>}
    {(auto.error || result?.warning || manual.error) && <div className="notice" role="alert">
      {auto.error || result?.warning || manual.error}</div>}
    {processing ? <button disabled={disabled} onClick={() => {
      if (!s.color && s.method === 'color') change({ method: 'segment' })
      setTool('auto')
    }}>Use filters for extraction</button> : <>
      <p role="status">{result?.count ? result.count + ' points ready · preview only' :
        result ? 'No points found. Check the target or adjust filters.' : 'Preview first to enable Apply.'}</p>
      {result?.paths.length > 1 && ['color','segment'].includes(s.method) &&
        <small>{result.paths.length} separate paths. Check for gaps where another line covers the target. Gaps stay disconnected.</small>}
      <label className="destination"><b>4. Destination</b>
        <select aria-label="Destination" disabled={manual.busy} value={target} onChange={e => setTarget(e.target.value)}>
          <option value="">Create a new curve</option>
          {!!curves.length && <optgroup label="Replace existing points">
            {curves.map((c,i) => <option key={c.id} value={c.id}>
              {i+1}. {c.name} · {c.points.length} points
            </option>)}
          </optgroup>}
        </select>
      </label>
      {curve && <p className="notice">Replace all {curve.points.length} points in “{curve.name}”. You’ll be asked to confirm.</p>}
      {duplicate && <p role="alert">Possible duplicate. {duplicate}</p>}
      <label>System<select aria-label="Extraction system" disabled={!!curve} value={curve?.system || system}
        onChange={e => setSystem(e.target.value)}>
        {curve && !page.systems.some(item => item.id === curve.system) && <option value={curve.system}>Missing system</option>}
        {page.systems.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      {!validSystem && <small>Complete Calibration for the selected system before applying. {calibration.error}</small>}
      <button className="primary" disabled={!validSystem || !canApply} onClick={apply}>
        {curve ? 'Apply Extraction · Replace points' : 'Apply Extraction · Create curve'}
      </button>
    </>}
  </aside>
}
