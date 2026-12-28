import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import {
  ArrowRight, CalendarDays, Check, CheckCircle2, CheckSquare, ChevronDown,
  Columns2, Contrast, Copy, Download, Eye, FileCode2, FileJson, FilePlus2,
  FileSpreadsheet, FolderOpen, Grid2X2, Grid3X3, HardDrive, Image as ImageIcon,
  Layers, LayoutGrid, List, Maximize2, MoreHorizontal, Pencil, Plus, RotateCcw,
  Search, Sparkles, Star, Tag, Trash2, Upload, X, ZoomIn, ZoomOut,
} from 'lucide-react'
import ReturnToDashboard from '../components/ReturnToDashboard'
import { broadcastProjectEvent } from '../syncClient'
import './management.css'
import './projects.css'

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
function snapshot({ pages, file, number }) { return { pages, file, number } }

export function useDocument() {
  const [image, set] = useState(null)
  function update(action) {
    set(old => {
      const next = typeof action === 'function' ? action(old) : action
      if (!next || !old || old === next || (next.file !== old.file && !next.replacement)) return next
      const page = next.pages[next.number]
      if (next.number !== old.number || page.selection) return { ...next, timeline: old.timeline }
      const { past = [], group } = old.timeline || {}
      const stack = page.group && page.group === group ? past : [...past.slice(-24), snapshot(old)]
      // Keep at most two different original files across replacement boundaries.
      const files = new Set([next.file])
      let first = stack.length
      while (first && files.add(stack[first - 1].file).size <= 2) first--
      return { ...next, replacement: false, timeline: { past: stack.slice(first), future: [], group: page.group } }
    })
  }
  async function travel(direction) {
    const undo = direction === 'undo'
    const source = undo ? 'past' : 'future'
    const target = undo ? 'future' : 'past'
    const timeline = image?.timeline
    const entry = timeline?.[source]?.at(-1)
    if (!entry) return
    const same = entry.file === image.file && entry.number === image.number
    const preview = same ? image : await previewFile(entry.file, entry.number)
    const page = entry.pages[entry.number]
    const pages = { ...entry.pages, [entry.number]: { ...page, revision: crypto.randomUUID() } }
    set(old => old !== image ? old : { ...preview, pages, timeline: {
      [source]: timeline[source].slice(0, -1), [target]: [...timeline[target], snapshot(image)],
    } })
  }
  return [image, update, travel]
}

export function changePage(page, changes, group) {
  const next = { ...page, ...changes, group, selection: !!changes.selection }
  if (page.discovery && !next.modelSelection) next.modelSelection = page.discovery.models
  if (page.discovery && (changes.history || changes.systems)) {
    const source = state => {
      const curve = state.history?.current.curves.find(c => c.id === page.discovery.ids[0])
      if (!curve) return null
      const system = state.systems.find(s => s.id === curve.system)
      return [curve.points, curve.system, curve.lines, curve.breaks, curve.kind, system]
    }
    if (JSON.stringify(source(page)) !== JSON.stringify(source(next))) next.discovery = null
  }
  return next
}

export function WorkspaceHistory({ image, save, disabled }) {
  return <div className="actions" title="Undo or redo the last project edit">
    <button disabled={disabled || !image?.timeline?.past?.length} onClick={() => save({ travel: 'undo' })}>Undo</button>
    <button disabled={disabled || !image?.timeline?.future?.length} onClick={() => save({ travel: 'redo' })}>Redo</button>
  </div>
}

export function pageData(page) {
  const { systems, active, filters, cleaning, options, fit, grid, guides, measurements, background, modelSelection, discovery, comparison, recommendation } = page
  return { systems, active, filters, cleaning, options, fit, grid, guides, measurements, background, modelSelection, discovery, comparison, recommendation,
    drawing: page.history?.current }
}

export function restorePage({ drawing, ...page }) {
  return { ...page, history: { current: drawing } }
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

  function clear(silent = false) {
    setRecord(null)
    setSaved(null)
    setImage(null)
    setError('')
    if (!silent) broadcastProjectEvent('cleared', null)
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
      const savedRec = await response.json()
      setRecord(savedRec)
      setSaved(image)
      broadcastProjectEvent('saved', savedRec.id, { name: savedRec.name })
    } catch (e) { setError(e.message) }
    finally { setBusy(false) }
  }

  async function open(id, file, destination = '/studio', silent = false) {
    if (!silent && !discard()) return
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
      if (!silent) broadcastProjectEvent(file ? 'saved' : 'opened', id, { name: data.name })
      if (destination) navigate(destination)
    } catch (e) { setError(e.message) }
    finally { setBusy(false) }
  }

  return { record, setRecord, detach: () => setSaved(null), dirty, busy, error, setError, discard, clear, save, open }
}

export function ProjectBar({ project, image, showExplorer = true, compact = false }) {
  const route = useLocation().pathname.toLowerCase().replace(/\/$/, '')
  const { record, busy, dirty, error, save } = project
  return <div className="project-bar">
    {!compact && <span title={record?.name}>{busy ? 'Working…' : (record?.name || 'Untitled') + (dirty ? ' • Unsaved' : '')}</span>}
    <button className="primary" disabled={!image || busy} onClick={() => save()}>Save</button>
    <button disabled={!image || busy} onClick={() => save(true)}>Save As</button>
    {!compact && <>
      <Link to="/projects">Library</Link>
      {showExplorer && !['/data', '/charts'].includes(route) && <Link to="/data">Data Explorer</Link>}
      {route !== '/exports' && <Link to="/exports">Export</Link>}
      <Link to="/reports">Reports</Link>
    </>}
    {error && <span role="alert">{error}</span>}
  </div>
}

const PINNED_KEY = 'flowing.pinnedProjects.v1'
const VIEW_KEY = 'flowing.library.view'
const DENSITY_KEY = 'flowing.library.density'
const TAGS_KEY = 'flowing.projectTags.v1'
const DIM_KEY = 'flowing.library.dimPlots'
const TAG_PRESETS = ['Paper', 'Lab', 'Thermal', 'Calibration', 'Final']
const DEMO_CARDS = [
  { id: 'complete-demo', title: 'Complete Demo', summary: 'Linear, quadratic & sinusoidal curves' },
  { id: 'complex-graph', title: 'Complex Graph', summary: 'Overlapping exponential & log traces' },
  { id: 'noisy-graph', title: 'Noisy Scan', summary: 'Noisy plot with Auto Clean & sinusoid' },
]

function loadJson(key, fallback) {
  try {
    const raw = JSON.parse(localStorage.getItem(key))
    return raw ?? fallback
  } catch { return fallback }
}

function useCountUp(target, duration = 380) {
  const [val, setVal] = useState(target)
  const prevRef = useRef(0)
  useEffect(() => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ||
      document.documentElement.getAttribute('data-reduce-motion') === 'true'
    if (reduced) { setVal(target); prevRef.current = target; return }
    const start = prevRef.current
    const diff = target - start
    if (diff === 0) return
    const t0 = performance.now()
    let raf = 0
    function tick(now) {
      const p = Math.min(1, (now - t0) / duration)
      const eased = 1 - Math.pow(1 - p, 3)
      setVal(Math.round(start + diff * eased))
      if (p < 1) raf = requestAnimationFrame(tick)
      else prevRef.current = target
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [target, duration])
  return val
}

function formatRelativeTime(unixSec) {
  if (!unixSec) return '—'
  const diff = Math.max(0, Math.floor(Date.now() / 1000 - unixSec))
  if (diff < 60) return 'Just now'
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`
  const days = Math.floor(diff / 86400)
  if (days === 1) return 'Yesterday'
  if (days < 30) return `${days}d ago`
  return new Date(unixSec * 1000).toLocaleDateString()
}

function dateBucket(unixSec) {
  if (!unixSec) return 'Earlier'
  const diffHours = (Date.now() / 1000 - unixSec) / 3600
  if (diffHours < 24) return 'Today'
  if (diffHours < 24 * 7) return 'This Week'
  return 'Earlier'
}

function formatBytes(bytes) {
  if (!bytes) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function isProjectFile(file) {
  return /\.(fgp|dig)$/i.test(file?.name || '')
}

function isImageOrPdfFile(file) {
  return /\.(png|jpe?g|bmp|tiff?|pdf)$/i.test(file?.name || '')
}

function HighlightText({ text, query }) {
  const q = query?.trim()
  if (!q || !text) return text
  const lower = text.toLowerCase()
  const idx = lower.indexOf(q.toLowerCase())
  if (idx === -1) return text
  return (
    <>
      {text.slice(0, idx)}
      <mark className="lib-match">{text.slice(idx, idx + q.length)}</mark>
      {text.slice(idx + q.length)}
    </>
  )
}

function ReadinessRing({ calibrated, points }) {
  const score = points > 0 && calibrated ? 100 : points > 0 ? 75 : calibrated ? 66 : 33
  const r = 7
  const circ = 2 * Math.PI * r
  const offset = circ * (1 - score / 100)
  const label = score === 100 ? 'Calibrated & digitized (100%)' : score >= 66 ? 'In progress' : 'Draft image (33%)'
  return (
    <span className="lib-ring" title={label} aria-label={label}>
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
        <circle cx="9" cy="9" r={r} fill="none" stroke="currentColor" strokeOpacity="0.18" strokeWidth="2" />
        <circle
          cx="9" cy="9" r={r} fill="none"
          stroke={score === 100 ? 'var(--lib-ok)' : score >= 66 ? 'var(--lib-accent)' : 'var(--lib-draft)'}
          strokeWidth="2" strokeLinecap="round"
          strokeDasharray={circ} strokeDashoffset={offset}
          transform="rotate(-90 9 9)"
        />
      </svg>
    </span>
  )
}

function AnimatedCurveArt() {
  return (
    <svg className="lib-curve-art" width="108" height="68" viewBox="0 0 108 68" fill="none" aria-hidden="true">
      <path d="M10 56H98" stroke="currentColor" strokeOpacity="0.22" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M14 12V60" stroke="currentColor" strokeOpacity="0.22" strokeWidth="1.4" strokeLinecap="round" />
      <path className="lib-art-path" d="M16 50C32 50 38 18 56 18C72 18 76 42 94 14" stroke="var(--lib-accent)" strokeWidth="2.4" strokeLinecap="round" />
      <circle className="lib-art-dot d1" cx="32" cy="40" r="3.2" fill="var(--lib-surface)" stroke="var(--lib-accent)" strokeWidth="2" />
      <circle className="lib-art-dot d2" cx="56" cy="18" r="3.5" fill="var(--lib-accent)" />
      <circle className="lib-art-dot d3" cx="94" cy="14" r="3.2" fill="var(--lib-surface)" stroke="var(--lib-accent)" strokeWidth="2" />
    </svg>
  )
}

function DataDnaBar({ curveList, points }) {
  const total = points || 0
  if (!total || !curveList?.length) {
    return <div className="lib-dna-bar is-draft" title="Draft — no digitized points yet" aria-hidden="true" />
  }
  const sum = curveList.reduce((acc, c) => acc + Math.max(1, c.points || 0), 0)
  return (
    <div className="lib-dna-bar" title={curveList.map(c => `${c.name}: ${c.points} pts`).join(' · ')} aria-hidden="true">
      {curveList.map((c, idx) => (
        <span
          key={idx}
          style={{
            flexGrow: Math.max(1, c.points || 0),
            width: `${(Math.max(1, c.points || 0) / sum) * 100}%`,
            background: c.color || 'var(--lib-accent)',
          }}
        />
      ))}
    </div>
  )
}

function ProjectThumb({ id, name, modified }) {
  const [failed, setFailed] = useState(false)
  if (failed) {
    return (
      <div className="lib-thumb-fallback">
        <ImageIcon size={22} aria-hidden="true" />
        <span>No preview</span>
      </div>
    )
  }
  return (
    <img
      src={`/api/projects/${id}/thumbnail?v=${Math.floor(modified || 0)}`}
      alt={name}
      loading="lazy"
      onError={() => setFailed(true)}
    />
  )
}

export default function Projects({ project, image, setImage, opening }) {
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useState('')
  const [sectionTab, setSectionTab] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')
  const [tagFilter, setTagFilter] = useState('')
  const [sortBy, setSortBy] = useState('recent')
  const [groupByDate, setGroupByDate] = useState(false)
  const [view, setView] = useState(() => {
    try { return localStorage.getItem(VIEW_KEY) || 'grid' } catch { return 'grid' }
  })
  const [density, setDensity] = useState(() => {
    try { return localStorage.getItem(DENSITY_KEY) || 'comfortable' } catch { return 'comfortable' }
  })
  const [dimPlots, setDimPlots] = useState(() => loadJson(DIM_KEY, false) === true)
  const [pinned, setPinned] = useState(() => {
    const v = loadJson(PINNED_KEY, [])
    return Array.isArray(v) ? v : []
  })
  const [tagsMap, setTagsMap] = useState(() => {
    const v = loadJson(TAGS_KEY, {})
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {}
  })
  const [selectMode, setSelectMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState([])
  const [openMenuId, setOpenMenuId] = useState(null)
  const [demoMenuOpen, setDemoMenuOpen] = useState(false)
  const [batchTagOpen, setBatchTagOpen] = useState(false)
  const [batchTagText, setBatchTagText] = useState('')
  const [pdfModal, setPdfModal] = useState(null) // { filename, pages, figures, selected: Set, importing: false }
  const [pdfBusy, setPdfBusy] = useState(false)
  const pdfInput = useRef(null)
  const [renamingId, setRenamingId] = useState(null)
  const [renameText, setRenameText] = useState('')
  const [inlineTagId, setInlineTagId] = useState(null)
  const [inlineTagText, setInlineTagText] = useState('')
  const [inspectId, setInspectId] = useState(null)
  const [lightboxItem, setLightboxItem] = useState(null)
  const [lightboxZoom, setLightboxZoom] = useState(false)
  const [compareOpen, setCompareOpen] = useState(false)
  const [compareMode, setCompareMode] = useState('split')
  const [compareAlpha, setCompareAlpha] = useState(50)
  const [newTagInput, setNewTagInput] = useState('')
  const [confirmState, setConfirmState] = useState(null)
  const [toast, setToast] = useState(null)
  const [pendingDelete, setPendingDelete] = useState(null)
  const [dragging, setDragging] = useState(false)
  const [pinBurstId, setPinBurstId] = useState(null)
  const [pinDropHover, setPinDropHover] = useState(false)
  const [tabIndicator, setTabIndicator] = useState({ left: 0, width: 0, ready: false })

  const dragDepth = useRef(0)
  const input = useRef(null)
  const searchRef = useRef(null)
  const toastTimer = useRef(null)
  const deleteTimer = useRef(null)
  const tabRefs = useRef({})
  const cardRefs = useRef({})
  const navigate = useNavigate()
  const { record, setRecord, busy, open, discard, clear, error, setError } = project

  function notify(message, undoAction = null) {
    setToast({ message, undoAction })
    if (toastTimer.current) clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), undoAction ? 5200 : 2800)
  }

  useEffect(() => () => {
    if (toastTimer.current) clearTimeout(toastTimer.current)
    if (deleteTimer.current) clearTimeout(deleteTimer.current)
  }, [])

  // Lock background scroll while overlays are open
  useEffect(() => {
    if (!inspectId && !confirmState && !lightboxItem && !compareOpen) return
    const prevOverflow = document.body.style.overflow
    const prevPad = document.body.style.paddingRight
    const scrollbar = window.innerWidth - document.documentElement.clientWidth
    document.body.style.overflow = 'hidden'
    if (scrollbar > 0) document.body.style.paddingRight = `${scrollbar}px`
    return () => {
      document.body.style.overflow = prevOverflow
      document.body.style.paddingRight = prevPad
    }
  }, [inspectId, confirmState, lightboxItem, compareOpen])

  async function refresh() {
    try {
      setItems(await (await request('projects')).json())
    } catch (e) { setError(e.message) }
    finally { setLoading(false) }
  }
  useEffect(() => {
    refresh()
    const onSync = () => refresh()
    window.addEventListener('fg-library-changed', onSync)
    return () => window.removeEventListener('fg-library-changed', onSync)
  }, [])

  // Measure sliding tab underline
  useLayoutEffect(() => {
    function measure() {
      const el = tabRefs.current[sectionTab]
      if (!el) return
      setTabIndicator({ left: el.offsetLeft, width: el.offsetWidth, ready: true })
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [sectionTab, items.length, pinned.length, query, statusFilter, tagFilter])

  // Close popovers on outside click
  useEffect(() => {
    if (!openMenuId && !inlineTagId && !demoMenuOpen && !batchTagOpen) return
    function close(e) {
      if (e.target instanceof Element && e.target.closest('.lib-menu-wrap, .lib-inline-tag-form, .lib-demo-wrap, .lib-batch-tag-wrap')) return
      setOpenMenuId(null)
      setInlineTagId(null)
      setDemoMenuOpen(false)
      setBatchTagOpen(false)
    }
    window.addEventListener('pointerdown', close)
    return () => window.removeEventListener('pointerdown', close)
  }, [openMenuId, inlineTagId, demoMenuOpen, batchTagOpen])

  // Ctrl+V paste an image anywhere in Library to start a new Studio project
  useEffect(() => {
    function onPaste(e) {
      if (e.target instanceof HTMLElement && e.target.matches('input, textarea, select, [contenteditable]')) return
      const files = e.clipboardData?.files
      if (files?.length) {
        e.preventDefault()
        handleDroppedFiles(files)
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [busy, project.dirty])

  // Keyboard shortcuts: / search, Esc close, G grid, L list
  useEffect(() => {
    function onKey(e) {
      const target = e.target
      const inField = target instanceof HTMLElement && target.matches('input, textarea, select, [contenteditable]')
      if (e.key === 'Escape') {
        if (lightboxItem) { setLightboxItem(null); setLightboxZoom(false); return }
        if (compareOpen) { setCompareOpen(false); return }
        if (confirmState) { setConfirmState(null); return }
        if (renamingId) { setRenamingId(null); return }
        if (inlineTagId) { setInlineTagId(null); return }
        if (openMenuId) { setOpenMenuId(null); return }
        if (demoMenuOpen) { setDemoMenuOpen(false); return }
        if (batchTagOpen) { setBatchTagOpen(false); return }
        if (inspectId) { setInspectId(null); return }
        if (selectMode) { setSelectMode(false); setSelectedIds([]); return }
        if (query) { setQuery(''); return }
      }
      if (inField || e.ctrlKey || e.metaKey || e.altKey) return
      if (e.key === '/') {
        e.preventDefault()
        searchRef.current?.focus()
      } else if (e.key.toLowerCase() === 'g') {
        switchView('grid')
      } else if (e.key.toLowerCase() === 'l') {
        switchView('list')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [lightboxItem, compareOpen, confirmState, renamingId, inlineTagId, openMenuId, demoMenuOpen, batchTagOpen, inspectId, selectMode, query])

  async function handleDroppedFiles(fileList) {
    const files = Array.from(fileList || [])
    if (!files.length) return
    const projectFiles = files.filter(isProjectFile)
    const imageFiles = files.filter(isImageOrPdfFile)

    if (projectFiles.length === 1 && !imageFiles.length) {
      await open(null, projectFiles[0])
      return
    }
    if (projectFiles.length > 1) {
      let imported = 0
      for (const file of projectFiles) {
        try {
          await request('projects', {
            method: 'POST',
            body: file,
            headers: { 'Content-Type': 'application/octet-stream' },
          })
          imported += 1
        } catch (e) { setError(e.message) }
      }
      await refresh()
      if (imported) notify(`Imported ${imported} project${imported === 1 ? '' : 's'} into library`)
      return
    }
    if (imageFiles.length && setImage) {
      if (!discard()) return
      try {
        const preview = await previewFile(imageFiles[0], 1)
        clear()
        setImage({ ...preview, pages: {} })
        navigate('/studio')
      } catch (e) { setError(e.message) }
      return
    }
    setError('Unsupported file type. Drop .fgp, .dig, PNG, JPG, BMP, TIFF, or PDF.')
  }

  useEffect(() => {
    function hasFiles(e) { return Array.from(e.dataTransfer?.types || []).includes('Files') }
    function onEnter(e) { if (!hasFiles(e)) return; e.preventDefault(); dragDepth.current += 1; setDragging(true) }
    function onOver(e) { if (!hasFiles(e)) return; e.preventDefault() }
    function onLeave(e) {
      if (!hasFiles(e)) return
      dragDepth.current = Math.max(0, dragDepth.current - 1)
      if (dragDepth.current === 0) setDragging(false)
    }
    function onDrop(e) {
      if (!hasFiles(e)) return
      e.preventDefault()
      dragDepth.current = 0
      setDragging(false)
      handleDroppedFiles(e.dataTransfer?.files)
    }
    window.addEventListener('dragenter', onEnter)
    window.addEventListener('dragover', onOver)
    window.addEventListener('dragleave', onLeave)
    window.addEventListener('drop', onDrop)
    return () => {
      window.removeEventListener('dragenter', onEnter)
      window.removeEventListener('dragover', onOver)
      window.removeEventListener('dragleave', onLeave)
      window.removeEventListener('drop', onDrop)
    }
  }, [busy, project.dirty])

  function switchView(next) {
    setView(next)
    try { localStorage.setItem(VIEW_KEY, next) } catch {}
  }

  function toggleDensity() {
    setDensity(prev => {
      const next = prev === 'compact' ? 'comfortable' : 'compact'
      try { localStorage.setItem(DENSITY_KEY, next) } catch {}
      return next
    })
  }

  function toggleDimPlots() {
    setDimPlots(prev => {
      const next = !prev
      try { localStorage.setItem(DIM_KEY, JSON.stringify(next)) } catch {}
      return next
    })
  }

  function togglePin(id, name, forcePin = false) {
    setPinned(prev => {
      const already = prev.includes(id)
      if (forcePin && already) return prev
      const isNowPinned = forcePin ? true : !already
      const next = isNowPinned ? [...prev, id] : prev.filter(x => x !== id)
      try { localStorage.setItem(PINNED_KEY, JSON.stringify(next)) } catch {}
      if (isNowPinned) {
        setPinBurstId(id)
        setTimeout(() => setPinBurstId(cur => cur === id ? null : cur), 520)
      }
      notify(isNowPinned ? `Pinned “${name}”` : `Unpinned “${name}”`)
      return next
    })
  }

  function pinSelectedAll() {
    if (!selectedIds.length) return
    setPinned(prev => {
      const next = Array.from(new Set([...prev, ...selectedIds]))
      try { localStorage.setItem(PINNED_KEY, JSON.stringify(next)) } catch {}
      return next
    })
    notify(`Pinned ${selectedIds.length} selected project${selectedIds.length === 1 ? '' : 's'}`)
  }

  function batchApplyTag(rawTag) {
    const clean = rawTag.trim().slice(0, 22)
    if (!clean || !selectedIds.length) return
    setTagsMap(prev => {
      const next = { ...prev }
      for (const id of selectedIds) {
        const list = next[id] || []
        if (!list.some(t => t.toLowerCase() === clean.toLowerCase())) {
          next[id] = [...list, clean]
        }
      }
      try { localStorage.setItem(TAGS_KEY, JSON.stringify(next)) } catch {}
      return next
    })
    setBatchTagText('')
    setBatchTagOpen(false)
    notify(`Tagged ${selectedIds.length} project${selectedIds.length === 1 ? '' : 's'} as “${clean}”`)
  }

  function toggleSelect(id) {
    setSelectedIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id])
  }

  function addTag(projectId, rawTag) {
    const clean = rawTag.trim().slice(0, 22)
    if (!clean) return
    setTagsMap(prev => {
      const existing = prev[projectId] || []
      if (existing.some(t => t.toLowerCase() === clean.toLowerCase())) return prev
      const next = { ...prev, [projectId]: [...existing, clean] }
      try { localStorage.setItem(TAGS_KEY, JSON.stringify(next)) } catch {}
      return next
    })
    setNewTagInput('')
    setInlineTagText('')
    setInlineTagId(null)
  }

  function removeTag(projectId, tag) {
    setTagsMap(prev => {
      const nextList = (prev[projectId] || []).filter(t => t !== tag)
      const next = { ...prev }
      if (nextList.length) next[projectId] = nextList
      else delete next[projectId]
      try { localStorage.setItem(TAGS_KEY, JSON.stringify(next)) } catch {}
      return next
    })
    if (tagFilter === tag) setTagFilter('')
  }

  function startRename(item) {
    setOpenMenuId(null)
    setRenamingId(item.id)
    setRenameText(item.name)
  }

  async function commitRename(item) {
    const name = renameText.trim()
    setRenamingId(null)
    if (!name || name === item.name) return
    try {
      await request('projects/' + item.id, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      })
      if (item.id === record?.id) setRecord({ ...record, name })
      broadcastProjectEvent('renamed', item.id, { name })
      await refresh()
      notify(`Renamed to “${name}”`)
    } catch (e) { setError(e.message) }
  }

  async function duplicateItem(item) {
    setOpenMenuId(null)
    try {
      const res = await (await request('projects/' + item.id + '/duplicate', { method: 'POST' })).json()
      broadcastProjectEvent('duplicated', res?.id || item.id, { name: res?.name })
      await refresh()
      notify(`Duplicated “${item.name}”`)
    } catch (e) { setError(e.message) }
  }

  function quickExportData(item, fmt) {
    setOpenMenuId(null)
    const a = document.createElement('a')
    a.href = `/api/projects/${item.id}/quick-export?fmt=${fmt}`
    a.download = `${item.name}.${fmt}`
    a.click()
    notify(`Exported ${item.name}.${fmt}`)
  }

  function requestExportDig(item) {
    setOpenMenuId(null)
    setConfirmState({
      title: 'Export as Engauge XML (.dig)',
      message: `Export “${item.name}” in Engauge Digitizer XML format? Only a single linear Cartesian system is supported — keep the .fgp original for full fidelity.`,
      confirmLabel: 'Export .dig',
      danger: false,
      onConfirm: async () => {
        setConfirmState(null)
        try {
          const response = await request('projects/' + item.id + '/dig')
          const a = document.createElement('a')
          a.href = URL.createObjectURL(await response.blob())
          a.download = item.name + '.dig'
          a.click()
          setTimeout(() => URL.revokeObjectURL(a.href), 1000)
          notify(`Exported ${item.name}.dig`)
        } catch (e) { setError(e.message) }
      },
    })
  }

  // Delete with instant sync across Studio + Mobile/Desktop + 5-second Undo Toast
  function scheduleDeleteOne(item) {
    setOpenMenuId(null)
    // Commit any previous pending delete immediately
    if (pendingDelete) {
      clearTimeout(deleteTimer.current)
      const prevId = pendingDelete.id
      request('projects/' + prevId, { method: 'DELETE' })
        .then(() => broadcastProjectEvent('deleted', prevId))
        .catch(() => {})
    }
    if (inspectId === item.id) setInspectId(null)
    setSelectedIds(prev => prev.filter(x => x !== item.id))
    setPendingDelete(item)

    // Immediately sync deletion to Studio & paired Mobile/Desktop window
    if (item.id === record?.id) {
      project.clear(true)
    }
    broadcastProjectEvent('deleted', item.id)

    deleteTimer.current = setTimeout(async () => {
      try {
        await request('projects/' + item.id, { method: 'DELETE' })
        broadcastProjectEvent('deleted', item.id)
      } catch (e) { setError(e.message) }
      finally {
        setPendingDelete(cur => cur?.id === item.id ? null : cur)
        refresh()
      }
    }, 5000)

    notify(`Deleted “${item.name}”`, () => {
      clearTimeout(deleteTimer.current)
      setPendingDelete(null)
      setToast(null)
      broadcastProjectEvent('saved', item.id, { name: item.name })
      refresh()
    })
  }

  function requestDeleteSelected() {
    if (!selectedIds.length) return
    const count = selectedIds.length
    setConfirmState({
      title: `Delete ${count} selected project${count === 1 ? '' : 's'}?`,
      message: 'All selected .fgp files will be permanently removed from your local library.',
      confirmLabel: `Delete (${count})`,
      danger: true,
      onConfirm: async () => {
        setConfirmState(null)
        try {
          for (const id of selectedIds) {
            await request('projects/' + id, { method: 'DELETE' })
            if (id === record?.id) {
              project.clear(true)
            }
            broadcastProjectEvent('deleted', id)
          }
          if (selectedIds.includes(inspectId)) setInspectId(null)
          setSelectedIds([])
          setSelectMode(false)
          await refresh()
          notify(`Deleted ${count} project${count === 1 ? '' : 's'}`)
        } catch (e) { setError(e.message) }
      },
    })
  }

  async function importDemo(demoId) {
    setDemoMenuOpen(false)
    try {
      const response = await request('examples/' + demoId)
      const blob = await response.blob()
      const file = new File([blob], demoId + '.fgp', { type: 'application/json' })
      await open(null, file)
    } catch (e) { setError(e.message) }
  }

  async function extractPdfFigures(file) {
    if (!file) return
    setPdfBusy(true)
    setError('')
    try {
      const q = new URLSearchParams({ filename: file.name })
      const res = await request('projects/extract-pdf-figures?' + q, {
        method: 'POST',
        body: file,
        headers: { 'Content-Type': 'application/octet-stream' },
      })
      const data = await res.json()
      if (!data.figures?.length) {
        notify('No figures found in that PDF.')
      } else {
        setPdfModal({
          filename: file.name,
          pages: data.pages,
          figures: data.figures,
          selected: data.figures.map(f => f.id),
          importing: false,
        })
      }
    } catch (e) {
      setError(e.message)
    } finally {
      setPdfBusy(false)
    }
  }

  async function importSelectedPdfFigures() {
    if (!pdfModal || pdfModal.importing) return
    const chosen = pdfModal.figures.filter(f => pdfModal.selected.includes(f.id))
    if (!chosen.length) return
    setPdfModal(m => m ? { ...m, importing: true } : null)
    let count = 0
    for (const fig of chosen) {
      try {
        const payload = {
          version: 1,
          name: fig.suggestedName,
          filename: `${fig.id}.png`,
          source: fig.source,
          number: 1,
          pages: {
            '1': {
              systems: [{
                id: 'sys-1', name: 'System 1', mode: 'cartesian',
                sx: 'linear', sy: 'linear', unit: 'deg', clockwise: false, points: [],
              }],
              active: 0,
            },
          },
        }
        await post('projects', payload)
        count += 1
      } catch (e) {
        setError(e.message)
      }
    }
    setPdfModal(null)
    await refresh()
    if (count) notify(`Extracted & imported ${count} figure${count === 1 ? '' : 's'} from PDF`)
  }

  const visibleItems = useMemo(
    () => pendingDelete ? items.filter(i => i.id !== pendingDelete.id) : items,
    [items, pendingDelete],
  )

  const stats = useMemo(() => {
    let curves = 0, points = 0, drafts = 0, digitized = 0, pinnedCount = 0
    for (const it of visibleItems) {
      curves += it.curves || 0
      points += it.points || 0
      if ((it.points || 0) > 0) digitized += 1
      else drafts += 1
      if (pinned.includes(it.id)) pinnedCount += 1
    }
    return { total: visibleItems.length, curves, points, drafts, digitized, pinnedCount }
  }, [visibleItems, pinned])

  const animTotal = useCountUp(stats.total)
  const animDigitized = useCountUp(stats.digitized)
  const animPoints = useCountUp(stats.points)
  const animDrafts = useCountUp(stats.drafts)

  const allTags = useMemo(() => {
    const set = new Set()
    for (const it of visibleItems) {
      for (const t of tagsMap[it.id] || []) set.add(t)
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b))
  }, [visibleItems, tagsMap])

  const q = query.trim().toLowerCase()
  const baseFiltered = useMemo(() => {
    return visibleItems
      .filter(item => {
        const itemTags = tagsMap[item.id] || []
        if (statusFilter === 'digitized' && (item.points || 0) <= 0) return false
        if (statusFilter === 'drafts' && (item.points || 0) > 0) return false
        if (tagFilter && !itemTags.includes(tagFilter)) return false
        if (!q) return true
        return (
          item.name.toLowerCase().includes(q) ||
          item.filename.toLowerCase().includes(q) ||
          itemTags.some(t => t.toLowerCase().includes(q))
        )
      })
      .sort((a, b) => {
        if (sortBy === 'points') return (b.points || 0) - (a.points || 0) || b.modified - a.modified
        if (sortBy === 'curves') return (b.curves || 0) - (a.curves || 0) || b.modified - a.modified
        if (sortBy === 'name') return a.name.localeCompare(b.name)
        return b.modified - a.modified
      })
  }, [visibleItems, tagsMap, statusFilter, tagFilter, q, sortBy])

  const pinnedFiltered = useMemo(
    () => baseFiltered.filter(i => pinned.includes(i.id)),
    [baseFiltered, pinned],
  )
  const filtered = sectionTab === 'pinned' ? pinnedFiltered : baseFiltered
  const inspected = visibleItems.find(i => i.id === inspectId) || null
  const comparedItems = useMemo(
    () => selectedIds.slice(0, 2).map(id => visibleItems.find(i => i.id === id)).filter(Boolean),
    [selectedIds, visibleItems],
  )

  const showHero = sectionTab === 'all' && !q && statusFilter === 'all' && !tagFilter && sortBy === 'recent' && !selectMode && !groupByDate && filtered.length >= 1
  const heroItem = showHero ? filtered[0] : null
  const gridItems = filtered

  const dateGroups = useMemo(() => {
    if (!groupByDate) return null
    const map = { Today: [], 'This Week': [], Earlier: [] }
    for (const it of gridItems) map[dateBucket(it.modified)].push(it)
    return Object.entries(map).filter(([, list]) => list.length > 0)
  }, [groupByDate, gridItems])

  const activePage = image?.pages?.[image.number]
  const activeCurves = activePage?.history?.current?.curves || []
  const activePoints = activeCurves.reduce((sum, c) => sum + (c.points?.length || 0), 0)

  function handleCardPointerMove(e, withTilt = false) {
    const el = e.currentTarget
    const rect = el.getBoundingClientRect()
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    el.style.setProperty('--mx', `${x.toFixed(1)}px`)
    el.style.setProperty('--my', `${y.toFixed(1)}px`)
    if (withTilt && rect.width > 0 && rect.height > 0) {
      const rx = ((0.5 - y / rect.height) * 4).toFixed(2)
      const ry = ((x / rect.width - 0.5) * 4).toFixed(2)
      el.style.setProperty('--rx', `${rx}deg`)
      el.style.setProperty('--ry', `${ry}deg`)
    }
  }

  function handleCardPointerLeave(e) {
    const el = e.currentTarget
    el.style.setProperty('--rx', '0deg')
    el.style.setProperty('--ry', '0deg')
  }

  function handleMagneticMove(e) {
    const el = e.currentTarget
    const rect = el.getBoundingClientRect()
    const dx = ((e.clientX - rect.left) / rect.width - 0.5) * 5
    const dy = ((e.clientY - rect.top) / rect.height - 0.5) * 4
    el.style.setProperty('--mag-x', `${dx.toFixed(1)}px`)
    el.style.setProperty('--mag-y', `${dy.toFixed(1)}px`)
  }

  function handleMagneticLeave(e) {
    const el = e.currentTarget
    el.style.setProperty('--mag-x', '0px')
    el.style.setProperty('--mag-y', '0px')
  }

  function onProjectDragStart(e, item) {
    e.dataTransfer.setData('text/fg-project-id', item.id)
    e.dataTransfer.setData('text/fg-project-name', item.name)
    e.dataTransfer.effectAllowed = 'copy'
  }

  function handleCardKeyNav(e, item, idx, list) {
    if (e.target !== e.currentTarget) return
    if (e.key === ' ') { e.preventDefault(); setInspectId(item.id); return }
    if (e.key === 'Enter') { e.preventDefault(); selectMode ? toggleSelect(item.id) : open(item.id); return }
    if (e.key.toLowerCase() === 'p') { e.preventDefault(); togglePin(item.id, item.name); return }
    if (['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(e.key)) {
      e.preventDefault()
      const delta = (e.key === 'ArrowRight' || e.key === 'ArrowDown') ? 1 : -1
      const next = list[(idx + delta + list.length) % list.length]
      if (next) cardRefs.current[next.id]?.focus()
    }
  }

  function renderActionMenu(item) {
    const isOpen = openMenuId === item.id
    return (
      <div className="lib-menu-wrap">
        <button
          type="button"
          className={`lib-btn lib-btn-icon${isOpen ? ' is-active' : ''}`}
          aria-label={`More actions for ${item.name}`}
          aria-expanded={isOpen}
          onClick={e => { e.stopPropagation(); setOpenMenuId(isOpen ? null : item.id) }}
        >
          <MoreHorizontal size={15} />
        </button>
        {isOpen && (
          <div className="lib-menu" role="menu" onClick={e => e.stopPropagation()}>
            <button type="button" className="lib-menu-item" role="menuitem" onClick={() => { setOpenMenuId(null); setInspectId(item.id) }}>
              <Eye size={14} /><span>Quick Preview</span>
            </button>
            <button type="button" className="lib-menu-item" role="menuitem" onClick={() => startRename(item)}>
              <Pencil size={14} /><span>Rename</span>
            </button>
            <button type="button" className="lib-menu-item" role="menuitem" onClick={() => duplicateItem(item)}>
              <Copy size={14} /><span>Duplicate</span>
            </button>
            <button type="button" className="lib-menu-item" role="menuitem" onClick={() => { setOpenMenuId(null); setInlineTagId(item.id); setInlineTagText('') }}>
              <Tag size={14} /><span>Add Tag</span>
            </button>
            <div className="lib-menu-sep" />
            <button type="button" className="lib-menu-item" role="menuitem" onClick={() => quickExportData(item, 'csv')}>
              <FileSpreadsheet size={14} /><span>Quick Export .csv</span>
            </button>
            <button type="button" className="lib-menu-item" role="menuitem" onClick={() => quickExportData(item, 'json')}>
              <FileJson size={14} /><span>Quick Export .json</span>
            </button>
            <a className="lib-menu-item" role="menuitem" download href={'/api/projects/' + item.id + '?download=true'} onClick={() => setOpenMenuId(null)}>
              <Download size={14} /><span>Download .fgp</span>
            </a>
            <button type="button" className="lib-menu-item" role="menuitem" onClick={() => requestExportDig(item)}>
              <FileCode2 size={14} /><span>Export Engauge .dig</span>
            </button>
            <div className="lib-menu-sep" />
            <button type="button" className="lib-menu-item is-danger" role="menuitem" onClick={() => scheduleDeleteOne(item)}>
              <Trash2 size={14} /><span>Delete</span>
            </button>
          </div>
        )}
      </div>
    )
  }

  function renderCard(item, idx = 0, list = gridItems) {
    const isPinned = pinned.includes(item.id)
    const isSel = selectedIds.includes(item.id)
    const isReady = (item.points || 0) > 0
    const itemTags = tagsMap[item.id] || []
    const isRenaming = renamingId === item.id
    const cardGlow = item.colors?.[0] || 'var(--lib-accent)'

    return (
      <article
        key={item.id}
        ref={el => { cardRefs.current[item.id] = el }}
        tabIndex={0}
        draggable={!selectMode && !isRenaming}
        onDragStart={e => onProjectDragStart(e, item)}
        style={{ '--stagger': `${Math.min(idx, 10) * 32}ms`, '--card-glow': cardGlow }}
        className={`lib-card lib-spotlight${isSel ? ' is-selected' : ''}${isPinned ? ' is-pinned-card' : ''}${inspectId === item.id ? ' is-inspected' : ''}`}
        onMouseMove={e => handleCardPointerMove(e, true)}
        onMouseLeave={handleCardPointerLeave}
        onKeyDown={e => handleCardKeyNav(e, item, idx, list)}
      >
        <div
          className="lib-thumb-wrap"
          onClick={() => selectMode ? toggleSelect(item.id) : open(item.id)}
        >
          <span className="lib-bp-cross tl" aria-hidden="true">+</span>
          <span className="lib-bp-cross tr" aria-hidden="true">+</span>
          <span className="lib-bp-cross bl" aria-hidden="true">+</span>
          <span className="lib-bp-cross br" aria-hidden="true">+</span>
          <div className="lib-thumb-frame">
            <ProjectThumb id={item.id} name={item.name} modified={item.modified} />
          </div>
          <div className="lib-card-top-badges">
            {selectMode ? (
              <span className={`lib-select-check${isSel ? ' is-checked' : ''}`} aria-hidden="true">
                {isSel && <Check size={14} />}
              </span>
            ) : (
              <div className="lib-badge-cluster">
                <span className={`lib-status-badge ${isReady ? 'is-ready' : 'is-draft'}`}>
                  <span className="lib-status-dot" />
                  {isReady ? 'Digitized' : 'Draft'}
                </span>
                {item.calibrated && (
                  <span className="lib-cal-badge" title="Axes calibrated">Cal</span>
                )}
              </div>
            )}
            <button
              type="button"
              className={`lib-btn lib-btn-icon lib-btn-pin${isPinned ? ' is-pinned' : ''}${pinBurstId === item.id ? ' is-burst' : ''}`}
              title={isPinned ? 'Unpin project (P)' : 'Pin to top (P or drag to Pinned tab)'}
              aria-label={isPinned ? `Unpin ${item.name}` : `Pin ${item.name}`}
              onClick={e => { e.stopPropagation(); togglePin(item.id, item.name) }}
            >
              <Star size={14} fill={isPinned ? 'currentColor' : 'none'} />
            </button>
          </div>
          {!selectMode && (
            <div className="lib-thumb-overlay" onClick={e => e.stopPropagation()}>
              <button
                type="button"
                className="lib-btn lib-btn-sm"
                title="Quick Preview (Space)"
                onClick={() => setInspectId(item.id)}
              >
                <Eye size={13} />
                <span>Quick Preview</span>
              </button>
            </div>
          )}
        </div>

        <div className="lib-card-body">
          <div className="lib-card-title">
            {isRenaming ? (
              <input
                className="lib-inline-rename"
                autoFocus
                value={renameText}
                onChange={e => setRenameText(e.target.value)}
                onBlur={() => commitRename(item)}
                onKeyDown={e => {
                  if (e.key === 'Enter') commitRename(item)
                  if (e.key === 'Escape') setRenamingId(null)
                }}
              />
            ) : (
              <strong title={`${item.name} (Double-click to rename)`} onDoubleClick={() => startRename(item)}>
                <HighlightText text={item.name} query={query} />
              </strong>
            )}
            <div className="lib-card-meta lib-mono">
              <span>{item.curves ?? 0} {item.curves === 1 ? 'curve' : 'curves'}</span>
              <span>·</span>
              <span>{item.points ?? 0} pts</span>
              {item.size ? <><span>·</span><span>{formatBytes(item.size)}</span></> : null}
            </div>
          </div>

          <div className="lib-tag-row">
            {itemTags.map(tag => (
              <span key={tag} className="lib-tag-chip">
                {tag}
                <button type="button" className="lib-tag-remove" aria-label={`Remove ${tag}`} onClick={() => removeTag(item.id, tag)}>
                  <X size={9} />
                </button>
              </span>
            ))}
            {inlineTagId === item.id ? (
              <form
                className="lib-inline-tag-form"
                onClick={e => e.stopPropagation()}
                onSubmit={e => { e.preventDefault(); addTag(item.id, inlineTagText) }}
              >
                <input
                  autoFocus
                  type="text"
                  placeholder="Tag…"
                  value={inlineTagText}
                  onChange={e => setInlineTagText(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Escape') setInlineTagId(null) }}
                />
              </form>
            ) : (
              <button
                type="button"
                className="lib-quick-tag-btn"
                title="Add tag"
                onClick={e => { e.stopPropagation(); setInlineTagId(item.id); setInlineTagText('') }}
              >
                <Plus size={10} /><span>Tag</span>
              </button>
            )}
          </div>

          <div className="lib-card-footer">
            <div className="lib-card-footer-left">
              <ReadinessRing calibrated={item.calibrated} points={item.points} />
              {item.colors?.length > 0 && (
                <span className="lib-swatches" title="Curve colors">
                  {item.colors.map(col => (
                    <span key={col} className="lib-swatch" style={{ background: col }} />
                  ))}
                </span>
              )}
              <span className="lib-rel-time lib-mono" title={new Date(item.modified * 1000).toLocaleString()}>
                {formatRelativeTime(item.modified)}
              </span>
            </div>
            <div className="lib-card-footer-right">
              <button
                type="button"
                className="lib-btn lib-btn-sm lib-btn-primary lib-btn-sheen"
                disabled={busy}
                onClick={() => open(item.id)}
              >
                Open
              </button>
              {renderActionMenu(item)}
            </div>
          </div>
        </div>
        <DataDnaBar curveList={item.curveList} points={item.points} />
      </article>
    )
  }

  function renderRow(item, idx = 0, list = gridItems) {
    const isPinned = pinned.includes(item.id)
    const isSel = selectedIds.includes(item.id)
    const isReady = (item.points || 0) > 0
    const itemTags = tagsMap[item.id] || []
    const isRenaming = renamingId === item.id
    const cardGlow = item.colors?.[0] || 'var(--lib-accent)'

    return (
      <div
        className={`lib-row lib-spotlight${isSel ? ' is-selected' : ''}`}
        key={item.id}
        ref={el => { cardRefs.current[item.id] = el }}
        tabIndex={0}
        draggable={!selectMode && !isRenaming}
        onDragStart={e => onProjectDragStart(e, item)}
        style={{ '--stagger': `${Math.min(idx, 10) * 26}ms`, '--card-glow': cardGlow }}
        onMouseMove={e => handleCardPointerMove(e, false)}
        onKeyDown={e => handleCardKeyNav(e, item, idx, list)}
        onClick={e => {
          if (isRenaming) return
          if (e.target instanceof Element && e.target.closest('button, a, input, .lib-menu-wrap, .lib-inline-tag-form')) return
          if (selectMode) toggleSelect(item.id)
          else setInspectId(item.id)
        }}
      >
        {selectMode && (
          <button type="button" className={`lib-select-check${isSel ? ' is-checked' : ''}`} aria-label={`Select ${item.name}`} onClick={() => toggleSelect(item.id)}>
            {isSel && <Check size={14} />}
          </button>
        )}
        <div className="lib-row-thumb">
          <ProjectThumb id={item.id} name={item.name} modified={item.modified} />
        </div>
        <div className="lib-row-info">
          <div className="lib-row-head">
            <ReadinessRing calibrated={item.calibrated} points={item.points} />
            {isRenaming ? (
              <input
                className="lib-inline-rename"
                style={{ maxWidth: 260 }}
                autoFocus
                value={renameText}
                onChange={e => setRenameText(e.target.value)}
                onBlur={() => commitRename(item)}
                onKeyDown={e => {
                  if (e.key === 'Enter') commitRename(item)
                  if (e.key === 'Escape') setRenamingId(null)
                }}
              />
            ) : (
              <strong title="Double-click to rename" onDoubleClick={e => { e.stopPropagation(); startRename(item) }}>
                <HighlightText text={item.name} query={query} />
              </strong>
            )}
            <span className={`lib-status-badge ${isReady ? 'is-ready' : 'is-draft'}`}>
              <span className="lib-status-dot" />
              {isReady ? 'Digitized' : 'Draft'}
            </span>
            {item.calibrated && <span className="lib-cal-badge">Cal</span>}
            {item.colors?.length > 0 && (
              <span className="lib-swatches">
                {item.colors.map(col => <span key={col} className="lib-swatch" style={{ background: col }} />)}
              </span>
            )}
            {itemTags.map(tag => <span key={tag} className="lib-tag-chip">{tag}</span>)}
          </div>
          <div className="lib-card-meta lib-mono">
            <span><HighlightText text={item.filename} query={query} /></span>
            <span>·</span>
            <span>{item.curves ?? 0} curves</span>
            <span>·</span>
            <span>{item.points ?? 0} pts</span>
            {item.size ? <><span>·</span><span>{formatBytes(item.size)}</span></> : null}
            <span>·</span>
            <span title={new Date(item.modified * 1000).toLocaleString()}>{formatRelativeTime(item.modified)}</span>
          </div>
          <DataDnaBar curveList={item.curveList} points={item.points} />
        </div>
        <div className="lib-row-actions">
          <button
            type="button"
            className={`lib-btn lib-btn-icon lib-btn-pin${isPinned ? ' is-pinned' : ''}${pinBurstId === item.id ? ' is-burst' : ''}`}
            title={isPinned ? 'Unpin' : 'Pin'}
            onClick={() => togglePin(item.id, item.name)}
          >
            <Star size={14} fill={isPinned ? 'currentColor' : 'none'} />
          </button>
          <button type="button" className="lib-btn lib-btn-sm" onClick={() => setInspectId(item.id)}>
            <Eye size={13} /><span>Preview</span>
          </button>
          <button type="button" className="lib-btn lib-btn-sm lib-btn-primary lib-btn-sheen" disabled={busy} onClick={() => open(item.id)}>Open</button>
          {renderActionMenu(item)}
        </div>
      </div>
    )
  }

  return (
    <main className={`library-page${opening ? ' opening' : ' library'}${dimPlots ? ' is-dim-plots' : ''}${density === 'compact' ? ' is-compact-grid' : ''}`}>
      <div className="lib-top-aura" aria-hidden="true" />
      <input
        hidden
        type="file"
        multiple
        accept=".fgp,.dig,.png,.jpg,.jpeg,.bmp,.tif,.tiff,.pdf"
        ref={input}
        onChange={e => {
          handleDroppedFiles(e.target.files)
          e.target.value = ''
        }}
      />

      {/* Ground-Up Bento Exhibition Masthead: Left Archive Studio + Right Spotlight Stage */}
      <section className="lib-bento-masthead" aria-label="Library overview">
        <div className="lib-bento-left">
          <div className="lib-bento-eyebrow">
            <span className="lib-bento-kicker"><FolderOpen size={12} /> Curated Scientific Archive</span>
            <span className="lib-bento-hint">Drop .fgp, .dig, or images anywhere</span>
          </div>
          <h1>{opening ? 'Open Project' : 'Project Library'}</h1>
          <p className="lib-bento-sub">
            Organize calibrated plots, compare multi-curve extractions side-by-side, and jump straight into Studio, Explorer, or A4 Reports.
          </p>

          <div className="lib-bento-actions">
            <button
              type="button"
              className="lib-btn lib-btn-primary lib-btn-sheen lib-magnetic"
              disabled={busy}
              onMouseMove={handleMagneticMove}
              onMouseLeave={handleMagneticLeave}
              onClick={() => { if (discard()) { clear(); navigate('/studio') } }}
            >
              <FilePlus2 size={15} aria-hidden="true" />
              <span>New Project</span>
            </button>
            <button type="button" className="lib-btn" disabled={busy} onClick={() => input.current?.click()}>
              <Upload size={15} aria-hidden="true" />
              <span>Import</span>
            </button>
            <input
              hidden
              ref={pdfInput}
              type="file"
              accept=".pdf"
              onChange={e => { extractPdfFigures(e.target.files?.[0]); e.target.value = '' }}
            />
            <button
              type="button"
              className="lib-btn"
              disabled={busy || pdfBusy}
              title="Extract all embedded figures from a multi-page academic PDF paper"
              onClick={() => pdfInput.current?.click()}
            >
              <FilePlus2 size={15} aria-hidden="true" />
              <span>{pdfBusy ? 'Scanning PDF…' : 'PDF Figures'}</span>
            </button>
            <div className="lib-demo-wrap">
              <button
                type="button"
                className={`lib-btn${demoMenuOpen ? ' is-active' : ''}`}
                disabled={busy}
                onClick={() => setDemoMenuOpen(o => !o)}
              >
                <Sparkles size={14} aria-hidden="true" />
                <span>Demo</span>
                <ChevronDown size={13} aria-hidden="true" />
              </button>
              {demoMenuOpen && (
                <div className="lib-menu lib-menu-down" role="menu">
                  {DEMO_CARDS.map(demo => (
                    <button key={demo.id} type="button" className="lib-menu-item" role="menuitem" onClick={() => importDemo(demo.id)}>
                      <Sparkles size={13} />
                      <span>{demo.title}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            {visibleItems.length > 0 && (
              <button
                type="button"
                className={`lib-btn${selectMode ? ' is-active' : ''}`}
                onClick={() => { setSelectMode(m => !m); setSelectedIds([]); setBatchTagOpen(false) }}
              >
                <CheckSquare size={15} aria-hidden="true" />
                <span>{selectMode ? 'Done' : 'Select / Compare'}</span>
              </button>
            )}
          </div>

          {visibleItems.length > 0 && (
            <div className="lib-bento-stats" role="group" aria-label="Library statistics">
              <button type="button" className={`lib-stat-card${statusFilter === 'all' && !tagFilter ? ' is-active' : ''}`} onClick={() => { setStatusFilter('all'); setTagFilter('') }}>
                <span className="lib-stat-label"><FolderOpen size={13} /> Total</span>
                <strong className="lib-stat-value">{animTotal}</strong>
              </button>
              <button type="button" className={`lib-stat-card${statusFilter === 'digitized' ? ' is-active' : ''}`} onClick={() => setStatusFilter(s => s === 'digitized' ? 'all' : 'digitized')}>
                <span className="lib-stat-label"><Sparkles size={13} /> Digitized</span>
                <strong className="lib-stat-value">{animDigitized}</strong>
              </button>
              <button type="button" className="lib-stat-card" onClick={() => setSortBy('points')} title="Sort by extracted points">
                <span className="lib-stat-label"><LayoutGrid size={13} /> Points</span>
                <strong className="lib-stat-value">{animPoints.toLocaleString()}</strong>
              </button>
              <button type="button" className={`lib-stat-card${statusFilter === 'drafts' ? ' is-active' : ''}`} onClick={() => setStatusFilter(s => s === 'drafts' ? 'all' : 'drafts')}>
                <span className="lib-stat-label"><Star size={13} /> Drafts</span>
                <strong className="lib-stat-value">{animDrafts}</strong>
              </button>
            </div>
          )}
        </div>

        {/* Right Theme-Native Editorial Session Card */}
        <div className="lib-bento-spotlight">
          {image ? (
            <>
              <div className="lib-spot-top">
                <span className="lib-spot-pill is-live">
                  <span className="lib-pulse-dot" aria-hidden="true" />
                  Active Session{project.dirty ? ' · Unsaved' : ''}
                </span>
                <span className="lib-spot-meta lib-mono">{image.width} × {image.height} px</span>
              </div>
              <div className="lib-spot-preview" onClick={() => navigate('/studio')} title="Resume in Digitization Studio">
                <img src={image.url} alt={record?.name || image.filename} />
              </div>
              <div className="lib-spot-details">
                <div className="lib-spot-title">
                  <strong>{record?.name || image.filename}</strong>
                  <span className="lib-mono">{activeCurves.length} curve{activeCurves.length === 1 ? '' : 's'} · {activePoints} pts</span>
                </div>
                {activeCurves.length > 0 && (
                  <div className="lib-spot-curves">
                    {activeCurves.slice(0, 3).map(c => (
                      <span key={c.id} className="lib-spot-curve-chip">
                        <i style={{ background: c.color || 'var(--lib-accent)' }} />
                        {c.name}
                      </span>
                    ))}
                  </div>
                )}
              </div>
              <div className="lib-spot-foot">
                <Link className="lib-btn lib-btn-sm lib-btn-primary lib-btn-sheen" to="/studio">
                  <span>Open Studio</span>
                  <ArrowRight size={13} />
                </Link>
                <Link className="lib-btn lib-btn-sm" to="/data">Explorer</Link>
                <Link className="lib-btn lib-btn-sm" to="/reports">Reports</Link>
              </div>
            </>
          ) : heroItem ? (
            <>
              <div className="lib-spot-top">
                <span className="lib-spot-pill">
                  <span className="lib-pulse-dot" aria-hidden="true" />
                  Recent Project
                </span>
                <span className="lib-spot-meta lib-mono">{formatRelativeTime(heroItem.modified)}</span>
              </div>
              <div className="lib-spot-preview" onClick={() => setInspectId(heroItem.id)} title="Click to Quick Preview">
                <ProjectThumb id={heroItem.id} name={heroItem.name} modified={heroItem.modified} />
              </div>
              <div className="lib-spot-details">
                <div className="lib-spot-title">
                  <strong>{heroItem.name}</strong>
                  <span className="lib-mono">{heroItem.curves ?? 0} curves · {heroItem.points ?? 0} pts</span>
                </div>
                {heroItem.curveList?.length > 0 && (
                  <div className="lib-spot-curves">
                    {heroItem.curveList.slice(0, 3).map((c, idx) => (
                      <span key={idx} className="lib-spot-curve-chip">
                        <i style={{ background: c.color || 'var(--lib-accent)' }} />
                        {c.name}
                      </span>
                    ))}
                  </div>
                )}
              </div>
              <div className="lib-spot-foot">
                <button type="button" className="lib-btn lib-btn-sm lib-btn-primary lib-btn-sheen" disabled={busy} onClick={() => open(heroItem.id)}>
                  <span>Continue in Studio</span>
                  <ArrowRight size={13} />
                </button>
                <button type="button" className="lib-btn lib-btn-sm" onClick={() => setInspectId(heroItem.id)}>
                  <Eye size={13} /> Preview
                </button>
              </div>
            </>
          ) : (
            <div className="lib-spot-empty">
              <AnimatedCurveArt />
              <strong>Ready for your first plot</strong>
              <span>Import an image, PDF, or Engauge .dig file to start digitizing.</span>
            </div>
          )}
        </div>
      </section>

      {error && <p className="lib-alert" role="alert">{error}</p>}
      {busy && <p className="lib-footer-note" role="status">Opening project…</p>}

      {visibleItems.length > 0 && (
        <div className="lib-command-dock">
          <div className="lib-toolbar">
            <div className="lib-search">
              <Search size={15} aria-hidden="true" />
              <input
                ref={searchRef}
                type="search"
                placeholder="Search projects, files or tags…"
                aria-label="Search projects"
                value={query}
                onChange={e => setQuery(e.target.value)}
              />
              {query ? (
                <button type="button" className="lib-search-clear" aria-label="Clear search" onClick={() => setQuery('')}>
                  <X size={14} />
                </button>
              ) : (
                <span className="lib-kbd-hint" aria-hidden="true">/</span>
              )}
            </div>
            <div className="lib-toolbar-right">
              <div className="lib-segmented" role="group" aria-label="Sort projects">
                <button type="button" className={`lib-seg-btn${sortBy === 'recent' ? ' is-active' : ''}`} onClick={() => setSortBy('recent')}>Newest</button>
                <button type="button" className={`lib-seg-btn${sortBy === 'points' ? ' is-active' : ''}`} onClick={() => setSortBy('points')}>Points</button>
                <button type="button" className={`lib-seg-btn${sortBy === 'curves' ? ' is-active' : ''}`} onClick={() => setSortBy('curves')}>Curves</button>
                <button type="button" className={`lib-seg-btn${sortBy === 'name' ? ' is-active' : ''}`} onClick={() => setSortBy('name')}>A–Z</button>
              </div>
              <button
                type="button"
                className={`lib-btn lib-btn-sm${groupByDate ? ' is-active' : ''}`}
                title="Group projects by Today / This Week / Earlier"
                onClick={() => setGroupByDate(g => !g)}
              >
                <CalendarDays size={13} />
                <span>By Date</span>
              </button>
              <button
                type="button"
                className={`lib-btn lib-btn-sm${dimPlots ? ' is-active' : ''}`}
                title="Balance bright white plots for comfortable viewing in dark themes"
                onClick={toggleDimPlots}
              >
                <Contrast size={14} />
                <span>{dimPlots ? 'Balanced' : 'Original'}</span>
              </button>
              {view === 'grid' && (
                <button
                  type="button"
                  className={`lib-btn lib-btn-icon${density === 'compact' ? ' is-active' : ''}`}
                  title={density === 'compact' ? 'Switch to comfortable grid' : 'Switch to compact dense grid'}
                  aria-label="Toggle grid density"
                  onClick={toggleDensity}
                >
                  {density === 'compact' ? <Grid3X3 size={14} /> : <Grid2X2 size={14} />}
                </button>
              )}
              <div className="lib-segmented" role="group" aria-label="View mode">
                <button type="button" className={`lib-seg-btn${view === 'grid' ? ' is-active' : ''}`} title="Gallery view (G)" aria-label="Gallery view" onClick={() => switchView('grid')}>
                  <LayoutGrid size={14} />
                </button>
                <button type="button" className={`lib-seg-btn${view === 'list' ? ' is-active' : ''}`} title="List view (L)" aria-label="List view" onClick={() => switchView('list')}>
                  <List size={14} />
                </button>
              </div>
            </div>
          </div>

          <div className="lib-tabs-bar">
            <div className="lib-tabs" role="tablist" aria-label="Library sections">
              <button
                type="button"
                role="tab"
                ref={el => { tabRefs.current.all = el }}
                aria-selected={sectionTab === 'all'}
                className={`lib-tab${sectionTab === 'all' ? ' is-active' : ''}`}
                onClick={() => setSectionTab('all')}
              >
                <FolderOpen size={14} aria-hidden="true" />
                <span>All Projects</span>
                <span className="lib-tab-count lib-mono">{baseFiltered.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                ref={el => { tabRefs.current.pinned = el }}
                aria-selected={sectionTab === 'pinned'}
                className={`lib-tab${sectionTab === 'pinned' ? ' is-active' : ''}${pinDropHover ? ' is-drop-hover' : ''}`}
                title="Click to view pinned projects, or drag any card here to pin"
                onClick={() => setSectionTab('pinned')}
                onDragOver={e => {
                  if (e.dataTransfer.types.includes('text/fg-project-id')) {
                    e.preventDefault()
                    setPinDropHover(true)
                  }
                }}
                onDragLeave={() => setPinDropHover(false)}
                onDrop={e => {
                  setPinDropHover(false)
                  const pid = e.dataTransfer.getData('text/fg-project-id')
                  const pname = e.dataTransfer.getData('text/fg-project-name')
                  if (pid) {
                    e.preventDefault()
                    togglePin(pid, pname || 'Project', true)
                  }
                }}
              >
                <Star size={14} fill={sectionTab === 'pinned' || pinDropHover ? 'currentColor' : 'none'} aria-hidden="true" />
                <span>{pinDropHover ? 'Drop to Pin' : 'Pinned'}</span>
                <span className="lib-tab-count lib-mono" key={pinnedFiltered.length}>{pinnedFiltered.length}</span>
              </button>
              <span
                className={`lib-tab-indicator${tabIndicator.ready ? ' is-ready' : ''}`}
                style={{ transform: `translateX(${tabIndicator.left}px)`, width: `${tabIndicator.width}px` }}
                aria-hidden="true"
              />
            </div>

            <div className="lib-filter-row" role="group" aria-label="Filter projects">
              <button type="button" className={`lib-pill${statusFilter === 'all' && !tagFilter ? ' is-active' : ''}`} onClick={() => { setStatusFilter('all'); setTagFilter('') }}>
                All
              </button>
              <button type="button" className={`lib-pill${statusFilter === 'digitized' ? ' is-active' : ''}`} onClick={() => setStatusFilter(s => s === 'digitized' ? 'all' : 'digitized')}>
                Digitized <span className="lib-pill-count lib-mono">{stats.digitized}</span>
              </button>
              <button type="button" className={`lib-pill${statusFilter === 'drafts' ? ' is-active' : ''}`} onClick={() => setStatusFilter(s => s === 'drafts' ? 'all' : 'drafts')}>
                Drafts <span className="lib-pill-count lib-mono">{stats.drafts}</span>
              </button>
              {allTags.length > 0 && <span className="lib-filter-sep" aria-hidden="true" />}
              {allTags.map(tag => (
                <button
                  key={tag}
                  type="button"
                  className={`lib-pill${tagFilter === tag ? ' is-active' : ''}`}
                  onClick={() => setTagFilter(t => t === tag ? '' : tag)}
                >
                  <Tag size={11} /> {tag}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {loading ? (
        <section className="lib-grid" aria-label="Loading projects">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div className="lib-skeleton-card" key={idx}>
              <div className="lib-skel-box lib-skel-thumb" />
              <div className="lib-skel-body">
                <div className="lib-skel-box lib-skel-line" />
                <div className="lib-skel-box lib-skel-line short" />
              </div>
            </div>
          ))}
        </section>
      ) : visibleItems.length === 0 ? (
        <section className="lib-empty" aria-label="Empty project library">
          <AnimatedCurveArt />
          <h2>No saved projects yet</h2>
          <p>
            Drop <code>.fgp</code>, Engauge <code>.dig</code>, or graph images anywhere, press <kbd>Ctrl</kbd>+<kbd>V</kbd> to paste a screenshot, or open a calibrated demo below.
          </p>
          <div className="lib-demo-strip">
            {DEMO_CARDS.map(demo => (
              <button key={demo.id} type="button" className="lib-demo-card" disabled={busy} onClick={() => importDemo(demo.id)}>
                <Sparkles size={15} style={{ color: 'var(--lib-accent)' }} aria-hidden="true" />
                <strong>{demo.title}</strong>
                <span>{demo.summary}</span>
              </button>
            ))}
          </div>
        </section>
      ) : filtered.length === 0 ? (
        <section className="lib-empty">
          {sectionTab === 'pinned' && stats.pinnedCount === 0 ? (
            <>
              <Star size={28} style={{ color: 'var(--lib-pin)' }} aria-hidden="true" />
              <h2>No pinned projects yet</h2>
              <p>Click the star icon on any project card — or drag a card directly onto the Pinned tab.</p>
              <button type="button" className="lib-btn" onClick={() => setSectionTab('all')}>
                Browse all projects
              </button>
            </>
          ) : (
            <>
              <h2>No projects match current filters</h2>
              <p>Try clearing your search query or switching back to All projects.</p>
              <button type="button" className="lib-btn" onClick={() => { setQuery(''); setStatusFilter('all'); setTagFilter(''); setSectionTab('all') }}>
                Reset filters
              </button>
            </>
          )}
        </section>
      ) : (
        <section className="lib-section" key={`${sectionTab}-${view}-${groupByDate}`} role="tabpanel" aria-label={sectionTab === 'pinned' ? 'Pinned projects' : 'All projects'}>
          {false && heroItem && (
            <article
              className="lib-hero-card lib-spotlight"
              style={{ '--card-glow': heroItem.colors?.[0] || 'var(--lib-accent)' }}
              onMouseMove={e => handleCardPointerMove(e, false)}
              draggable
              onDragStart={e => onProjectDragStart(e, heroItem)}
            >
              <div className="lib-hero-preview" onClick={() => setInspectId(heroItem.id)}>
                <span className="lib-bp-cross tl" aria-hidden="true">+</span>
                <span className="lib-bp-cross tr" aria-hidden="true">+</span>
                <span className="lib-bp-cross bl" aria-hidden="true">+</span>
                <span className="lib-bp-cross br" aria-hidden="true">+</span>
                <div className="lib-thumb-frame">
                  <ProjectThumb id={heroItem.id} name={heroItem.name} modified={heroItem.modified} />
                </div>
              </div>
              <div className="lib-hero-body">
                <div className="lib-hero-eyebrow">
                  <span className="lib-hero-kicker">
                    <span className="lib-pulse-dot" aria-hidden="true" />
                    Continue Working
                  </span>
                  <span className="lib-rel-time lib-mono" title={new Date(heroItem.modified * 1000).toLocaleString()}>
                    Updated {formatRelativeTime(heroItem.modified)}
                  </span>
                </div>
                <div className="lib-hero-title-row">
                  <h2>{heroItem.name}</h2>
                  <ReadinessRing calibrated={heroItem.calibrated} points={heroItem.points} />
                  <span className={`lib-status-badge ${(heroItem.points || 0) > 0 ? 'is-ready' : 'is-draft'}`}>
                    <span className="lib-status-dot" />
                    {(heroItem.points || 0) > 0 ? 'Digitized' : 'Draft'}
                  </span>
                </div>
                <div className="lib-card-meta lib-mono">
                  <span>{heroItem.filename}</span>
                  <span>·</span>
                  <span>{heroItem.curves ?? 0} curves</span>
                  <span>·</span>
                  <span>{heroItem.points ?? 0} pts</span>
                  <span>·</span>
                  <span>{heroItem.calibrated ? 'Calibrated' : 'Not calibrated'}</span>
                  {heroItem.size ? <><span>·</span><span>{formatBytes(heroItem.size)}</span></> : null}
                </div>
                {heroItem.curveList?.length > 0 && (
                  <div className="lib-hero-curves">
                    {heroItem.curveList.slice(0, 4).map((c, idx) => (
                      <span key={idx} className="lib-hero-curve-pill">
                        <span className="lib-swatch" style={{ background: c.color || 'var(--lib-accent)' }} />
                        <span>{c.name}</span>
                        <em className="lib-mono">{c.points}</em>
                      </span>
                    ))}
                  </div>
                )}
                <div className="lib-hero-actions">
                  <button
                    type="button"
                    className="lib-btn lib-btn-primary lib-btn-sheen lib-magnetic"
                    disabled={busy}
                    onMouseMove={handleMagneticMove}
                    onMouseLeave={handleMagneticLeave}
                    onClick={() => open(heroItem.id)}
                  >
                    <span>Continue in Studio</span>
                    <ArrowRight size={15} />
                  </button>
                  <button type="button" className="lib-btn" onClick={() => setInspectId(heroItem.id)}>
                    <Eye size={14} /><span>Quick Preview</span>
                  </button>
                  <button type="button" className="lib-btn" title="Quick Export CSV" onClick={() => quickExportData(heroItem, 'csv')}>
                    <FileSpreadsheet size={14} /><span>CSV</span>
                  </button>
                  <button
                    type="button"
                    className={`lib-btn lib-btn-icon lib-btn-pin${pinned.includes(heroItem.id) ? ' is-pinned' : ''}${pinBurstId === heroItem.id ? ' is-burst' : ''}`}
                    title={pinned.includes(heroItem.id) ? 'Unpin' : 'Pin'}
                    onClick={() => togglePin(heroItem.id, heroItem.name)}
                  >
                    <Star size={14} fill={pinned.includes(heroItem.id) ? 'currentColor' : 'none'} />
                  </button>
                  {renderActionMenu(heroItem)}
                </div>
              </div>
              <DataDnaBar curveList={heroItem.curveList} points={heroItem.points} />
            </article>
          )}

          {dateGroups ? (
            <div className="lib-date-groups">
              {dateGroups.map(([label, list]) => (
                <div className="lib-date-group" key={label}>
                  <div className="lib-section-head">
                    <h2>{label} <span className="lib-mono">({list.length})</span></h2>
                  </div>
                  {view === 'grid' ? (
                    <div className="lib-grid">{list.map((item, idx) => renderCard(item, idx, list))}</div>
                  ) : (
                    <div className="lib-list">{list.map((item, idx) => renderRow(item, idx, list))}</div>
                  )}
                </div>
              ))}
            </div>
          ) : view === 'grid' ? (
            <div className="lib-grid">{gridItems.map((item, idx) => renderCard(item, idx, gridItems))}</div>
          ) : (
            <div className="lib-list">{gridItems.map((item, idx) => renderRow(item, idx, gridItems))}</div>
          )}
        </section>
      )}

      <footer className="lib-footer-note">
        <span>Shortcuts: <code>/</code> Search · <code>↑↓←→</code> Navigate · <code>Space</code> Preview · <code>P</code> Pin · <code>Ctrl+V</code> Paste image</span>
        <span>Drop <code>.fgp</code>, <code>.dig</code>, or graph images anywhere</span>
      </footer>

      {/* Dynamic Island Floating Bulk Action Dock */}
      {selectMode && (
        <div className="lib-floating-dock" role="region" aria-label="Bulk selection actions">
          <span className="lib-dock-count lib-mono">{selectedIds.length} selected</span>
          <button
            type="button"
            className="lib-btn lib-btn-sm"
            onClick={() => setSelectedIds(selectedIds.length === filtered.length ? [] : filtered.map(i => i.id))}
          >
            {selectedIds.length === filtered.length ? 'Clear' : 'Select all'}
          </button>
          <button
            type="button"
            className="lib-btn lib-btn-sm lib-btn-primary lib-btn-sheen"
            disabled={selectedIds.length !== 2}
            title="Select exactly 2 projects to compare side-by-side or overlay"
            onClick={() => { setCompareMode('split'); setCompareOpen(true) }}
          >
            <Columns2 size={14} />
            <span>Compare{selectedIds.length === 2 ? ' (2)' : ''}</span>
          </button>
          <div className="lib-batch-tag-wrap">
            <button
              type="button"
              className={`lib-btn lib-btn-sm${batchTagOpen ? ' is-active' : ''}`}
              disabled={!selectedIds.length}
              onClick={() => setBatchTagOpen(o => !o)}
            >
              <Tag size={13} /><span>Tag</span>
            </button>
            {batchTagOpen && (
              <div className="lib-batch-tag-pop" onClick={e => e.stopPropagation()}>
                <form onSubmit={e => { e.preventDefault(); batchApplyTag(batchTagText) }}>
                  <input
                    autoFocus
                    type="text"
                    placeholder="Apply tag to selected…"
                    value={batchTagText}
                    onChange={e => setBatchTagText(e.target.value)}
                  />
                  <button type="submit" className="lib-btn lib-btn-sm lib-btn-primary">Add</button>
                </form>
                <div className="lib-tag-presets">
                  {TAG_PRESETS.map(p => (
                    <button key={p} type="button" className="lib-tag-preset" onClick={() => batchApplyTag(p)}>+ {p}</button>
                  ))}
                </div>
              </div>
            )}
          </div>
          <button
            type="button"
            className="lib-btn lib-btn-sm"
            disabled={!selectedIds.length}
            onClick={pinSelectedAll}
          >
            <Star size={13} /><span>Pin</span>
          </button>
          <button
            type="button"
            className="lib-btn lib-btn-sm lib-btn-danger"
            disabled={!selectedIds.length || busy}
            onClick={requestDeleteSelected}
          >
            <Trash2 size={13} /><span>Delete</span>
          </button>
          <button
            type="button"
            className="lib-btn lib-btn-icon"
            aria-label="Exit select mode"
            onClick={() => { setSelectMode(false); setSelectedIds([]); setBatchTagOpen(false) }}
          >
            <X size={14} />
          </button>
        </div>
      )}

      {dragging && (
        <div className="lib-drop-overlay" role="status" aria-live="polite">
          <div className="lib-drop-box">
            <AnimatedCurveArt />
            <strong>Drop files to import</strong>
            <span>Multiple .fgp / .dig projects, or PNG / JPG / BMP / TIFF / PDF</span>
          </div>
        </div>
      )}

      {inspected && (
        <div className="lib-drawer-backdrop" onClick={() => setInspectId(null)}>
          <aside className="lib-drawer" role="dialog" aria-label={`Inspect ${inspected.name}`} onClick={e => e.stopPropagation()}>
            <div className="lib-drawer-head">
              <h2>{inspected.name}</h2>
              <button type="button" className="lib-btn lib-btn-icon" aria-label="Close preview" onClick={() => setInspectId(null)}>
                <X size={16} />
              </button>
            </div>
            <div className="lib-drawer-body">
              <div
                className="lib-drawer-preview is-zoomable"
                title="Click for full-screen Lightbox"
                onClick={() => { setLightboxItem(inspected); setLightboxZoom(false) }}
              >
                <div className="lib-drawer-preview-frame">
                  <ProjectThumb id={inspected.id} name={inspected.name} modified={inspected.modified} />
                </div>
                <span className="lib-preview-zoom-hint">
                  <Maximize2 size={12} /> Full screen
                </span>
              </div>

              <div className="lib-drawer-grid">
                <div className="lib-drawer-metric">
                  <span>Status</span>
                  <strong>{(inspected.points || 0) > 0 ? 'Digitized' : 'Draft'}</strong>
                </div>
                <div className="lib-drawer-metric">
                  <span>Calibration</span>
                  <strong>{inspected.calibrated ? 'Calibrated' : 'Not calibrated'}</strong>
                </div>
                <div className="lib-drawer-metric">
                  <span>Extracted Data</span>
                  <strong className="lib-mono">{inspected.curves ?? 0} curves · {inspected.points ?? 0} pts</strong>
                </div>
                <div className="lib-drawer-metric">
                  <span>File Size</span>
                  <strong className="lib-mono">{formatBytes(inspected.size)} · {inspected.pages ?? 1}p</strong>
                </div>
              </div>

              <div className="lib-drawer-section">
                <h3>Source &amp; Updated</h3>
                <div className="lib-card-meta lib-mono">
                  <HardDrive size={13} />
                  <span>{inspected.filename}</span>
                  <span>·</span>
                  <span>{new Date(inspected.modified * 1000).toLocaleString()}</span>
                </div>
              </div>

              {inspected.curveList?.length > 0 && (
                <div className="lib-drawer-section">
                  <h3>Curves ({inspected.curveList.length})</h3>
                  <div className="lib-curve-bars">
                    {(() => {
                      const maxPts = Math.max(1, ...inspected.curveList.map(c => c.points || 0))
                      return inspected.curveList.map((c, i) => (
                        <div className="lib-curve-item" key={i}>
                          <div className="lib-curve-item-top">
                            <span className="lib-curve-name">
                              <span className="lib-swatch" style={{ background: c.color || 'var(--lib-accent)' }} />
                              {c.name}
                            </span>
                            <span className="lib-rel-time lib-mono">{c.points} pts</span>
                          </div>
                          <div className="lib-curve-track">
                            <div
                              className="lib-curve-fill"
                              style={{ width: `${Math.max(4, Math.round((c.points / maxPts) * 100))}%`, background: c.color || 'var(--lib-accent)' }}
                            />
                          </div>
                        </div>
                      ))
                    })()}
                  </div>
                </div>
              )}

              <div className="lib-drawer-section">
                <h3>Tags</h3>
                <div className="lib-tag-row">
                  {(tagsMap[inspected.id] || []).map(tag => (
                    <span key={tag} className="lib-tag-chip">
                      {tag}
                      <button type="button" className="lib-tag-remove" aria-label={`Remove tag ${tag}`} onClick={() => removeTag(inspected.id, tag)}>
                        <X size={10} />
                      </button>
                    </span>
                  ))}
                </div>
                <form className="lib-tag-editor" onSubmit={e => { e.preventDefault(); addTag(inspected.id, newTagInput) }}>
                  <input
                    type="text"
                    placeholder="Add custom tag…"
                    value={newTagInput}
                    onChange={e => setNewTagInput(e.target.value)}
                  />
                  <button type="submit" className="lib-btn lib-btn-sm">
                    <Plus size={13} /><span>Add</span>
                  </button>
                </form>
                <div className="lib-tag-presets">
                  {TAG_PRESETS.filter(p => !(tagsMap[inspected.id] || []).includes(p)).map(preset => (
                    <button key={preset} type="button" className="lib-tag-preset" onClick={() => addTag(inspected.id, preset)}>
                      + {preset}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="lib-drawer-footer">
              <button type="button" className="lib-btn lib-btn-primary lib-btn-sheen" style={{ width: '100%' }} disabled={busy} onClick={() => open(inspected.id)}>
                <span>Open in Studio</span>
                <ArrowRight size={15} />
              </button>
              <div className="lib-drawer-footer-row">
                <button type="button" className="lib-btn lib-btn-sm" title="Quick Export CSV" onClick={() => quickExportData(inspected, 'csv')}>
                  <FileSpreadsheet size={13} /><span>CSV</span>
                </button>
                <button type="button" className="lib-btn lib-btn-sm" title="Quick Export JSON" onClick={() => quickExportData(inspected, 'json')}>
                  <FileJson size={13} /><span>JSON</span>
                </button>
                <a className="lib-btn lib-btn-sm" download href={'/api/projects/' + inspected.id + '?download=true'}>
                  <Download size={13} /><span>.fgp</span>
                </a>
                <button type="button" className="lib-btn lib-btn-sm" onClick={() => requestExportDig(inspected)}>
                  <FileCode2 size={13} /><span>.dig</span>
                </button>
                <button type="button" className="lib-btn lib-btn-sm lib-btn-danger" style={{ marginLeft: 'auto' }} onClick={() => scheduleDeleteOne(inspected)}>
                  <Trash2 size={13} />
                </button>
              </div>
            </div>
          </aside>
        </div>
      )}

      {/* Full-Screen Lightbox */}
      {lightboxItem && (
        <div className="lib-lightbox-backdrop" onClick={() => { setLightboxItem(null); setLightboxZoom(false) }}>
          <div className="lib-lightbox-head" onClick={e => e.stopPropagation()}>
            <div>
              <strong>{lightboxItem.name}</strong>
              <span className="lib-mono">{lightboxItem.filename} · {lightboxItem.curves ?? 0} curves · {lightboxItem.points ?? 0} pts</span>
            </div>
            <div className="lib-lightbox-actions">
              <button type="button" className="lib-btn lib-btn-sm" onClick={() => setLightboxZoom(z => !z)}>
                {lightboxZoom ? <ZoomOut size={14} /> : <ZoomIn size={14} />}
                <span>{lightboxZoom ? 'Fit' : 'Zoom 1.6×'}</span>
              </button>
              <button type="button" className="lib-btn lib-btn-sm lib-btn-primary lib-btn-sheen" onClick={() => { setLightboxItem(null); open(lightboxItem.id) }}>
                <span>Open in Studio</span>
                <ArrowRight size={14} />
              </button>
              <button type="button" className="lib-btn lib-btn-icon" aria-label="Close lightbox" onClick={() => { setLightboxItem(null); setLightboxZoom(false) }}>
                <X size={16} />
              </button>
            </div>
          </div>
          <div className="lib-lightbox-stage" onClick={e => e.stopPropagation()}>
            <img
              src={`/api/projects/${lightboxItem.id}/thumbnail?v=${Math.floor(lightboxItem.modified || 0)}`}
              alt={lightboxItem.name}
              className={lightboxZoom ? 'is-zoomed' : undefined}
              onClick={() => setLightboxZoom(z => !z)}
            />
          </div>
        </div>
      )}

      {/* Side-by-Side & Overlay Compare Modal with Delta Strip */}
      {compareOpen && comparedItems.length === 2 && (
        <div className="lib-modal-backdrop" onClick={() => setCompareOpen(false)}>
          <div className="lib-compare-modal" role="dialog" aria-modal="true" aria-label="Compare projects" onClick={e => e.stopPropagation()}>
            <div className="lib-compare-head">
              <div>
                <h3><Columns2 size={16} /> Project Comparison</h3>
                <span className="lib-mono">
                  Δ Curves: {comparedItems[1].curves - comparedItems[0].curves >= 0 ? '+' : ''}{(comparedItems[1].curves ?? 0) - (comparedItems[0].curves ?? 0)}
                  {' · '}
                  Δ Points: {comparedItems[1].points - comparedItems[0].points >= 0 ? '+' : ''}{(comparedItems[1].points ?? 0) - (comparedItems[0].points ?? 0)}
                </span>
              </div>
              <div className="lib-compare-controls">
                <div className="lib-segmented" role="group" aria-label="Compare mode">
                  <button type="button" className={`lib-seg-btn${compareMode === 'split' ? ' is-active' : ''}`} onClick={() => setCompareMode('split')}>Side-by-Side</button>
                  <button type="button" className={`lib-seg-btn${compareMode === 'overlay' ? ' is-active' : ''}`} onClick={() => setCompareMode('overlay')}>Overlay Blend</button>
                </div>
                <button type="button" className="lib-btn lib-btn-icon" aria-label="Close comparison" onClick={() => setCompareOpen(false)}>
                  <X size={16} />
                </button>
              </div>
            </div>

            {compareMode === 'overlay' ? (
              <div className="lib-overlay-compare">
                <div className="lib-overlay-stage">
                  <img
                    className="lib-overlay-img base"
                    src={`/api/projects/${comparedItems[0].id}/thumbnail?v=${Math.floor(comparedItems[0].modified || 0)}`}
                    alt={comparedItems[0].name}
                  />
                  <img
                    className="lib-overlay-img top"
                    style={{ opacity: compareAlpha / 100 }}
                    src={`/api/projects/${comparedItems[1].id}/thumbnail?v=${Math.floor(comparedItems[1].modified || 0)}`}
                    alt={comparedItems[1].name}
                  />
                </div>
                <div className="lib-overlay-slider-row">
                  <span>{comparedItems[0].name}</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={compareAlpha}
                    aria-label="Overlay blend opacity"
                    onChange={e => setCompareAlpha(Number(e.target.value))}
                  />
                  <span>{comparedItems[1].name} ({compareAlpha}%)</span>
                </div>
              </div>
            ) : (
              <div className="lib-compare-grid">
                {comparedItems.map(item => (
                  <div className="lib-compare-col" key={item.id}>
                    <div className="lib-drawer-preview">
                      <div className="lib-drawer-preview-frame">
                        <ProjectThumb id={item.id} name={item.name} modified={item.modified} />
                      </div>
                    </div>
                    <div className="lib-compare-title">
                      <strong>{item.name}</strong>
                      <span className={`lib-status-badge ${(item.points || 0) > 0 ? 'is-ready' : 'is-draft'}`}>
                        <span className="lib-status-dot" />
                        {(item.points || 0) > 0 ? 'Digitized' : 'Draft'}
                      </span>
                    </div>
                    <div className="lib-drawer-grid">
                      <div className="lib-drawer-metric"><span>Curves</span><strong className="lib-mono">{item.curves ?? 0}</strong></div>
                      <div className="lib-drawer-metric"><span>Points</span><strong className="lib-mono">{item.points ?? 0}</strong></div>
                      <div className="lib-drawer-metric"><span>Calibration</span><strong>{item.calibrated ? 'Yes' : 'No'}</strong></div>
                      <div className="lib-drawer-metric"><span>Size</span><strong className="lib-mono">{formatBytes(item.size)}</strong></div>
                    </div>
                    <DataDnaBar curveList={item.curveList} points={item.points} />
                    <button type="button" className="lib-btn lib-btn-primary lib-btn-sheen" style={{ width: '100%' }} onClick={() => { setCompareOpen(false); open(item.id) }}>
                      <span>Open “{item.name}”</span>
                      <ArrowRight size={14} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {pdfModal && (
        <div className="lib-modal-backdrop" onClick={() => !pdfModal.importing && setPdfModal(null)}>
          <div className="lib-modal lib-pdf-modal" role="dialog" aria-modal="true" aria-label="PDF Figure Extractor" onClick={e => e.stopPropagation()}>
            <div className="lib-pdf-head">
              <div>
                <h3>PDF Figure Extractor</h3>
                <p>
                  Found <strong>{pdfModal.figures.length}</strong> figure{pdfModal.figures.length === 1 ? '' : 's'} across {pdfModal.pages} page{pdfModal.pages === 1 ? '' : 's'} in <em>{pdfModal.filename}</em>
                </p>
              </div>
              <button type="button" className="lib-btn lib-btn-icon" disabled={pdfModal.importing} onClick={() => setPdfModal(null)} aria-label="Close">
                <X size={16} />
              </button>
            </div>
            <div className="lib-pdf-bar">
              <button
                type="button"
                className="lib-btn lib-btn-sm"
                onClick={() => setPdfModal(m => ({ ...m, selected: m.figures.map(f => f.id) }))}
              >
                Select all ({pdfModal.figures.length})
              </button>
              <button
                type="button"
                className="lib-btn lib-btn-sm"
                onClick={() => setPdfModal(m => ({ ...m, selected: [] }))}
              >
                Clear
              </button>
              <span className="lib-pdf-count">{pdfModal.selected.length} selected</span>
            </div>
            <div className="lib-pdf-grid">
              {pdfModal.figures.map(fig => {
                const checked = pdfModal.selected.includes(fig.id)
                return (
                  <button
                    key={fig.id}
                    type="button"
                    className={`lib-pdf-card${checked ? ' is-checked' : ''}`}
                    onClick={() => setPdfModal(m => ({
                      ...m,
                      selected: checked ? m.selected.filter(id => id !== fig.id) : [...m.selected, fig.id],
                    }))}
                  >
                    <div className="lib-pdf-thumb">
                      <img src={fig.thumbnail} alt={fig.suggestedName} />
                      <span className={`lib-pdf-check${checked ? ' is-on' : ''}`}>
                        {checked && <Check size={12} />}
                      </span>
                      <span className="lib-pdf-page">p.{fig.page}</span>
                    </div>
                    <div className="lib-pdf-meta">
                      <strong>{fig.suggestedName}</strong>
                      <span>{fig.width} × {fig.height} px</span>
                    </div>
                  </button>
                )
              })}
            </div>
            <div className="lib-modal-actions">
              <button type="button" className="lib-btn lib-btn-sm" disabled={pdfModal.importing} onClick={() => setPdfModal(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="lib-btn lib-btn-sm lib-btn-primary"
                disabled={pdfModal.importing || pdfModal.selected.length === 0}
                onClick={importSelectedPdfFigures}
              >
                {pdfModal.importing ? 'Importing…' : `Import ${pdfModal.selected.length} Figure${pdfModal.selected.length === 1 ? '' : 's'}`}
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmState && (
        <div className="lib-modal-backdrop" onClick={() => setConfirmState(null)}>
          <div className="lib-modal" role="alertdialog" aria-modal="true" onClick={e => e.stopPropagation()}>
            <h3>{confirmState.title}</h3>
            <p>{confirmState.message}</p>
            <div className="lib-modal-actions">
              <button type="button" className="lib-btn lib-btn-sm" onClick={() => setConfirmState(null)}>Cancel</button>
              <button
                type="button"
                className={`lib-btn lib-btn-sm ${confirmState.danger ? 'lib-btn-danger' : 'lib-btn-primary'}`}
                onClick={confirmState.onConfirm}
              >
                {confirmState.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className="lib-toast" role="status" aria-live="polite">
          <CheckCircle2 size={15} style={{ color: 'var(--lib-accent)' }} />
          <span>{toast.message}</span>
          {toast.undoAction && (
            <button type="button" className="lib-btn lib-btn-sm lib-toast-undo" onClick={toast.undoAction}>
              <RotateCcw size={12} /><span>Undo</span>
            </button>
          )}
        </div>
      )}
    </main>
  )
}
