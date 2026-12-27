import { useEffect, useRef, useState } from 'react'
import { post } from './Projects'

const fmt = n => n == null ? 'Undefined' : Number(n.toPrecision(4)).toString()
const parameter = n => Number(n.toPrecision(5)).toString()
function metric(model, key) {
  const value = model.metrics[key]
  if (key !== 'R²' || value == null || value < .9999) return fmt(value)
  if (value === 1 && model.metrics.RMSE > 0) return '≈ 1'
  return Number(value.toPrecision(6)) === 1 ? String(value) : Number(value.toPrecision(6)).toString()
}
const pairs = list => list.map(pair => '[' + pair.map(fmt).join(', ') + ']').join(' · ') || 'None'

const hints = {
  'R²': 'Fraction of variation explained by the fit. Closer to 1 is better.',
  RMSE: 'Root mean square error gives larger errors more weight.',
  MAE: 'Mean absolute error is the average size of a difference.',
  AICc: 'Compares fit and complexity for the same data. Lower is better.',
  Pearson: 'Strength of a linear relationship, from −1 to 1.',
  Spearman: 'How closely the ranks move together, from −1 to 1.',
  'Signed area': 'Area between curves with positive and negative differences cancelling.',
  'Absolute area': 'Total area between curves regardless of direction.',
  'Mean difference': 'Average comparison value minus reference value.',
  'Max |difference|': 'Largest absolute difference at a shared sample.',
}

function Equation({ text }) {
  const rounded = text.replace(/-?\d+\.\d+(?:e[+-]?\d+)?/gi, m => {
    const n = Number(m)
    if (!Number.isFinite(n)) return m
    const abs = Math.abs(n)
    if (abs !== 0 && (abs < 1e-3 || abs >= 1e5)) return n.toExponential(3)
    return Number(n.toPrecision(4)).toString()
  })
  const compact = rounded
    .replace(/=\s*-\s*/g, '= −')
    .replace(/\s+\+\s*/g, ' + ')
    .replace(/\s+-\s*/g, ' − ')
  return <span title={`Full precision: ${text}`}>{compact.split(/\^(\d+|\([^)]+\))/).map((part, i) =>
    i % 2 ? <sup key={i}>{part.replace(/[()]/g, '')}</sup> : part)}</span>
}

function Comparison({ result }) {
  return <>
    <p><b>Shared X</b> {pairs(result.ranges)}</p>
    <div className="measures">{Object.entries(result.metrics).map(([key,value]) =>
      <div key={key}><span title={hints[key]}>{key}</span><strong>{fmt(value)}</strong></div>)}</div>
    <p><b>Intersections (X, Y)</b> {pairs(result.intersections)}</p>
    {result.ranges.length > 1 && <small>Gaps are excluded. If one line covers another, a crossing may fall inside a gap.</small>}
    <p>Coincident X intervals {pairs(result.overlaps)}</p>
    <details><summary>Inspect aligned observations</summary>
      <div className="table-scroll"><table><thead><tr>
        {['Path', ...result.columns].map(h => <th key={h} title={hints[h]}>{h}</th>)}
      </tr></thead><tbody>{result.segments.map((segment,i) => segment.map((row,j) =>
        <tr key={i+'-'+j}><td>{i+1}</td>{row.map((v,k) => <td key={k}>{fmt(v)}</td>)}</tr>))}
      </tbody></table></div>
    </details>
  </>
}

function ModelDetails({ model, system }) {
  const [copiedEq, setCopiedEq] = useState(false)
  const wave = model.sinusoidal
  const xUnit = system?.xUnit || 'X unit'
  const yUnit = system?.yUnit || 'Y units'
  const labels = ['power', 'exponential'].includes(model.name)
    ? ['Amplitude', model.name === 'power' ? 'Exponent' : 'Rate']
    : ['Intercept', model.name === 'logarithmic' ? 'ln(x)' : 'x', 'x²', 'x³']
  return <>
    <div className="equation-row">
      <p className="equation"><Equation text={model.equation}/></p>
      <button
        type="button"
        className="eq-copy-btn"
        title="Copy full-precision equation"
        onClick={() => {
          navigator.clipboard?.writeText(model.equation).catch(() => {})
          setCopiedEq(true)
          setTimeout(() => setCopiedEq(false), 1400)
        }}
      >
        {copiedEq ? 'Copied' : 'Copy'}
      </button>
    </div>
    <div className="coefficients" aria-label="Coefficients">
      {wave ? [
        ['Amplitude A', wave.amplitude, yUnit],
        ['Angular frequency B', wave.angular_frequency, 'rad/' + xUnit],
        ['Phase C', wave.phase, 'rad'],
        ['Vertical offset D', wave.offset, yUnit],
        ['Phase shift', wave.phase_shift, xUnit],
        ['Period', wave.period, xUnit],
        ['Frequency', wave.frequency, 'cycles/' + xUnit],
      ].map(([label,value,unit]) => <span key={label}>{label} <b title={String(value)}>{parameter(value)}</b> {unit}</span>)
        : model.coefficients.map((value,i) => <span key={i}>{labels[i]} <b title={String(value)}>{parameter(value)}</b></span>)}
    </div>
    <div className="measures">{Object.entries(model.metrics).map(([key,value]) =>
      <div key={key}><span title={hints[key]}>{key}</span>
        <strong title={value == null ? undefined : String(value)}>{metric(model,key)}</strong></div>)}</div>
  </>
}

const equations = {
  linear: 'a + bx',
  quadratic: 'a + bx + cx\u00b2',
  cubic: 'a + bx + cx\u00b2 + dx\u00b3',
  exponential: 'a exp(bx)',
  logarithmic: 'a + b ln(x)',
  power: 'a x^(b)',
  sinusoidal: 'D + A sin(Bx + C)',
}
const families = Object.keys(equations)
const title = name => name[0].toUpperCase() + name.slice(1)

function ModelPicker({models, choose, busy}) {
  return <div className="model-picker" role="group" aria-label="Model families">
    {families.map(name => <label key={name}>
      <input type="checkbox" aria-label={title(name)} checked={models.includes(name)} disabled={busy}
        onChange={() => choose(families.filter(m => m === name ? !models.includes(m) : models.includes(m)))}/>
      <b>{title(name)}</b>
      <Equation text={'y = '+equations[name]}/>
    </label>)}
    <div>
      <button disabled={busy || models.length === families.length} onClick={() => choose(families)}>Select All</button>
      <button disabled={busy || !models.length} onClick={() => choose([])}>Clear Selection</button>
    </div>
  </div>
}

function Models({ result, system }) {
  const {ranked, recommendation, unavailable} = result
  const metrics = Object.keys(ranked[0]?.metrics || {})
  return <>
    {recommendation ? <h2 className="best-model">Recommended model <strong>{title(recommendation)}</strong></h2>
      : <h2>No model recommended</h2>}
    <p>{result.note}</p>
    {Object.entries(unavailable).map(([name, reason]) =>
      <p className="fit-warning" key={name}><b>{title(name)}</b> {reason}</p>)}
    {!!ranked.length && <div className="table-scroll"><table aria-label="Model comparison">
      <thead><tr><th>Rank / model</th>{metrics.map(k => <th key={k} title={hints[k]}>{k}</th>)}</tr></thead>
      <tbody>{ranked.map((m,i) => <tr key={m.name} className={m.name === recommendation ? 'best-model' : ''}>
        <td>{i+1}. {title(m.name)}</td>
        {metrics.map(k => <td key={k} title={String(m.metrics[k] ?? 'Undefined')}>{metric(m,k)}</td>)}
      </tr>)}</tbody>
    </table></div>}
    {ranked.map((model,i) => <article key={model.name} className="fit-detail">
      <b>{i+1}. {title(model.name)}</b>
      {model.warnings?.map(w => <p className="fit-warning" key={w}>{w}</p>)}
      {model.residual_note && <small className="fit-info">{model.residual_note}</small>}
      <ModelDetails model={model} system={system}/>
    </article>)}
  </>
}

const emptyCurves = []

export default function useScience({ kind, saved, modelSelection, curves = emptyCurves, active, systems, update, download, revision }) {
  const [selections,setSelections] = useState({})
  const [previews,setPreviews] = useState({})
  const selection = selections[kind]
  const cached = previews[kind]
  const discovery = kind === 'discovery'
  const models = modelSelection ?? saved?.models ?? families
  function choose(modelSelection) {
    setError('')
    setPreviews(old => ({...old, discovery:null}))
    update({modelSelection, discovery:null})
  }
  const find = id => curves.find(c => c.id === id)
  const first = find(saved?.ids[0]) || find(selection?.[0]) || active
  const second = find(saved?.ids[1]) || find(selection?.[1]) || curves.find(c => c.id !== first?.id)
  const ids = discovery ? [first?.id] : [first?.id, second?.id || '']
  const preview = cached && cached.saved === saved && cached.curves === curves &&
    cached.revision === revision ? cached.data : null
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const result = preview?.study.result
  const pending = useRef(null)

  function reset() {
    setError('')
    setPreviews(old => ({ ...old, [kind]: null }))
    if (saved) update({ [kind]: null })
  }

  async function analyze(signal, restoring = false) {
    setBusy(true)
    setError('')
    try {
      const response = await post('science', { ids, systems, curves: ids.map(find), models: discovery ? models : undefined }, signal)
      const data = await response.json()
      if (signal?.aborted) return
      if (restoring && saved.fingerprint !== data.study.fingerprint) {
        reset()
        setError('Source changed. Run the analysis again.')
        return
      }
      setPreviews(old => ({ ...old, [kind]: { data, curves, revision, saved: restoring ? saved : data.study } }))
      if (!restoring) update({ [kind]: data.study })
    } catch (e) {
      if (!signal?.aborted) setError(e.message)
    } finally {
      if (!signal?.aborted) setBusy(false)
    }
  }

  useEffect(() => {
    const controller = new AbortController()
    pending.current = controller
    setBusy(false)
    setError('')
    if (kind !== 'data' && saved && !preview && saved.ids.every(find)) analyze(controller.signal, true)
    return () => controller.abort()
  }, [kind, revision, curves])

  if (kind === 'data') return { busy: false }

  const controls = <>
    {ids.map((id,i) => <label className="curve-select" key={i}>{discovery ? 'Curve' : i ? 'Comparison' : 'Reference'}
      <select disabled={busy} value={id} onChange={e => {
        reset()
        const next = ids.map((old,j) => i === j ? e.target.value : old)
        setSelections(old => ({ ...old, [kind]: next }))
      }}>{curves.map(c => <option key={c.id} value={c.id}>{c.name} · {systems[c.system]?.name}</option>)}</select>
    </label>)}
    <div className="actions analysis-actions">
      <button className="primary" disabled={busy || !first || (discovery ? !models.length : !ids[1] || ids[0] === ids[1])}
        onClick={() => analyze(pending.current.signal)}>{busy ? 'Analyzing…' : discovery ? 'Fit Selected Models' : 'Compare Curves'}</button>
      {result && <button onClick={() => download(JSON.stringify(preview.study, null, 2),
        kind + '.json', 'application/json')}>Export JSON</button>}
    </div>
    {discovery && <ModelPicker models={models} choose={choose} busy={busy}/>}
    <small className="analysis-hint">{discovery ? 'Select one or more models. Recommendations need 5 distinct X values. Sinusoidal fits need 12 observations across a full cycle. Residuals are observed Y minus fitted Y.'
      : 'Use distinct curves with matching calibration and units. Difference = comparison − reference. Only shared intervals are plotted.'}</small>
    {!discovery && !ids[1] && <small>Add a second curve in Studio to compare.</small>}
    {error && <p role="alert">{error}</p>}
  </>
  const results = result && <section className="science science-results">
    <div className="box">
      {discovery ? <Models result={result} system={systems[find(ids[0])?.system]}/> : <Comparison result={result}/>}
      {!discovery && <p role="status">{result.note}</p>}
    </div>
    {preview.plot && <div className="box science-plot"><img width="100%" src={'data:image/png;base64,'+preview.plot}
      alt={discovery ? 'Observations, fitted models and residuals' : 'Shared curves, intersections and difference profile'} /></div>}
  </section>
  return { controls, results, busy }
}
