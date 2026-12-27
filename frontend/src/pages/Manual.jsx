import { useCallback, useEffect, useRef, useState } from 'react'
import { preferences, savePreset } from './Preferences'
import { post } from './Projects'

export function useManual(page, image, enabled, save) {
  const history = page?.history
  const drawing = history?.current
  const curve = drawing?.curves[drawing.active]
  const system = page?.systems.find(s => s.id === curve?.system)
  const [selected, select] = useState([])
  const [result, setResult] = useState({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(null)
  const gesture = useRef(null)
  const [preview, setPreview] = useState(null)

  async function run(action, options = {}) {
    if (pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    setError('')
    try {
      const systems = Object.fromEntries(page.systems.map(s =>
        [s.id, { ...s, width: image.width, height: image.height }]))
      const p = preferences()
      const { marker, size } = p
      const curveDefaults = action === 'create' ? {
        color: p.curveColor || undefined,
        stroke: Math.min(6, Math.max(1, p.curveStroke || 2)),
        kind: p.curveKind || 'function',
        dashed: p.curvePattern === 'dashed',
        pattern: p.curvePattern === 'dotted' ? 'dot' : p.curvePattern === 'dashdot' ? 'dash-dot' : 'normal',
      } : {}
      const response = await fetch('/api/digitization', {
        method: 'POST', signal: controller.signal, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, systems, history, selected, marker, size, ...curveDefaults, ...options }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'Check point coordinates and curve settings.')
      if (controller.signal.aborted) return
      if (action !== 'refresh') save({ history: {current:data.history.current}, selection:action==='select' })
      select(data.selected)
      setResult({ rows: data.rows, warning: data.warning })
      return true
    } catch (e) {
      if (!controller.signal.aborted) setError(e.message)
    } finally {
      if (pending.current === controller) {
        pending.current = null
        setBusy(false)
        setPreview(null)
      }
    }
  }

  useEffect(() => {
    select([])
    setResult({})
    setError('')
    setPreview(null)
    gesture.current = null
    if (enabled && curve) run('refresh')
    return () => {
      pending.current?.abort()
      pending.current = null
      setBusy(false)
    }
  }, [enabled, page?.systems, page?.revision])

  useEffect(() => {
    if (!enabled) return
    function shortcut(e) {
      if (e.target.matches('input, select, textarea, [contenteditable]')) return
      const key = e.key.toLowerCase()
      if (key === 'delete' && selected.length) {
        e.preventDefault()
        run('delete')
      } else if (key === 'escape') {
        gesture.current = null
        select([])
        setPreview(null)
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  })

  function pick(i, multi) {
    const next = multi ? (selected.includes(i) ? selected.filter(j => j !== i) : [...selected, i]) : [i]
    select(next)
    return next
  }

  function start(e, pixel) {
    if (busy || !curve?.visible) return
    const marker = e.target.dataset.point
    const multi = e.ctrlKey || e.metaKey
    if (marker === undefined && multi) { select([]); return }
    const index = Number(marker)
    const ids = marker === undefined ? [] : selected.includes(index) && !multi ? selected : pick(index, multi)
    if (marker !== undefined && !ids.includes(index)) return
    gesture.current = { pixel, ids, x: e.clientX, y: e.clientY }
  }

  function slide(e, scale) {
    const g = gesture.current
    if (!g) return
    const x = e.clientX - g.x, y = e.clientY - g.y
    if (Math.hypot(x, y) > 3) g.moved = true
    if (g.moved && g.ids.length) setPreview({ ids: g.ids, x: x / scale, y: y / scale })
  }

  async function finish(e, scale, snap) {
    const g = gesture.current
    gesture.current = null
    if (!g || e.shiftKey) { setPreview(null); return }
    const dx = e.clientX - g.x, dy = e.clientY - g.y
    if (g.moved || Math.hypot(dx, dy) > 3) {
      if (g.ids.length) run('move', { selected: g.ids, pixel: [dx / scale, dy / scale] })
    } else if (!g.ids.length && g.pixel) {
      try { run('add',{pixel:await snap(g.pixel,scale)}) }
      catch(error) {setError(error.message)}
    }
  }

  return { enabled, history, drawing, curve, system, selected, select, pick, run, busy, error, setError, image, page,
    ...result, start, slide, finish, gesture, preview,
    cancel() { if (gesture.current) { gesture.current = null; setPreview(null) } } }
}

function TraceLines({curve,positions,manual}) {
  const [ordered,setOrdered] = useState(null)
  const system = manual.page.systems.find(s => s.id===curve.system)
  const sort = curve.kind==='function' && !curve.breaks.length && curve.points.length>1 && system
  useEffect(() => {
    if (!sort) return
    const controller = new AbortController()
    const {width,height} = manual.image
    post('analysis?view=indices',{systems:{[curve.system]:{...system,width,height}},curves:[curve]},controller.signal)
      .then(response=>response.json()).then(({indices})=>{
        if (!controller.signal.aborted) setOrdered({curve,system,indices})
      }).catch(()=>{if (!controller.signal.aborted) setOrdered(null)})
    return ()=>controller.abort()
  },[curve,system,sort])
  if (sort && (ordered?.curve!==curve || ordered.system!==system)) return null
  const vertices = sort ? ordered.indices.map(i=>positions[i]) : positions
  return <svg width="100%" height="100%">{[0, ...curve.breaks].map((start,k) =>
    <polyline key={start} fill="none" stroke="currentColor" strokeWidth={curve.stroke || 2}
      strokeDasharray={curve.pattern==='dot'?'2 4':curve.pattern==='dash-dot'?'8 3 2 3':curve.dashed?'6 4':undefined}
      points={vertices.slice(start, curve.breaks[k]).map(pair => pair.join(',')).join(' ')} />)}</svg>
}

export function Overlay({ manual, view }) {
  const { drawing, selected, preview, enabled } = manual
  return drawing?.curves.map((curve, i) => {
    if (!curve.visible) return null
    const active = enabled && i === drawing.active
    const positions = curve.points.map(([x, y], j) => {
      const shift = active && preview?.ids.includes(j) ? preview : { x: 0, y: 0 }
      return [view.x + (x + shift.x) * view.scale, view.y + (y + shift.y) * view.scale]
    })
    return <div key={curve.id} className={'trace' + (active ? ' active' : '')} style={{ color: curve.color }}>
      {curve.lines && <TraceLines curve={curve} positions={positions} manual={manual}/>} 
      {(curve.markers !== false || active) && positions.map(([left, top], j) => <span key={j} data-point={j} title={curve.name + ' · ' + (j+1)}
        className={curve.marker + (active && selected.includes(j) ? ' chosen' : '')}
        style={{ left, top, width:curve.size, height:curve.size }} />)}
    </div>
  })
}

export function Field({ value, commit, display, ...props }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  const [editing, setEditing] = useState(false)
  const shown = editing ? draft : display ?? value
  return <input {...props} value={shown} onFocus={() => setEditing(true)}
    style={display == null ? undefined : { minWidth: (String(shown).length + 2) + 'ch' }} onChange={e => setDraft(e.target.value)}
    onKeyDown={e => {
      if (e.key === 'Enter') e.target.blur()
      if (e.key === 'Escape') setDraft(value)
    }}
    onBlur={() => {
      setEditing(false)
      if (draft !== value) commit(draft)
      setDraft(value)
    }} />
}

function CurveColor({ curve, update }) {
  const input = useRef(null)
  useEffect(() => {
    const node = input.current
    // The native change event fires when the picker commits a color.
    function commit() {
      if (node.value !== curve.color) update({ color: node.value })
    }
    node.addEventListener('change', commit)
    return () => node.removeEventListener('change', commit)
  }, [curve, update])
  return <input ref={input} aria-label="Color" type="color" defaultValue={curve.color} />
}

export function useTableWindow(count,source) {
  const [start,setStart] = useState(0)
  const showRow = useCallback(index => setStart(Math.floor(index/150)*150), [])
  useEffect(()=>setStart(0),[source])
  const offset = start<count ? start : 0
  const controls = count>150 && <div className="row actions">
    <button disabled={!offset} onClick={()=>setStart(offset-150)}>Previous</button>
    <small>{offset+1}–{Math.min(offset+150,count)} of {count}</small>
    <button disabled={offset+150>=count} onClick={()=>setStart(offset+150)}>Next</button>
  </div>
  return {offset,controls,showRow}
}

export default function Manual({ manual, page }) {
  const { curve, system, drawing, busy, selected, select, pick, rows, run, error, warning } = manual
  const {offset,controls} = useTableWindow(curve?.points.length||0,curve?.id)
  const update = changes => run('update', { changes })
  const [presets,setPresets] = useState(()=>preferences().presets || [])
  function remember() {
    const name = window.prompt('Style name')?.trim()
    if (!name) return
    try { setPresets(savePreset(name,curve)) } catch(e) {manual.setError(e.message)}
  }
  const axes = system?.mode === 'polar' ? ['Radius', 'Angle'] : ['X', 'Y']
  return <aside className="cal manual">
    <div className="tool-heading">
      <h2>Manual Digitization</h2>
      <button className="primary" disabled={busy} onClick={() => run('create', { system: page.systems[page.active].id })}>New Curve</button>
    </div>
    {(error || warning) && <div className="notice" role="alert">{error || warning}</div>}
    {!curve ? <p>Create a curve to start. Each curve uses its own coordinate system.</p> : <>
      <div className="row">
        <select aria-label="Curve" value={drawing.active} disabled={busy} onChange={e => run('select', { index: Number(e.target.value) })}>
          {drawing.curves.map((c,i) => <option key={c.id} value={i}>{i+1} · {c.name} ({c.points.length})</option>)}
        </select>
        <button disabled={busy} onClick={() => run('duplicate')}>Duplicate</button>
      </div>
      {drawing.curves.length>1 && <div className="row" title="Change the export column order">
        <button disabled={busy || !drawing.active} onClick={()=>run('reorder',{index:drawing.active-1})}>Earlier curve</button>
        <button disabled={busy || drawing.active===drawing.curves.length-1} onClick={()=>run('reorder',{index:drawing.active+1})}>Later curve</button>
      </div>}
      <label>Name<Field key={curve.id} value={curve.name} maxLength={100} commit={name => update({ name })} /></label>
      <label>System<select aria-label="Curve system" value={curve.system} disabled={busy}
        onChange={e => update({ system: e.target.value })}>
        {!system && <option value={curve.system}>Missing system</option>}
        {page.systems.map((s,i) => <option key={s.id} value={s.id}>{i+1} · {s.name}</option>)}
      </select></label>
      <label>Curve mode<select value={curve.kind || 'relation'} onChange={e => update({kind:e.target.value})}>
        <option value="relation">Relation · path order</option><option value="function">Function · sort X</option>
      </select></label>
      <small>Function orders single-path analysis and export by X. Relation keeps drawing order.</small>
      <details><summary>Curve style and visibility</summary>
      <div className="row">
        <label>Size<Field type="number" min="4" max="20" value={curve.size || 10} commit={size => update({size:Number(size)})}/></label>
        <label>Stroke<Field type="number" min="1" max="6" value={curve.stroke || 2} commit={stroke => update({stroke:Number(stroke)})}/></label>
      </div>
      <div className="row">
        <CurveColor key={curve.id + curve.color} curve={curve} update={update} />
        <select aria-label="Marker" value={curve.marker} onChange={e => update({ marker: e.target.value })}>
          {['circle','square','diamond','triangle','cross','plus'].map(s => <option key={s}>{s}</option>)}
        </select>
        <label><input type="checkbox" checked={curve.visible} onChange={e => update({ visible: e.target.checked })} />Show</label>
        <label><input type="checkbox" checked={curve.lines} onChange={e => update({ lines: e.target.checked })} />Lines</label>
      </div>
      <div className="row">
        <label title="Active edit handles stay visible"><input type="checkbox" checked={curve.markers!==false} onChange={e=>update({markers:e.target.checked})}/>Markers</label>
        <select aria-label="Line style" value={curve.dashed?'dash':curve.pattern||'normal'}
          onChange={e=>update({dashed:e.target.value==='dash',pattern:e.target.value==='dash'?'normal':e.target.value})}>
          <option value="normal">Solid</option><option value="dash">Dashed</option>
          <option value="dot">Dotted</option><option value="dash-dot">Dash-dot</option>
        </select>
      </div>
      <div className="row">
        <select aria-label="Apply style" value="" onChange={e=>{
          const {name,...style}=presets[Number(e.target.value)]
          update(style)
        }}><option value="" disabled>Apply preset</option>
          {presets.map((p,i)=><option key={p.name} value={i}>{p.name}</option>)}
        </select>
        <button onClick={remember}>Save style</button>
      </div>
      </details>
      <p>{curve.visible ? 'Click to add points. Select by row number · Ctrl-click to select several · Drag to move · Shift-drag to pan'
        : 'Enable Show to place or drag points.'}</p>
      <b>{curve.points.length} points · {selected.length} selected</b>
      <div className="row">
        <button onClick={() => select(curve.points.map((_,i) => i))}>Select all</button>
        <button disabled={!selected.length} onClick={() => run('up')}>↑ Up</button>
        <button disabled={!selected.length} onClick={() => run('down')}>↓ Down</button>
        <button className="danger" disabled={!selected.length} onClick={() => run('delete')}>Delete</button>
      </div>
      {controls}<div className="grid-scroll"><table>
        <thead><tr><th>#</th>{axes.map(a => <th key={a}>{a}</th>)}</tr></thead>
        <tbody>{curve.points.slice(offset,offset+150).map((point,j) => { const i=offset+j; return <tr key={curve.id + ':' + i} className={selected.includes(i) ? 'picked' : ''}>
          <td><button onClick={e => pick(i, e.ctrlKey || e.metaKey)}>{i+1}</button></td>
          {axes.map((a, axis) => {
            const row = rows?.[i]
            const formatted = ['date','dms'].includes(axis ? system?.sy : system?.sx)
            return <td key={a} title={point.join(', ') + ' px'}>{row
              ? <Field aria-label={a + ' point ' + (i+1)} display={formatted ? row.labels[axis] : row.data[axis].toFixed(3)} value={formatted ? row.labels[axis] : String(row.data[axis])}
                commit={value => run('edit', { selected: selected.includes(i) ? selected : [i], axis, value })} />
              : rows?.[i] === null ? 'Out of range' : '—'}</td>
          })}
        </tr>})}</tbody>
      </table></div>
      {selected.length > 1 && <small>Editing a selected cell sets that axis for all selected points.</small>}
      <div className="row">
        <button className="danger" onClick={() => run('clear')}>Clear Points</button>
        <button className="danger" onClick={() => run('deleteCurve')}>Delete Curve</button>
      </div>
    </>}
  </aside>
}
