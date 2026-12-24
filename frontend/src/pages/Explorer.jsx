import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import ReturnToDashboard, { ReturnToStudio } from '../components/ReturnToDashboard'
import { post, ProjectBar, changePage, WorkspaceHistory } from './Projects'
import { preferences, gridDefaults } from './Preferences'
import { Field, useManual, useTableWindow } from './Manual'
import useScience from './Science'

function Chart({ result, curve, system, axes, lines, setLines, selected, selectPoint, mean }) {
  const { values, derived, breaks } = result
  const rows = values.concat(derived)
  const scales = system.mode === 'polar' ? ['linear','linear'] : [system.sx, system.sy]
  const units = [system.xUnit, system.mode === 'polar' ? system.unit : system.yUnit]
  const dimensions = scales.map((scale, axis) => {
    const log = scale === 'log' && rows.every(row => row[axis] > 0)
    const transform = log ? Math.log10 : n => n
    const low = transform(rows.reduce((n,row) => Math.min(n,row[axis]), Infinity))
    const high = transform(rows.reduce((n,row) => Math.max(n,row[axis]), -Infinity))
    const ratios = low === high ? [.5] : [0,.25,.5,.75,1]
    const ticks = ratios.map(t => {
      const n = low + (high-low)*t
      const raw = log ? 10**n : n
      const date = scale === 'date' && new Date(raw*1000)
      const number = Number(raw.toPrecision(4)).toString()
      const label = date && Number.isFinite(date.getTime())
        ? date.toISOString().slice(0,19).replace('T',' ')
        : (number.length > 9 ? raw.toExponential(3) : number) + (scale === 'dms' ? '°' : '')
      return {t, label}
    })
    return { ticks, position: n => low === high ? .5 : (transform(n)-low)/(high-low),
      title: [axes[axis], units[axis], log && 'log', scale === 'date' && 'UTC'].filter(Boolean).join(' · ') }
  })
  const [x,y] = dimensions
  const point = ([a,b]) => [108+520*x.position(a), 306-284*y.position(b)]
  const plot = values.map(point)
  const current = plot[selected]
  function pickPoint(event) {
    // Resolve overlapping hit areas in screen pixels, including scaled SVGs.
    const matrix = event.currentTarget.getScreenCTM()
    if (!matrix) return
    let nearest = -1, distance = 9
    plot.forEach(([x,y], i) => {
      const d = Math.hypot(matrix.a*x + matrix.e - event.clientX, matrix.d*y + matrix.f - event.clientY)
      if (d < distance) { distance = d; nearest = i }
    })
    if (nearest >= 0) selectPoint(nearest)
  }
  const safe = !curve.breaks?.length || breaks.length > 0
  const line = points => points.map(pair => pair.join(',')).join(' ')
  return <div className="chart">
    <svg viewBox="0 0 680 380" role="img" aria-label="Reconstructed graph in calibrated coordinates" onClick={pickPoint}>
      {x.ticks.map(({t,label}) => <g key={t} transform={'translate('+(108+520*t)+' 0)'}>
        <path d="M0 22V306" stroke="#ded9ed"/>
        <text y="329" textAnchor="middle">{label.split(' ').map((part,i) =>
          <tspan key={i} x="0" dy={i*16}>{part}</tspan>)}</text>
      </g>)}
      {y.ticks.map(({t,label}) => <g key={t} transform={'translate(0 '+(306-284*t)+')'}>
        <path d="M108 0H628" stroke="#ded9ed"/>
        <text x="100" y="5" textAnchor="end">{label.split(' ').map((part,i) =>
          <tspan key={i} x="100" dy={i*16}>{part}</tspan>)}</text>
      </g>)}
      <text x="368" y="372" textAnchor="middle">{x.title}</text>
      <text transform="translate(16 164) rotate(-90)" textAnchor="middle">{y.title}</text>
      {lines && safe && [0,...breaks].map((start,i) => <polyline key={start} fill="none" stroke={curve.color}
        strokeDasharray={curve.dashed ? '7 4' : ({dot:'2 4','dash-dot':'7 3 2 3'})[curve.pattern]}
        points={line(plot.slice(start, breaks[i]))} strokeWidth={curve.stroke || 1.6}/>)}
      {plot.map(([cx,cy],i) =>
        <circle className="original-point" key={result.indices[i]} cx={cx} cy={cy} r="3"
          fill={!lines || !safe || curve.markers !== false || plot.length === 1 ? curve.color : 'transparent'}>
          <title>#{result.indices[i]+1} · {result.labels[i].join(', ')}</title>
        </circle>)}
      <polyline pointerEvents="none" fill="none" stroke="#087664" strokeWidth="2" strokeDasharray="5 3" points={line(derived.map(point))}/>
      {current && <g pointerEvents="none">
        <path d={`M108 ${current[1]} H${current[0]} V306`} fill="none" stroke="#7652ad" strokeDasharray="4 4" opacity=".55"/>
        <circle className="selected-point" cx={current[0]} cy={current[1]} r="7" fill="#7546b5" stroke="white" strokeWidth="2"/>
      </g>}
    </svg>
    <output className="point-info" aria-live="polite">
      {current ? <><b>Point #{result.indices[selected]+1}</b>
        {axes.map((axis,i) => <span key={axis}>{axis} = {result.labels[selected][i]} {units[i]}</span>)}
      </> : 'Select a point on the chart or a row in the table.'}
    </output>
    <label><input type="checkbox" checked={safe && lines} disabled={!safe}
      onChange={e => setLines(e.target.checked)}/>Connect points</label>
    {!safe && <small>Use original order and keep duplicates to show paths.</small>}
    <small><span style={{color:curve.color}}>●</span> {mean ? 'Mean Y by X' : 'Original'}</small>
    {!!derived.length && <small style={{color:'#087664'}}>– – Derived preview</small>}
  </div>
}

// Parse only complete records for display. Downloads and clipboard keep the original text.
function TablePreview({ text, delimiter, headers }) {
  const rows = []
  let quoted = false, row = [], field = '', heading = headers
  for (let i=0; i<text.length && rows.length<100; i++) {
    const ch = text[i]
    if (ch === '"') {
      if (quoted && text[i+1] === '"') { field += '"'; i++ }
      else quoted = !quoted
    } else if (!quoted && (ch === delimiter || ch === '\n')) {
      row.push(field)
      field = ''
      if (ch === '\n') {
        rows.push({row, heading})
        heading = headers && row.length === 1 && !row[0]
        row = []
      }
    } else field += ch
  }
  return <><small>First 100 rows, including headers and block breaks</small>
    <table><tbody>{rows.map(({row,heading},i) => {
      const Cell = heading ? 'th' : 'td'
      return <tr key={i}>{row.map((v,j) => <Cell key={j}>{v}</Cell>)}</tr>
    })}</tbody></table></>
}

function download(text, filename, type = 'text/plain;charset=utf-8') {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([text], { type }))
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

function ExportPanel({ curves, systems, options, grid, children }) {
  const [sampling,setSampling] = useState('original')
  const [interpolation,setInterpolation] = useState('linear')
  const [extrapolate,setExtrapolate] = useState(false)
  const [interval,setInterval] = useState({start:'',stop:'',step:1})
  const [separator,setSeparator] = useState(' ')
  const [missing,setMissing] = useState('NaN')
  const [drag,setDrag] = useState('')
  const pending = useRef(null)
  const [selected, setSelected] = useState(curves.map(c => c.id))
  const [format, setFormat] = useState(preferences().format)
  const [headers, setHeaders] = useState(preferences().headers)
  const [units,setUnits] = useState(false)
  const [table,setTable] = useState(false)
  const [delimiter, setDelimiter] = useState(',')
  const [combined, setCombined] = useState(false)
  const [unmatched, setUnmatched] = useState('blank')
  const [message, setMessage] = useState('')
  const [preview, setPreview] = useState('')

  useEffect(() => {
    setDrag('')
    setPreview('')
    setMessage('')
    return () => pending.current?.abort()
  }, [units,sampling,interpolation,extrapolate,interval,selected,format,headers,delimiter,combined,unmatched,options,grid,curves,separator,missing])
  async function generate(action) {
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller
    setMessage('')
    setPreview('')
    try {
      const response = await post('export', {
        ...options, systems, curves: curves.filter(c => selected.includes(c.id)),
        format, headers, header_units: units, delimiter, combined, unmatched, sampling, interpolation,separator,missing,
        grid:grid || gridDefaults(), extrapolate:sampling !== 'original' && extrapolate,
        ...(sampling === 'interval' && {start:interval.start || null,stop:interval.stop || null,step:interval.step}),
      },controller.signal)
      const text = await response.text()
      if (controller.signal.aborted) return
      setPreview(text.slice(0, 12000))
      setDrag(text)
      if (action === 'copy') {
        await navigator.clipboard.writeText(text)
        setMessage('Copied to clipboard.')
      }
      if (action === 'download') {
        download(text, 'curves.' + (format==='gnuplot'?'dat':format))
      }
    } catch (e) { if (!controller.signal.aborted) setMessage(e.message) }
  }

  return <>
    <div className="box actions analysis-settings">
      {children}
      <div className="actions analysis-actions">{['preview','copy','download'].map(a =>
        <button key={a} className={a === 'download' ? 'primary' : ''} disabled={!selected.length} onClick={() => generate(a)}>{a === 'copy' ? 'Copy to clipboard' : a === 'download' ? 'Download' : 'Preview'}</button>)}</div>
    </div>
    <div className="exporter">
      <div className="box">
        <h2>Curves</h2>
        {curves.map(c => <label key={c.id}><input type="checkbox" checked={selected.includes(c.id)}
          onChange={e => setSelected(e.target.checked ? [...selected, c.id] : selected.filter(id => id !== c.id))} />
          {c.name} · {c.points.length} points</label>)}
        <h2>Output settings</h2>
        <label>Format<select value={format} onChange={e => {
          setFormat(e.target.value)
          setDelimiter(['txt','tsv'].includes(e.target.value) ? '\t' : ',')
        }}>{['csv','tsv','txt','json','gnuplot'].map(f => <option key={f} value={f}>{f.toUpperCase()}</option>)}</select></label>
        <label>Sample at<select value={sampling} onChange={e => {setSampling(e.target.value); setExtrapolate(false)}}>
          <option value="original">Original observations</option><option value="grid">Calibrated X grid</option>
          <option value="interval">Regular X intervals</option><option value="union">All selected X values</option>
        </select></label>
        {sampling === 'grid' && <small>Studio grid step {(grid || gridDefaults()).x} · decades on log axes</small>}
        {sampling === 'interval' && Object.keys(interval).map(k => <label key={k}>X {k}
          <input type="number" step="any" placeholder="Auto" value={interval[k]}
            onChange={e => setInterval({...interval,[k]:e.target.value})}/></label>)}
        {sampling !== 'original' && <>
          <label>Interpolation<select value={interpolation} onChange={e => setInterpolation(e.target.value)}>
            <option value="linear">Linear</option><option value="cubic">Cubic spline</option></select></label>
          <small>Requires unique X within non-overlapping paths. Internal gaps remain empty.</small>
          <label><input type="checkbox" checked={extrapolate} onChange={e => setExtrapolate(e.target.checked)}/>
            Allow extrapolation</label>
          {extrapolate && <p role="alert">Values outside the measured range are estimates and can be unreliable.</p>}
        </>}
        {format !== 'json' && <>
          {format==='gnuplot' && <label>Missing values<select value={missing} onChange={e=>setMissing(e.target.value)}>
            <option>NaN</option><option>?</option></select></label>}
          <label>Delimiter<select disabled={format==='tsv'} value={format === 'gnuplot' ? separator : format === 'tsv' ? '\t' : delimiter}
            onChange={e => format==='gnuplot'?setSeparator(e.target.value):setDelimiter(e.target.value)}>
            {[[',','Comma'],[';','Semicolon'],['\t','Tab'],[' ','Space'],['|','Pipe']].filter(([key])=>format!=='gnuplot'||key!=='|').map(([key,label]) =>
              <option value={key} key={key}>{label}</option>)}
          </select></label>
          <label><input type="checkbox" checked={headers} onChange={e => setHeaders(e.target.checked)} />Include headers</label>
          <label><input type="checkbox" disabled={!headers} checked={units}
            onChange={e=>setUnits(e.target.checked)}/>Include calibrated units</label>
          <small>Headers identify the curve, coordinate system and axis. Combined tables share one X column.</small>
        </>}
        <label>Layout<select value={combined ? 'combined' : 'separate'} onChange={e => setCombined(e.target.value === 'combined')}>
          <option value="separate">Separate blocks</option><option value="combined">Combined by exact X</option>
        </select></label>
        {combined && <label>Unmatched X<select value={unmatched} onChange={e => setUnmatched(e.target.value)}>
          <option value="blank">Blank / null</option><option value="omit">Omit rows</option><option value="error">Stop with error</option>
        </select></label>}
      </div>
      <div className="box export-output">
        <h2>Export preview</h2>
        {drag && <p className="drag-data" draggable onDragStart={e => {
          e.dataTransfer.setData('text/plain',drag)
          e.dataTransfer.effectAllowed = 'copy'
        }}>Drag exported text to a compatible application</p>}
        {message && <p role="status">{message}</p>}
        <small>Export precision applies to downloads and copied text independently of the Explorer display.</small>
        {drag && ['csv','tsv','txt'].includes(format) &&
          <label><input type="checkbox" checked={table} onChange={e=>setTable(e.target.checked)}/>Table preview</label>}
        <div className="export-content">
          {drag && table && ['csv','tsv','txt'].includes(format) ? <TablePreview text={drag} headers={headers} delimiter={format==='tsv' ? '\t' : delimiter}/> : <pre>{preview || 'Preview the export with the selected settings.'}</pre>}
        </div>
      </div>
    </div>
  </>
}

const defaultOptions = { order: 'original', duplicates: 'keep', precision: 10 }
const defaultFit = { method: 'none', samples: 101, degree: 2 }

export default function Explorer({ image, setImage, project, exporting }) {
  const [connections, setConnections] = useState({})
  const [mode, setMode] = useState('data')
  const page = image?.pages[image.number]
  const [defaults] = useState(() => ({...defaultOptions,precision:preferences().precision}))
  const options = page?.options || defaults
  const [digits,setDigits] = useState(4)
  const fit = page?.fit?.method ? page.fit : defaultFit
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  function update(changes) {
    if (changes.travel) return project.travel(changes.travel)
    setImage(old => old?.url !== image.url ? old :
      { ...old, pages: { ...old.pages, [image.number]: changePage(old.pages[image.number],changes) } })
  }
  const setOptions = options => update({ options })
  const setFit = fit => update({ fit })
  const manual = useManual(page, image, false, update)
  const { curve, drawing, run, busy, system } = manual
  const {offset,controls,showRow} = useTableWindow(result?.labels.length||0,curve?.id)
  // Source indices survive display sorting, duplicate handling and in-place edits.
  const [selection,setSelection] = useState(null)
  const rowRef = useRef(null)
  const selected = selection && result ? result.indices.indexOf(selection.source) : -1
  useLayoutEffect(() => setSelection(null), [curve?.id, curve?.points.length])
  useLayoutEffect(() => {
    if (!selection || !result || mode !== 'data') return
    if (selected < 0) setSelection(null)
    else showRow(selected)
  }, [selection, result, mode, selected, showRow])
  useLayoutEffect(() => {
    const row = rowRef.current
    if (row && !row.contains(document.activeElement)) {
      row.scrollIntoView({ block: 'center', inline: 'nearest' })
    }
  }, [selection, offset, result, mode])
  const systems = Object.fromEntries((page?.systems || []).map(s =>
    [s.id, { ...s, width: image.width, height: image.height }]))
  const science = useScience({ kind: mode, saved: page?.[mode], modelSelection: page?.modelSelection, active: curve,
    curves: drawing?.curves, systems, update, download, revision: page?.revision })
  useEffect(() => {
    if (!curve || exporting) return
    const controller = new AbortController()
    setResult(null)
    setError('')
    const timer = setTimeout(async () => {
      try {
        const response = await post('analysis?view=data', { systems, curves: [curve], ...options, ...fit, precision: digits }, controller.signal)
        const data = await response.json()
        if (!controller.signal.aborted) setResult(data)
      } catch (e) { if (!controller.signal.aborted) setError(e.message) }
    }, 100)
    return () => { clearTimeout(timer); controller.abort() }
  }, [curve, page?.systems, fit, options, exporting, digits])

  const orderControls = <>
    <label>Order<select value={options.order} onChange={e => setOptions({ ...options, order: e.target.value })}>
      <option value="original">Original</option><option value="asc">X ascending</option><option value="desc">X descending</option>
    </select></label>
    <label>Duplicate X<select value={options.duplicates} onChange={e => setOptions({ ...options, duplicates: e.target.value })}>
      <option value="keep">Keep</option><option value="reject">Reject</option><option value="first">First</option><option value="mean">Mean Y</option>
    </select></label>
    {exporting ? <label>Export significant digits<input type="number" min="1" max="17" value={options.precision}
      onChange={e => setOptions({ ...options, precision: Number(e.target.value) })} /></label> :
      <label>Significant digits<select value={digits} onChange={e=>setDigits(Number(e.target.value))}>
        {Array.from({length:17},(_,i)=><option key={i}>{i+1}</option>)}
      </select></label>}
  </>
  const axes = system?.mode === 'polar' ? ['Radius','Angle'] : ['X','Y']
  return <main className="manage data-workspace">
    <div className="studio-head">
      <ReturnToDashboard />
      {!exporting && <ReturnToStudio />}
      <h1>{exporting ? 'Export Data' : 'Data Explorer'}</h1>
      {exporting && <Link to="/studio">Studio</Link>}
      {curve && mode === 'data' && <WorkspaceHistory image={image} save={update} disabled={busy}/>}
      <ProjectBar image={image} project={project} />
    </div>
    {!curve ? <div className="box empty">No curves on this page. Add a curve in Digitization Studio.</div>
      : exporting ? <ExportPanel curves={drawing.curves} systems={systems} options={options} grid={page.grid}>
        {orderControls}
      </ExportPanel> : <>
      <div className="box actions analysis-settings">
        <label className="analysis-type">Analysis Type
          <select value={mode} disabled={busy || science.busy} onChange={e => setMode(e.target.value)}>
            <option value="data">Data &amp; Statistics</option>
            <option value="discovery">Mathematical Model Discovery</option>
            <option value="comparison">Comparative Curve Analysis</option>
          </select>
        </label>
        {mode !== 'data' ? science.controls : <>
          <label className="curve-select">Curve<select value={drawing.active} disabled={busy}
            onChange={e => run('select', { index: Number(e.target.value) })}>
            {drawing.curves.map((c,i) => <option key={c.id} value={i}>{c.name}</option>)}
          </select></label>
          {orderControls}
          <label>Fit<select value={fit.method} onChange={e => setFit({ ...fit, method: e.target.value })}>
            <option value="none">Original only</option><option value="linear">Linear interpolation</option>
            <option value="cubic">Cubic spline</option><option value="polynomial">Polynomial fit</option>
          </select></label>
          {fit.method === 'polynomial' && <label>Degree<input type="number" min="1" max="12" value={fit.degree}
            onChange={e => setFit({ ...fit, degree: Number(e.target.value) })} /></label>}
          {fit.method !== 'none' && <label>Samples<input type="number" min="2" max="5000" value={fit.samples}
            onChange={e => setFit({ ...fit, samples: Number(e.target.value) })} /></label>}
          {fit.method !== 'none' && <button className="primary" disabled={busy || !result?.pixels} onClick={async () => {
            if (await run('extract', { system: curve.system, paths: [result.pixels],
              derived: { source: curve.name, fit, options } })) setFit({ ...fit, method: 'none' })
          }}>Add as new curve</button>}
        </>}
      </div>
      {mode !== 'data' ? science.results : <>
        {(error || manual.error || result?.warning) && <p role="alert">{error || manual.error || result?.warning}</p>}
        {result && <div className="explorer">
          <div className="box"><h2>{system?.name} · {result.values.length} points</h2>
            {controls}<div className="table-scroll"><table><thead><tr><th>#</th><th>{axes[0]}</th><th>{axes[1]}</th></tr></thead>
              <tbody>{result.labels.slice(offset,offset+150).map((pair,j) => {
                const i = offset+j, source = result.indices[i]
                const choose = () => setSelection({ source })
                return <tr key={source} ref={selected === i ? rowRef : null}
                  aria-selected={selected === i} onClick={choose} onFocus={choose}>
                <td><button className="point-number" aria-label={'Select point ' + (source+1)}
                  aria-pressed={selected === i}>{source+1}</button></td>
                {pair.map((v,axis) => <td key={axis}><Field display={v} value={['date','dms'].includes(axis ? system.sy : system.sx) ? v : String(result.values[i][axis])} aria-label={axes[axis] + ' row ' + (i+1)}
                  disabled={busy || options.duplicates === 'mean'}
                  commit={value => run('edit', { selected:[result.indices[i]], axis, value })} /></td>)}</tr>})}</tbody></table></div>
            {options.duplicates === 'mean' && <small>Mean rows are read-only. Each number identifies the first point at that X.</small>}
          </div>
          <Chart key={curve.id} result={result} curve={curve} axes={axes} system={system}
            selected={selected} selectPoint={i => setSelection({ source: result.indices[i] })}
            mean={options.duplicates === 'mean'}
            lines={connections[curve.id] ?? curve.lines}
            setLines={lines => setConnections(old => ({ ...old, [curve.id]: lines }))} />
          <div className="box"><h2>Statistics</h2><table><thead><tr><th>Measure</th><th>Original</th>{result.derivedStats && <th>Derived</th>}</tr></thead>
            <tbody>{Object.entries(result.stats).map(([key,v]) => <tr key={key}><td>{key}</td><td>{v}</td>
              {result.derivedStats && <td>{result.derivedStats[key] ?? '—'}</td>}</tr>)}</tbody></table>
            <small>Population standard deviation. Dates use UTC seconds, DMS uses degrees.</small>
            {!!Object.keys(result.measures || {}).length && <details>
              <summary>Path measurements</summary>
              <small>Use matching X and Y units. Three points give the angle at the middle point. Polygon area uses the displayed order.</small>
              {Object.entries(result.measures).map(([key,value])=><p key={key}>{key} · {value}</p>)}
            </details>}
          </div>
        </div>}
      </>}
    </>}
  </main>
}
