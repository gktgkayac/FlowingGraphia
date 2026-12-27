import { useEffect, useState } from 'react'
import { Detect } from './Workspace'
import { preferences } from './Preferences'

const modes = {
  cartesian: ['Cartesian', ['XY', 'XY', 'XY'], 'Click three known ticks forming a triangle. Enter graph values below, or detect axes and check the bounds.'],
  floating: ['Floating axes', ['X', 'X', 'Y', 'Y'], 'Place two X ticks, then two Y ticks.'],
  polar: ['Polar', ['', 'RA'], 'Place the center, then a known radius and angle.'],
  bar: ['Scale bar', ['', 'L'], 'Place the origin and end of the bar. The bar points along +X.'],
}
const fields = { X: 'X', Y: 'Y', R: 'Radius', A: 'Angle', L: 'Length' }
const scales = { linear: 'Linear', log: 'Log', date: 'Date/time', dms: 'DMS' }

function fresh(name, mode) {
  const p = preferences()
  return {
    id: crypto.randomUUID(),
    name,
    mode: mode || p.coordMode || 'cartesian',
    sx: p.scaleX || 'linear',
    sy: p.scaleY || 'linear',
    unit: p.angleUnit || 'deg',
    clockwise: !!p.clockwise,
    points: [],
  }
}

export function emptyPage() {
  return { systems: [fresh('System 1')], active: 0 }
}

export function useCalibration(system, image, x, y) {
  const [result, setResult] = useState(null)
  // Incomplete references need validation only when edited.
  const incomplete = system && system.points.length < pointLimit(system)
  if (incomplete) x = y = null
  useEffect(() => {
    if (!system) return
    const controller = new AbortController()
    const send = async () => {
      try {
        const response = await fetch('/api/calibration', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            system: { ...system, width: image.width, height: image.height },
            pixel: x == null ? null : [x, y],
          }),
        })
        if (!response.ok) throw new Error()
        const data = await response.json()
        if (!controller.signal.aborted) setResult({ system, x, y, ...data })
      } catch {
        if (!controller.signal.aborted) setResult({ system, error: 'Calibration API unavailable.' })
      }
    }
    const timer = setTimeout(send,x==null?0:32)
    return () => { clearTimeout(timer); controller.abort() }
  }, [system, image?.width, image?.height, x, y])
  if (result?.system !== system || !system) return {}
  return { ...result, labels: result.x === x && result.y === y ? result.labels : null }
}

export function pointLimit(system) {
  return modes[system.mode][1].length
}

export default function Calibration({
  image, page, save, edit, status,
  checkMode = false, setCheckMode, checkPoint = null, setCheckPoint,
}) {
  const { systems, active } = page
  const system = systems[active]
  const { name, mode, points } = system
  const [, roles, hint] = modes[mode]
  const [trueX, setTrueX] = useState('')
  const [trueY, setTrueY] = useState('')

  const isCalibrated = !status.error && points.length >= pointLimit(system)

  // Compute residual accuracy when user enters true known tick values
  let residual = null
  if (checkPoint?.labels?.length >= 2 && (trueX !== '' || trueY !== '')) {
    const mx = Number(checkPoint.values ? checkPoint.values[0] : checkPoint.labels[0])
    const my = Number(checkPoint.values ? checkPoint.values[1] : checkPoint.labels[1])
    const tx = trueX !== '' ? Number(trueX) : null
    const ty = trueY !== '' ? Number(trueY) : null
    const refXs = points.map(p => Number(p.a)).filter(Number.isFinite)
    const refYs = points.map(p => Number(p.b)).filter(Number.isFinite)
    const spanX = refXs.length >= 2 ? Math.max(...refXs) - Math.min(...refXs) : 0
    const spanY = refYs.length >= 2 ? Math.max(...refYs) - Math.min(...refYs) : 0
    const dx = tx !== null && Number.isFinite(tx) && Number.isFinite(mx) ? Math.abs(mx - tx) : null
    const dy = ty !== null && Number.isFinite(ty) && Number.isFinite(my) ? Math.abs(my - ty) : null
    const pctX = dx !== null ? (spanX > 0 ? (dx / spanX) * 100 : (Math.abs(tx) > 1e-12 ? (dx / Math.abs(tx)) * 100 : 0)) : null
    const pctY = dy !== null ? (spanY > 0 ? (dy / spanY) * 100 : (Math.abs(ty) > 1e-12 ? (dy / Math.abs(ty)) * 100 : 0)) : null
    const worst = Math.max(pctX ?? 0, pctY ?? 0)
    const grade = worst < 0.5 ? 'excellent' : worst < 2.0 ? 'good' : 'warn'
    if (dx !== null || dy !== null) residual = { dx, dy, pctX, pctY, worst, grade }
  }

  function add() {
    let n = 1
    while (systems.some(s => s.name === 'System ' + n)) n++
    save({ systems: [...systems, fresh('System ' + n)], active: systems.length })
  }

  function remove() {
    const linked = page.history?.current.curves.some(curve => curve.system === system.id)
    if ((points.length || linked) && !window.confirm('Delete this calibration? Unsaved references will be lost and linked curves will need another system.')) return
    if (page.measurements?.some(m=>m.system===system.id)) {
      window.alert('Delete the measurements using this system before removing it.')
      return
    }
    const remaining = systems.filter((_, i) => i !== active)
    save(remaining.length ? { systems: remaining, active: Math.max(0, active - 1) } : emptyPage())
  }

  function reset(changes) {
    if (!points.length || window.confirm('Clear these references? Unsaved calibration changes will be lost.')) edit(changes)
  }

  function updatePoint(index, changes) {
    edit({ points: points.map((p, i) => i === index ? { ...p, ...changes } : p) })
  }

  return <aside className="cal">
    <h2>Calibration</h2>
    <div className="row">
      <select aria-label="Coordinate system" value={active} onChange={e => save({ systems, active: Number(e.target.value) })}>
        {systems.map((s, i) => <option key={i} value={i}>{i + 1} · {s.name}</option>)}
      </select>
      <button onClick={add}>Add</button>
      <button className="danger" onClick={remove}>Delete</button>
    </div>
    <label>Name <input value={name} onChange={e => edit({ name: e.target.value })} /></label>
    <label>Mode <select aria-label="Mode" value={mode} onChange={e => reset({ ...fresh(name, e.target.value), id: system.id })}>
      {Object.entries(modes).map(([key, [title]]) => <option key={key} value={key}>{title}</option>)}
    </select></label>
    {['cartesian', 'floating'].includes(mode) && <>
      <div className="row">{['sx', 'sy'].map(axis => <label key={axis}>{axis === 'sx' ? 'X' : 'Y'}
        <select aria-label={axis === 'sx' ? 'X scale' : 'Y scale'} value={system[axis]} onChange={e => edit({ [axis]: e.target.value })}>
          {Object.entries(scales).map(([key, title]) => <option key={key} value={key}>{title}</option>)}
        </select>
      </label>)}</div>
      {[system.sx, system.sy].includes('date') && <small>ISO date/time · 2025-01-01T12:30</small>}
      {[system.sx, system.sy].includes('dms') && <small>Signed D:M:S · -12:30:00</small>}
    </>}
    {mode === 'polar' && <>
      <label>Angle<select value={system.unit} onChange={e => edit({ unit: e.target.value })}>
        <option value="deg">Degrees</option><option value="rad">Radians</option>
      </select></label>
      <label><input type="checkbox" checked={system.clockwise} onChange={e => edit({ clockwise: e.target.checked })} />Clockwise</label>
    </>}
    {mode!=='polar' && <div className="row">{['xUnit','yUnit'].map(k=><label key={k}>{k[0].toUpperCase()} unit
      <input maxLength={28} value={system[k]||''} placeholder="e.g. mm" onChange={e=>edit({[k]:e.target.value})}/>
    </label>)}</div>}
    {mode==='cartesian' && <Detect key={system.id} image={image} edit={edit}/>}
    <p>{hint} Drag markers to adjust. Shift-drag to pan.</p>
    <div className={status.error ? 'notice' : 'ready'}>{status.error || status.status || 'Checking…'}</div>
    {points.map((p, i) => <div key={p.slot} className="reference">
      <div className="row"><b>{p.slot + 1}</b><small>Image · {p.x.toFixed(2)}, {p.y.toFixed(2)} px</small>
        <button className="danger" aria-label={'Remove point ' + (p.slot + 1)}
          onClick={() => edit({ points: points.filter((_, j) => j !== i) })}>×</button>
      </div>
      <div className="row">{[...roles[p.slot]].map(role => {
        const key = 'YA'.includes(role) ? 'b' : 'a'
        return <label key={role}>{fields[role]}<input aria-label={fields[role] + ' ' + (p.slot+1)}
          value={p[key]} onChange={e => updatePoint(i, { [key]: e.target.value })} /></label>
      })}</div>
    </div>)}
    {isCalibrated && setCheckMode && (
      <div className="cal-verify-box">
        <div className="row">
          <strong>Accuracy Check (4th Point)</strong>
          <button
            type="button"
            className={checkMode ? 'primary' : ''}
            onClick={() => {
              const next = !checkMode
              setCheckMode(next)
              if (!next) { setCheckPoint?.(null); setTrueX(''); setTrueY('') }
            }}
          >
            {checkMode ? 'Done' : 'Verify'}
          </button>
        </div>
        {checkMode && !checkPoint && (
          <small>Click any known 4th grid intersection on the plot to measure calibration error.</small>
        )}
        {checkPoint && (
          <>
            <small className="cal-verify-readout">
              Measured: <b>{checkPoint.loading ? 'Computing…' : checkPoint.labels ? checkPoint.labels.join(' , ') : (checkPoint.error || '—')}</b>
            </small>
            <div className="row">
              <label>True X <input type="number" step="any" placeholder="Known X" value={trueX} onChange={e => setTrueX(e.target.value)} /></label>
              <label>True Y <input type="number" step="any" placeholder="Known Y" value={trueY} onChange={e => setTrueY(e.target.value)} /></label>
            </div>
            {residual && (
              <div className={`cal-residual-grade is-${residual.grade}`}>
                <span>
                  {residual.grade === 'excellent' ? 'Excellent (< 0.5%)' : residual.grade === 'good' ? 'Good (< 2%)' : 'Skew / Offset Warning'}
                </span>
                <b>
                  {residual.pctX !== null ? `ΔX ${residual.pctX.toFixed(2)}%` : ''}
                  {residual.pctX !== null && residual.pctY !== null ? ' · ' : ''}
                  {residual.pctY !== null ? `ΔY ${residual.pctY.toFixed(2)}%` : ''}
                </b>
              </div>
            )}
          </>
        )}
      </div>
    )}
    <div className="row">
      <button className="danger" onClick={() => reset({ points: [] })}>Clear points</button>
      <button className="danger" onClick={() => reset({ ...fresh(name), id: system.id })}>Reset system</button>
    </div>
  </aside>
}
