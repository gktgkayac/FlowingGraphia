import { useEffect, useRef, useState } from 'react'
import { Pencil } from 'lucide-react'
import { Link } from 'react-router-dom'
import ReturnToDashboard from '../components/ReturnToDashboard'
import { post, projectSnapshot } from './Projects'
import './reports.css'

const sections = {
  overview: 'Project overview', image: 'Original image', calibration: 'Calibration details',
  methods: 'Extraction methods', smart: 'Smart recommendations', graphs: 'Reconstructed graphs',
  stats: 'Descriptive statistics', analysis: 'Mathematical analysis',
  discovery: 'Mathematical Model Discovery', comparison: 'Comparative Curve Analysis', data: 'Extracted data',
  history: 'Processing history', limitations: 'Limitations',
}

function toggle(list, key) {
  return list.includes(key) ? list.filter(item => item !== key) : [...list, key]
}

const defaultTitle = 'Untitled PDF'

function Setup({ image, project }) {
  const name = project.record?.name || 'Untitled project'
  const [options, setOptions] = useState(() => ({
    title: project.record?.name?.trim() || defaultTitle, author: '', description: '',
    precision: image.pages[image.number].options?.precision || 8, full: false, units: {},
    sections: Object.keys(sections).filter(key => !['discovery','comparison'].includes(key)),
    pages: { [image.number]: (image.pages[image.number].history?.current.curves || []).map(c => c.id) },
  }))
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(null)
  const title = draft ?? options.title
  const titleChanged = title !== options.title
  const cancelTitle = useRef(false)
  const [pdf, setPdf] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef(null)
  const url = pdf?.options === options && pdf.image === image && pdf.name === name ? pdf.url : null
  useEffect(() => () => { if (url) URL.revokeObjectURL(url) }, [url])
  useEffect(() => () => pending.current?.abort(), [image, name])

  function update(values) {
    pending.current?.abort()
    setBusy(false)
    setPdf(null)
    setError('')
    setOptions(old => ({ ...old, ...values }))
  }

  function finishTitle(event) {
    const nextTitle = cancelTitle.current ? options.title : event.currentTarget.value.trim() || defaultTitle
    cancelTitle.current = false
    setEditing(false)
    setDraft(null)
    if (nextTitle === options.title) return
    const next = { ...options, title: nextTitle }
    setOptions(next)
    if (url || busy) generate(next)
  }

  const titleInput = {
    value: title, maxLength: 160,
    onChange: event => setDraft(event.target.value),
    onBlur: finishTitle,
    onKeyDown: event => {
      if (event.nativeEvent.isComposing) return
      if (event.key === 'Enter' || event.key === 'Escape') {
        event.preventDefault()
        cancelTitle.current = event.key === 'Escape'
        event.currentTarget.blur()
      }
    },
  }

  async function generate(config = options) {
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    setError('')
    setPdf(null)
    try {
      const snapshot = await projectSnapshot(image, name)
      const result = await post('reports', { project: snapshot, options: config }, controller.signal)
      const filename = decodeURIComponent(result.headers.get('Content-Disposition').split("UTF-8''")[1])
      const blob = await result.blob()
      if (!controller.signal.aborted) setPdf({ url: URL.createObjectURL(blob), filename, options: config, image, name })
    } catch (e) {
      if (!controller.signal.aborted) setError(e.message)
    } finally {
      if (pending.current === controller) setBusy(false)
    }
  }

  function selectPage(key, curves) {
    const pages = { ...options.pages }
    if (pages[key]) delete pages[key]
    else pages[key] = curves.map(c => c.id)
    update({ pages })
  }

  const valid = options.title.trim() && options.sections.length && Object.keys(options.pages).length &&
    Number.isInteger(options.precision) && options.precision >= 1 && options.precision <= 17
  return <div className="report-layout">
    <div className="box report-config">
      <div className="report-scroll">
        <h2 className="report-name">
          {editing ? <input {...titleInput} autoFocus aria-label="Edit report title" onFocus={e => e.target.select()} /> :
            <button type="button" title="Edit report title" onClick={() => setEditing(true)}>
              <span>{title.trim() || defaultTitle}</span><Pencil size={15} aria-hidden="true" />
            </button>}
        </h2>
        <label>Title<input {...titleInput} /></label>
        <details className="report-details">
          <summary>Author and description</summary>
          <label>Author<input placeholder="Optional" value={options.author} maxLength={120} onChange={e => update({ author: e.target.value })} /></label>
          <label>Description<textarea rows={2} placeholder="Optional" maxLength={1600} value={options.description}
          onChange={e => update({ description: e.target.value })} /></label>
        </details>
        <div className="actions report-options">
          <label>Digits<input type="number" min="1" max="17" value={options.precision}
            onChange={e => update({ precision: Number(e.target.value) })} /></label>
          <label>Data<select value={options.full ? 'full' : 'compact'} onChange={e => update({ full: e.target.value === 'full' })}>
            <option value="compact">Compact</option><option value="full">Full tables</option>
          </select></label>
        </div>
        <div className="report-section"><b>Sections</b>
          <button onClick={() => update({ sections: Object.keys(sections) })}>All</button>
          <button onClick={() => update({ sections: [] })}>None</button>
        </div>
        <div className="report-checks">
          {Object.entries(sections).map(([key, label]) => <label key={key}>
            <input type="checkbox" checked={options.sections.includes(key)}
              onChange={() => update({ sections: toggle(options.sections, key) })} />{label}
          </label>)}
        </div>
        <div className="report-section"><b>Source pages and curves</b></div>
        {Object.entries(image.pages).map(([key, page]) => {
          const curves = page.history?.current.curves || []
          const selected = options.pages[key]
          return <div key={key} className="report-page">
            <label><input type="checkbox" checked={!!selected} onChange={() => selectPage(key, curves)} />
              Page {key} · {curves.length} curves · {page.systems.length} systems</label>
            <small>{page.recommendation ? 'Ranking available' : 'No ranking'} · {page.fit?.method && page.fit.method !== 'none' ? page.fit.method + ' preview' : 'No active fit'}</small>
            {selected && <>
              {curves.map(curve => <label key={curve.id}>
                <input type="checkbox" checked={selected.includes(curve.id)} onChange={() =>
                  update({ pages: { ...options.pages, [key]: toggle(selected, curve.id) } })} />
                {curve.name} · {curve.points.length} points · {curve.derived?.fit.method || curve.extraction?.method ||
                  (curve.manual ? 'manual' : 'origin unrecorded')}
              </label>)}
              {page.systems.map(s => <details key={s.id}>
                <summary>{s.name} · {s.mode} · {s.points.length} references</summary>
                {(s.mode === 'polar' ? ['Radius'] : ['X','Y']).map((axis, i) => {
                  if (['date','dms'].includes(i ? s.sy : s.sx)) return null
                  const units = options.units[s.id] || [s.xUnit||'', s.yUnit||'']
                  return <label key={axis}>{axis} unit<input placeholder="Optional" maxLength={28} value={units[i]}
                    onChange={e => update({ units: { ...options.units, [s.id]: units.map((u,j) => i === j ? e.target.value : u) } })} /></label>
                })}
              </details>)}
            </>}
          </div>
        })}
      </div>
      <div className="report-buttons">
        {error && <p role="alert">{error}</p>}
        {!valid && <small>Enter a title, 1–17 digits, and select a section and source page.</small>}
        <div className="actions">
          <button className="primary" disabled={busy || !valid} onClick={() => generate()}>{busy ? 'Generating…' : 'Generate Preview'}</button>
          {url && !titleChanged ? <a download={pdf.filename} href={url}>Download PDF</a> : <button disabled>Download PDF</button>}
        </div>
      </div>
    </div>
    <div className="report-preview">
      <div className="report-brand"><em>Flowing Graphia</em><span>From curves to clarity.</span></div>
      <div className="report-paper">
      {url && titleChanged && <div role="status">Confirm the title to refresh the preview.</div>}
      {url ? <iframe hidden={titleChanged} title="PDF preview" src={url} /> : <div role="status">
        <h2>{busy ? 'Preparing PDF…' : 'PDF preview'}</h2>
        {busy ? 'Rendering the selected sections locally.' : 'Generate a preview to enable download.'}
      </div>}
      </div>
    </div>
  </div>
}

export default function Reports({ image, project }) {
  return <main className="manage reports">
    <div className="studio-head">
      <ReturnToDashboard /><h1>Report Generator</h1>
      <Link to="/studio">Studio</Link><Link to="/data">Data Explorer</Link><Link to="/projects">Library</Link>
    </div>
    {image ? <Setup image={image} project={project} /> : <div className="box actions">
      Choose a source image or open a project to generate a PDF.
      <Link to="/studio">Import image</Link><Link to="/projects">Open Project</Link>
    </div>}
  </main>
}
