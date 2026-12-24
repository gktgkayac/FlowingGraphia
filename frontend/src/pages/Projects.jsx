import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import ReturnToDashboard from '../components/ReturnToDashboard'
import './management.css'

export async function request(path, options) {
  const response = await fetch('/api/' + path, options)
  if (!response.ok) {
    const error = await response.json().catch(() => ({}))
    const issue = error.detail?.[0]
    throw new Error(typeof error.detail === 'string' ? error.detail :
      issue?.msg ? issue.loc.at(-1) + ' · ' + issue.msg : 'Check the entered values and local API.')
  }
  return response
}

export function post(path, data, signal) {
  return request(path, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data), signal })
}

export async function previewFile(file, number, signal) {
  const query = new URLSearchParams({ filename: file.name, number })
  const result = await request('images/preview?' + query, { method: 'POST', body: file, signal })
  const metadata = JSON.parse(result.headers.get('X-Image-Metadata'))
  const url = URL.createObjectURL(await result.blob())
  try {
    const preview = new Image()
    preview.src = url
    await preview.decode()
    signal?.throwIfAborted()
    return { ...metadata, file, url }
  } catch (error) {
    URL.revokeObjectURL(url)
    throw error
  }
}

function sourceBytes(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result.split(',')[1])
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

// Store immutable page and File references. Recreate only the preview when crossing a source boundary.
function snapshot({pages,file,number}) { return {pages,file,number} }

export function useDocument() {
  const [image,set] = useState(null)
  function update(action) {
    set(old => {
      const next = typeof action === 'function' ? action(old) : action
      if (!next || !old || old===next || (next.file!==old.file && !next.replacement)) return next
      const page = next.pages[next.number]
      if (next.number!==old.number || page.selection) return {...next, timeline:old.timeline}
      const {past=[],group} = old.timeline || {}
      const stack = page.group && page.group===group ? past : [...past.slice(-24),snapshot(old)]
      // Keep at most two different original files across replacement boundaries.
      const files = new Set([next.file])
      let first = stack.length
      while (first && files.add(stack[first-1].file).size<=2) first--
      return {...next,replacement:false,timeline:{past:stack.slice(first),future:[],group:page.group}}
    })
  }
  async function travel(direction) {
    const undo = direction==='undo'
    const source = undo?'past':'future'
    const target = undo?'future':'past'
    const timeline = image?.timeline
    const entry = timeline?.[source]?.at(-1)
    if (!entry) return
    const same = entry.file===image.file && entry.number===image.number
    const preview = same ? image : await previewFile(entry.file,entry.number)
    const page = entry.pages[entry.number]
    const pages = {...entry.pages,[entry.number]:{...page,revision:crypto.randomUUID()}}
    set(old => old!==image ? old : {...preview,pages,timeline:{
      [source]:timeline[source].slice(0,-1),[target]:[...timeline[target],snapshot(image)]
    }})
  }
  return [image,update,travel]
}

export function changePage(page, changes, group) {
  const next = {...page,...changes,group,selection:!!changes.selection}
  if (page.discovery && !next.modelSelection) next.modelSelection = page.discovery.models
  if (page.discovery && (changes.history || changes.systems)) {
    const source = state => {
      const curve = state.history?.current.curves.find(c => c.id === page.discovery.ids[0])
      if (!curve) return null
      const system = state.systems.find(s => s.id === curve.system)
      return [curve.points,curve.system,curve.lines,curve.breaks,curve.kind,system]
    }
    if (JSON.stringify(source(page)) !== JSON.stringify(source(next))) next.discovery = null
  }
  return next
}

export function WorkspaceHistory({ image, save, disabled }) {
  return <div className="actions" title="Undo or redo the last project edit">
    <button disabled={disabled || !image?.timeline?.past?.length} onClick={() => save({travel:'undo'})}>Undo</button>
    <button disabled={disabled || !image?.timeline?.future?.length} onClick={() => save({travel:'redo'})}>Redo</button>
  </div>
}

export function pageData(page) {
  const {systems,active,filters,cleaning,options,fit,grid,guides,measurements,background,modelSelection,discovery,comparison,recommendation} = page
  return {systems,active,filters,cleaning,options,fit,grid,guides,measurements,background,modelSelection,discovery,comparison,recommendation,
    drawing:page.history?.current}
}

export function restorePage({drawing,...page}) {
  return {...page,history:{current:drawing}}
}

export async function projectSnapshot(image, name) {
  const pages = Object.fromEntries(Object.entries(image.pages).map(([number, page]) =>
    [number, pageData(page)]))
  return { version: 1, name, filename: image.filename, source: await sourceBytes(image.file), pages, number: image.number }
}

export function useProject(image, setImage) {
  const [record, setRecord] = useState(null)
  const [saved, setSaved] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const dirty = !!image && image !== saved
  const navigate = useNavigate()
  useEffect(() => {
    if (!dirty) return
    function warn(e) { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  function discard() {
    return !busy && (!dirty || window.confirm('Discard unsaved project changes?'))
  }

  function clear() {
    setRecord(null)
    setSaved(null)
    setImage(null)
    setError('')
  }

  async function save(asCopy = false) {
    if (!image || busy) return
    const name = !record || asCopy
      ? window.prompt('Project name', record ? record.name + ' copy' : image.filename.replace(/\.[^.]+$/, ''))?.trim()
      : record.name
    if (!name) return
    setBusy(true)
    setError('')
    try {
      const suffix = record && !asCopy ? '?identifier=' + record.id : ''
      const response = await post('projects' + suffix, await projectSnapshot(image, name))
      setRecord(await response.json())
      setSaved(image)
    } catch (e) { setError(e.message) }
    finally { setBusy(false) }
  }

  async function open(id, file) {
    if (!discard()) return
    setBusy(true)
    setError('')
    try {
      if (file) {
        const imported = await request('projects', { method: 'POST', body: file,
          headers: { 'Content-Type': 'application/octet-stream' } })
        id = (await imported.json()).id
      }
      const data = await (await request('projects/' + id)).json()
      const bytes = Uint8Array.from(atob(data.source), c => c.charCodeAt(0))
      const source = new File([bytes], data.filename)
      const pages = Object.fromEntries(Object.entries(data.pages).map(([number, page]) =>
        [number, restorePage(page)]))
      const restored = { ...await previewFile(source, data.number), pages }
      setImage(restored)
      setSaved(restored)
      setRecord({ id, name: data.name })
      navigate('/studio')
    } catch (e) { setError(e.message) }
    finally { setBusy(false) }
  }

  return { record, setRecord, detach: () => setSaved(null), dirty, busy, error, setError, discard, clear, save, open }
}

export function ProjectBar({ project, image, showExplorer = true }) {
  const route = useLocation().pathname.toLowerCase().replace(/\/$/, '')
  const { record, busy, dirty, error, save } = project
  return <div className="project-bar">
    <span title={record?.name}>{busy ? 'Working…' : (record?.name || 'Untitled') + (dirty ? ' • Unsaved' : '')}</span>
    <button className="primary" disabled={!image || busy} onClick={() => save()}>Save</button>
    <button disabled={!image || busy} onClick={() => save(true)}>Save As</button>
    <Link to="/projects">Library</Link>
    {showExplorer && !['/data','/charts'].includes(route) && <Link to="/data">Data Explorer</Link>}
    {route !== '/exports' && <Link to="/exports">Export</Link>}
    <Link to="/reports">Reports</Link>
    {error && <span role="alert">{error}</span>}
  </div>
}

export default function Projects({ project, image, opening }) {
  const [items, setItems] = useState([])
  const input = useRef(null)
  const navigate = useNavigate()
  const { record, setRecord, busy, open, discard, clear, error, setError } = project
  async function refresh() {
    try { setItems(await (await request('projects')).json()) }
    catch (e) { setError(e.message) }
  }
  useEffect(() => { refresh() }, [])

  async function exportDig(item) {
    if (!window.confirm('Export the saved version as Engauge XML? Only a single linear Cartesian system is supported. Styles are approximated with straight lines. Guides, grid, unit labels, settings, history and analyses remain in FGP. Keep the FGP original.')) return
    try {
      const response = await request('projects/'+item.id+'/dig')
      const a = document.createElement('a')
      a.href=URL.createObjectURL(await response.blob())
      a.download=item.name+'.dig'
      a.click()
      setTimeout(()=>URL.revokeObjectURL(a.href),1000)
    } catch(e) { setError(e.message) }
  }

  async function manage(item, remove) {
    const active = item.id === record?.id
    const name = !remove && window.prompt('Project name', item.name)?.trim()
    if (remove ? !window.confirm('Delete “' + item.name + '” from the library?') : !name) return
    try {
      await request('projects/' + item.id, remove ? { method: 'DELETE' } : {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }),
      })
      if (active) {
        setRecord(remove ? null : { ...record, name })
        if (remove) project.detach()
      }
      await refresh()
    } catch (e) { setError(e.message) }
  }

  return <main className={opening ? "manage opening" : "manage library"}>
    <div className="studio-head">
    <ReturnToDashboard />
    <h1>{opening?'Open Project':'Project Library'}</h1></div>
    <div className="box project-import">
    <div className="actions">
      <button disabled={busy} onClick={() => { if (discard()) { clear(); navigate('/studio') } }}>New Project</button>
      <button className="primary" disabled={busy} onClick={() => input.current.click()}>Open project file (.fgp, .dig)</button>
      <input hidden type="file" accept=".fgp,.dig" ref={input} onChange={e => {
        const file = e.target.files[0]
        if (file) open(null, file)
        e.target.value = ''
      }} />
      {image && <Link to="/studio">Resume Digitization Studio</Link>}
    </div>
    <details><summary>Supported project files</summary>
    <p>Open .fgp or import numeric Cartesian XML .dig with an embedded PNG.
      DIG imports retain references and graph points. Styles, smoothing and tool settings may differ. Save as .fgp.</p></details></div>
    {error && <p role="alert">{error}</p>}
    {busy && <p>Opening project…</p>}
    {!!items.length && <h2 className="library-title">Saved projects</h2>}
    {!busy && !items.length && <p className="empty">Save a project in Studio to see it here.</p>}
    {items.map(item => <div className="library-entry" key={item.id}>
      <div><b>{item.name}</b><small>{item.filename} · {new Date(item.modified*1000).toLocaleString()}</small></div>
      <button disabled={busy} onClick={() => open(item.id)}>Open</button>
      <button disabled={busy} onClick={() => manage(item, false)}>Rename</button>
      <a download href={'/api/projects/' + item.id + '?download=true'}>Export .fgp</a>
      <button disabled={busy} onClick={()=>exportDig(item)}>Export .dig</button>
      <button className="danger" disabled={busy} onClick={() => manage(item, true)}>Delete</button>
    </div>)}
  </main>
}
