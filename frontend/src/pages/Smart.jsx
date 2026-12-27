import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  Activity, ArrowLeft, ArrowRight, CheckCircle2, ChevronDown, Crosshair, FolderOpen,
  Layers, Maximize2, Palette, ScanSearch, Search, Sparkles, Upload, Wand2,
  AlertTriangle, SlidersHorizontal, Copy, Check, X,
} from 'lucide-react'
import { changePage, previewFile, ProjectBar, request, WorkspaceHistory } from './Projects'
import { emptyPage } from './Calibration'
import { analyzeTargets, useAutomatic } from './Automatic'
import './smart.css'

const METHOD_META = {
  color: {
    name: 'Color-Based Extraction',
    short: 'Color Trace',
    accent: '#2563eb',
    desc: 'Isolates curves by target RGB color and tolerance band.',
  },
  segment: {
    name: 'Segment Fill',
    short: 'Segment Fill',
    accent: '#0d9488',
    desc: 'Follows continuous curve segments from a seed region.',
  },
  match: {
    name: 'Point Match',
    short: 'Point Match',
    accent: '#d97706',
    desc: 'Detects repeated discrete scatter symbols by template similarity.',
  },
  contours: {
    name: 'Contour Detection',
    short: 'Contours',
    accent: '#4f46e5',
    desc: 'Traces connected edges and dark/light foreground boundaries.',
  },
  manual: {
    name: 'Manual Digitization',
    short: 'Manual',
    accent: '#6366f1',
    desc: 'Place and refine calibrated points directly by hand in Studio.',
  },
}

const ENGINE_GUIDES = {
  color: {
    title: 'Color-Based Extraction',
    bestFor: 'Multi-curve scientific plots with distinct ink colors (blue, red, green, orange).',
    strength: 'Ignores neutral gray gridlines cleanly using RGB distance tolerance.',
    tip: 'Drag a tight ROI around the plot frame to boost color separation score.',
  },
  segment: {
    title: 'Segment Fill',
    bestFor: 'Long continuous curves, oscilloscope traces, and smooth recorder lines.',
    strength: 'Bridges brief axis/grid crossings while filtering out isolated annotations.',
    tip: 'Works best when curves are unbroken with low background speckle noise.',
  },
  match: {
    title: 'Point Match',
    bestFor: 'Scatter plots with repeated discrete markers (circles, triangles, squares).',
    strength: 'Locates every symbol center by template similarity even near dense grids.',
    tip: 'In Studio, box one clean reference marker to detect all matching points.',
  },
  contours: {
    title: 'Contour Detection',
    bestFor: 'High-contrast monochrome/grayscale plots, black-and-white scans, and PDFs.',
    strength: 'Traces foreground intensity boundaries without needing distinct curve colors.',
    tip: 'Great fallback for legacy black-and-white journal figures.',
  },
}
const PERCENT_METRICS = new Set([
  'Noise', 'Edge density', 'Foreground', 'Continuity',
  'Marker similarity', 'Compact shapes', 'Analysis scale',
])

function signalGrade(label, value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return { pct: 50, tag: '', tone: 'mid' }
  if (label === 'Contrast') {
    const pct = Math.max(0, Math.min(100, (n / 255) * 100))
    return { pct, tag: n >= 120 ? 'High' : n >= 60 ? 'Moderate' : 'Low', tone: n >= 120 ? 'good' : n >= 60 ? 'mid' : 'warn' }
  }
  if (label === 'Color separation') {
    const pct = Math.max(0, Math.min(100, (n / 255) * 100))
    return { pct, tag: n >= 110 ? 'Distinct' : n >= 55 ? 'Moderate' : 'Close', tone: n >= 110 ? 'good' : n >= 55 ? 'mid' : 'warn' }
  }
  if (label === 'Noise') {
    const pct = Math.max(0, Math.min(100, n))
    return { pct, tag: n <= 3 ? 'Clean' : n <= 12 ? 'Mild' : 'Noisy', tone: n <= 3 ? 'good' : n <= 12 ? 'mid' : 'warn' }
  }
  if (label === 'Continuity') {
    const pct = Math.max(0, Math.min(100, n))
    return { pct, tag: n >= 65 ? 'Smooth' : n >= 25 ? 'Mixed' : 'Fragmented', tone: n >= 65 ? 'good' : n >= 25 ? 'mid' : 'warn' }
  }
  return { pct: Math.max(0, Math.min(100, n)), tag: '', tone: 'mid' }
}

function scoreTone(score) {
  if (score >= 75) return 'high'
  if (score >= 50) return 'mid'
  return 'low'
}

function ScoreRing({ score, size = 62 }) {
  const stroke = 5.5
  const r = (size - stroke) / 2
  const circ = 2 * Math.PI * r
  const clamped = Math.max(0, Math.min(100, Number(score) || 0))
  const offset = circ * (1 - clamped / 100)
  const tone = scoreTone(clamped)
  return (
    <div className={`sm-ring is-${tone}`} style={{ width: size, height: size }} aria-label={`Score ${clamped} of 100`}>
      <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size}>
        <circle className="sm-ring-track" cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} />
        <circle
          className="sm-ring-fill"
          cx={size / 2}
          cy={size / 2}
          r={r}
          strokeWidth={stroke}
          strokeDasharray={circ}
          strokeDashoffset={offset}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <span>{clamped}</span>
    </div>
  )
}

function ParameterPills({ settings: s }) {
  if (!s) return null
  const pills = [
    s.color
      ? { label: `${s.color} ± ${s.tolerance}`, swatch: s.color }
      : { label: `${s.light ? 'Light' : 'Dark'} thr ${s.threshold}` },
    { label: `Min ${s.minimum} px²` },
    { label: `Denoise ${s.noise}` },
    { label: s.grid ? `Grid ${s.grid} px` : 'Grid off' },
    {
      label: s.method === 'match'
        ? `Similarity ${s.similarity}`
        : s.method === 'points'
          ? 'Centers'
          : `Spacing ${s.spacing} px`,
    },
  ]
  return (
    <div className="sm-param-pills">
      {pills.map((p, i) => (
        <span key={i} className="sm-param-pill">
          {p.swatch && <i className="sm-param-dot" style={{ background: p.swatch }} />}
          {p.label}
        </span>
      ))}
    </div>
  )
}

function SourceViewport({ image, auto, busy }) {
  function position(e) {
    const rect = e.currentTarget.getBoundingClientRect()
    return [
      (e.clientX - rect.left) * image.width / rect.width,
      (e.clientY - rect.top) * image.height / rect.height,
    ]
  }
  const region = auto.box || auto.settings.roi
  return (
    <div className={`sm-viewport${busy ? ' is-scanning' : ''}`}>
      <div
        className="sm-source-frame"
        onPointerDown={e => {
          if (busy || !e.isPrimary || e.button !== 0) return
          e.currentTarget.setPointerCapture(e.pointerId)
          auto.start(...position(e))
        }}
        onPointerMove={e => auto.move(...position(e))}
        onPointerUp={e => auto.move(...position(e), true)}
        onLostPointerCapture={auto.stop}
      >
        <img src={auto.displayURL} alt={image.filename} draggable={false} />
        {region && (
          <div
            className="sm-roi-box"
            style={{
              left: 100 * region[0] / image.width + '%',
              top: 100 * region[1] / image.height + '%',
              width: 100 * (region[2] - region[0]) / image.width + '%',
              height: 100 * (region[3] - region[1]) / image.height + '%',
            }}
          >
            <span className="sm-roi-tag">
              ROI {Math.round(region[2] - region[0])}×{Math.round(region[3] - region[1])} px
            </span>
          </div>
        )}
        {busy && <div className="sm-scan-beam" aria-hidden="true" />}
      </div>
    </div>
  )
}

export default function Smart({ image, setImage, project }) {
  const page = image?.pages[image.number]
  const report = page?.recommendation
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [copiedHex, setCopiedHex] = useState('')
  const [copiedDiag, setCopiedDiag] = useState(false)
  const [showHub, setShowHub] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [libraryItems, setLibraryItems] = useState([])
  const [hubQuery, setHubQuery] = useState('')
  const [hubStatus, setHubStatus] = useState('all')
  const [hubSort, setHubSort] = useState('recent')
  const [activeEngine, setActiveEngine] = useState('')
  const [dragOver, setDragOver] = useState(false)
  const [openingId, setOpeningId] = useState('')
  const pending = useRef(null)
  const pickerRef = useRef(null)
  const fileInputRef = useRef(null)
  const searchInputRef = useRef(null)
  const navigate = useNavigate()

  useEffect(() => {
    request('projects')
      .then(r => r.json())
      .then(list => { if (Array.isArray(list)) setLibraryItems(list) })
      .catch(() => {})
  }, [image?.url])

  useEffect(() => {
    if (!pickerOpen) return
    const onDown = e => { if (pickerRef.current && !pickerRef.current.contains(e.target)) setPickerOpen(false) }
    window.addEventListener('pointerdown', onDown)
    return () => window.removeEventListener('pointerdown', onDown)
  }, [pickerOpen])

  function save(changes) {
    if (changes.travel) return project.travel(changes.travel)
    setImage(old => old?.url !== image.url ? old : {
      ...old,
      pages: {
        ...old.pages,
        [image.number]: changePage(old.pages[image.number], changes),
      },
    })
  }

  const auto = useAutomatic(image, 'smart', page, save)
  useEffect(() => () => pending.current?.abort(), [])
  const best = report && (report.manual ? 'manual' : report.ranked[0].method)
  const bestEntry = report && report.ranked.find(item => item.method === best)

  async function analyze() {
    const controller = new AbortController()
    pending.current = controller
    setError('')
    setBusy(true)
    try {
      const data = await analyzeTargets(image, page, controller.signal)
      if (!controller.signal.aborted) {
        save({ recommendation: data, filters: { ...auto.settings, roi: data.roi } })
      }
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

  async function quickOpenProject(id) {
    if (openingId || !project?.open) return
    setOpeningId(id)
    setPickerOpen(false)
    setError('')
    try {
      await project.open(id, null, null)
      setShowHub(false)
    } catch (e) {
      setError(e.message)
    } finally {
      setOpeningId('')
    }
  }

  async function importDirectImage(file) {
    if (!file) return
    if (/\.(fgp|dig)$/i.test(file.name)) {
      try {
        setOpeningId('import')
        setError('')
        await project.open(null, file, null)
        setShowHub(false)
      } catch (e) { setError(e.message) }
      finally { setOpeningId('') }
      return
    }
    if (!/\.(png|jpe?g|bmp|tiff?|pdf)$/i.test(file.name)) {
      setError('Unsupported file. Drop a PNG, JPEG, BMP, TIFF, PDF, .fgp or .dig file.')
      return
    }
    if (image && project?.discard && !project.discard()) return
    try {
      setOpeningId('import')
      setError('')
      const source = await previewFile(file, 1)
      project?.setRecord?.(null)
      setImage({ ...source, pages: { 1: emptyPage() } })
      setShowHub(false)
    } catch (e) {
      setError(e.message)
    } finally {
      setOpeningId('')
    }
  }

  function copyColor(hex) {
    navigator.clipboard?.writeText(hex).catch(() => {})
    setCopiedHex(hex)
    setTimeout(() => setCopiedHex(''), 1200)
  }

  const isHub = !image || showHub

  return (
    <main
      className={`smart-page${dragOver ? ' is-drag-over' : ''}`}
      onDragOver={e => {
        if (!isHub) return
        e.preventDefault()
        if (!dragOver) setDragOver(true)
      }}
      onDragLeave={e => {
        if (e.currentTarget.contains(e.relatedTarget)) return
        setDragOver(false)
      }}
      onDrop={e => {
        if (!isHub) return
        e.preventDefault()
        setDragOver(false)
        const f = e.dataTransfer?.files?.[0]
        if (f) importDirectImage(f)
      }}
    >
      <input
        ref={fileInputRef}
        hidden
        type="file"
        accept=".png,.jpg,.jpeg,.bmp,.tif,.tiff,.pdf,.fgp,.dig"
        onChange={e => {
          const f = e.target.files?.[0]
          if (f) importDirectImage(f)
          e.target.value = ''
        }}
      />

      {dragOver && (
        <div className="sm-drop-overlay" aria-hidden="true">
          <div className="sm-drop-card">
            <Upload size={28} />
            <strong>Drop plot image to diagnose immediately</strong>
            <span>PNG · JPEG · BMP · TIFF · PDF · .fgp · .dig</span>
          </div>
        </div>
      )}

      {/* Clean Single-Row Workbench Header (Only shown inside active diagnostics, hidden on Hub!) */}
      {!isHub && (
      <header className="sm-header">
        <div className="sm-header-left">
          {image && !showHub && (
            <>
              <button
                type="button"
                className="sm-btn sm-btn-sm"
                onClick={() => setShowHub(true)}
                title="Back to Smart project picker"
              >
                <ArrowLeft size={14} />
                <span>Projects</span>
              </button>
              <div className="sm-picker-wrap" ref={pickerRef}>
                <button
                  type="button"
                  className={`sm-btn sm-btn-sm${pickerOpen ? ' is-open' : ''}`}
                  disabled={!!openingId}
                  onClick={() => setPickerOpen(o => !o)}
                  title="Switch project from Library"
                >
                  <FolderOpen size={13} />
                  <span className="sm-picker-name">{openingId ? 'Loading…' : (project?.record?.name || image.filename)}</span>
                  <ChevronDown size={13} />
                </button>
                {pickerOpen && (
                  <div className="sm-picker-menu" role="menu">
                    <div className="sm-picker-head">Switch from Library</div>
                    {libraryItems.length === 0 ? (
                      <div className="sm-picker-empty">No saved projects</div>
                    ) : libraryItems.map(item => (
                      <button
                        key={item.id}
                        type="button"
                        role="menuitem"
                        className={`sm-picker-item${item.id === project?.record?.id ? ' is-current' : ''}`}
                        onClick={() => quickOpenProject(item.id)}
                      >
                        <strong>{item.name}</strong>
                        <span>{item.curves ?? 0} curves · {item.points ?? 0} pts</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
          <span className="sm-head-sep" aria-hidden="true" />
          <h1>Smart Method Selection</h1>
        </div>
        <div className="sm-header-right">
          {page && !showHub && <WorkspaceHistory image={image} save={save} disabled={busy || auto.busy} />}
          <ProjectBar project={project} image={image} compact />
        </div>
      </header>
      )}

      {isHub ? (
        (() => {
          const needsCount = libraryItems.filter(p => (p.points || 0) <= 0).length
          const doneCount = libraryItems.length - needsCount
          const multiCount = libraryItems.filter(p => (p.curves || 0) >= 2).length
          const filtered = libraryItems
            .filter(p => {
              if (hubStatus === 'needs' && (p.points || 0) > 0) return false
              if (hubStatus === 'done' && (p.points || 0) <= 0) return false
              if (hubStatus === 'multi' && (p.curves || 0) < 2) return false
              if (hubQuery.trim() && !p.name.toLowerCase().includes(hubQuery.trim().toLowerCase())) return false
              return true
            })
            .sort((a, b) => {
              if (hubSort === 'curves') return (b.curves || 0) - (a.curves || 0)
              if (hubSort === 'points') return (b.points || 0) - (a.points || 0)
              if (hubSort === 'name') return a.name.localeCompare(b.name)
              return (b.modified || 0) - (a.modified || 0)
            })
          const engines = [
            { id: 'color', title: 'Color Trace', sub: 'RGB separation & tolerance', Icon: Palette },
            { id: 'segment', title: 'Segment Fill', sub: 'Continuous curve spans', Icon: Activity },
            { id: 'match', title: 'Point Match', sub: 'Discrete scatter markers', Icon: Crosshair },
            { id: 'contours', title: 'Contours', sub: 'Edge & boundary tracing', Icon: Layers },
          ]
          const guide = activeEngine ? ENGINE_GUIDES[activeEngine] : null
          return (
            <section className="sm-editorial-hub" aria-label="Smart Method Selection Start">
              {/* Floating Linear/Vercel-style Centered Editorial Masthead (Zero redundant top bar!) */}
              <div className="sm-hero-open">
                <span className="sm-open-pill">
                  <Sparkles size={12} /> Optical Diagnostics · 4 Extraction Engines
                </span>
                <h2>Find the best extraction pipeline, automatically.</h2>
                <p>
                  Select any plot below — or drop a new image anywhere — to profile noise, edge continuity,
                  and color separation before digitizing.
                </p>
                <div className="sm-open-actions">
                  {image && (
                    <button type="button" className="sm-btn sm-btn-primary" onClick={() => setShowHub(false)}>
                      <ArrowRight size={15} /> Resume “{project?.record?.name || image.filename}”
                    </button>
                  )}
                  <button
                    type="button"
                    className={`sm-btn${!image ? ' sm-btn-primary' : ''}`}
                    disabled={!!openingId}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Upload size={14} /> {openingId === 'import' ? 'Loading…' : 'Import New Plot'}
                  </button>
                  <Link to="/projects" className="sm-btn">
                    <FolderOpen size={14} /> Open Library
                  </Link>
                </div>
              </div>

              {/* 4 Interactive Capability Glass Tiles + Expandable Guide Strip */}
              <div className="sm-engines-wrap">
                <div className="sm-engines-row" role="group" aria-label="Extraction engines">
                  {engines.map(({ id, title, sub, Icon }) => {
                    const isOpen = activeEngine === id
                    return (
                      <button
                        key={id}
                        type="button"
                        className={`sm-engine-card${isOpen ? ' is-open' : ''}`}
                        style={{ '--e-tone': METHOD_META[id].accent }}
                        aria-expanded={isOpen}
                        onClick={() => setActiveEngine(cur => cur === id ? '' : id)}
                      >
                        <span className="sm-engine-icon"><Icon size={16} /></span>
                        <div className="sm-engine-text">
                          <strong>{title}</strong>
                          <span>{sub}</span>
                        </div>
                        <ChevronDown size={14} className="sm-engine-chev" />
                      </button>
                    )
                  })}
                </div>
                {guide && (
                  <div className="sm-engine-guide" style={{ '--e-tone': METHOD_META[activeEngine].accent }}>
                    <div className="sm-guide-col">
                      <span>Best for</span>
                      <strong>{guide.bestFor}</strong>
                    </div>
                    <div className="sm-guide-col">
                      <span>Core strength</span>
                      <strong>{guide.strength}</strong>
                    </div>
                    <div className="sm-guide-col">
                      <span>Pro tip</span>
                      <strong>{guide.tip}</strong>
                    </div>
                    <button type="button" className="sm-guide-close" aria-label="Close guide" onClick={() => setActiveEngine('')}>
                      <X size={14} />
                    </button>
                  </div>
                )}
              </div>

              {/* Raycast / Linear-Style Unified Glass Command Filter Bar */}
              <div className="sm-command-bar">
                <div className="sm-cmd-search">
                  <Search size={14} />
                  <input
                    ref={searchInputRef}
                    type="text"
                    placeholder="Filter plots by name…"
                    value={hubQuery}
                    onChange={e => setHubQuery(e.target.value)}
                  />
                  {hubQuery && (
                    <button type="button" className="sm-cmd-clear" aria-label="Clear search" onClick={() => setHubQuery('')}>
                      <X size={12} />
                    </button>
                  )}
                  <span className="sm-cmd-count">{filtered.length}/{libraryItems.length}</span>
                </div>

                <div className="sm-cmd-segments" role="group" aria-label="Filter by status">
                  {[
                    ['all', 'All', libraryItems.length],
                    ['needs', 'Needs Tracing', needsCount],
                    ['done', 'Digitized', doneCount],
                    ['multi', 'Multi-Curve', multiCount],
                  ].map(([id, label, count]) => (
                    <button
                      key={id}
                      type="button"
                      className={`sm-cmd-seg${hubStatus === id ? ' is-active' : ''}`}
                      onClick={() => setHubStatus(id)}
                    >
                      <span>{label}</span>
                      <em>{count}</em>
                    </button>
                  ))}
                </div>

                <div className="sm-cmd-sort">
                  <SlidersHorizontal size={13} />
                  <select value={hubSort} onChange={e => setHubSort(e.target.value)} aria-label="Sort plots">
                    <option value="recent">Newest first</option>
                    <option value="curves">Most curves</option>
                    <option value="points">Most points</option>
                    <option value="name">Name A–Z</option>
                  </select>
                </div>
              </div>

              {error && <p className="sm-alert" role="alert"><AlertTriangle size={14} /> {error}</p>}

              {filtered.length === 0 ? (
                <div className="sm-empty-filter">
                  <p>No plots match your current filter.</p>
                  <button type="button" className="sm-btn sm-btn-sm" onClick={() => { setHubQuery(''); setHubStatus('all') }}>
                    Reset filters
                  </button>
                </div>
              ) : (
                <div className="sm-showcase-grid">
                  {filtered.map((item, idx) => {
                    const ready = (item.points || 0) > 0
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className="sm-showcase-card"
                        style={{ animationDelay: `${Math.min(idx, 8) * 32}ms` }}
                        disabled={!!openingId}
                        onClick={() => quickOpenProject(item.id)}
                      >
                        <div className="sm-showcase-media">
                          <img src={`/api/projects/${item.id}/thumbnail`} alt={item.name} loading="lazy" />
                          <span className="sm-showcase-cta">
                            <ScanSearch size={13} />
                            {openingId === item.id ? 'Loading…' : 'Analyze Plot'}
                          </span>
                        </div>
                        <div className="sm-showcase-foot">
                          <div className="sm-showcase-meta">
                            <strong>{item.name}</strong>
                            <span>{item.curves ?? 0} curve{item.curves === 1 ? '' : 's'} · {item.points ?? 0} pts</span>
                          </div>
                          <div className="sm-showcase-signals">
                            {item.colors?.length > 0 && (
                              <span className="sm-card-swatches" aria-hidden="true">
                                {item.colors.slice(0, 3).map((c, ci) => <i key={ci} style={{ background: c }} />)}
                              </span>
                            )}
                            {item.calibrated && <span className="sm-cal-tag">Cal</span>}
                            <span className={`sm-showcase-dot${ready ? ' is-ready' : ''}`} title={ready ? 'Digitized' : 'Needs tracing'} />
                          </div>
                        </div>
                      </button>
                    )
                  })}
                </div>
              )}
            </section>
          )
        })()
      ) : (
        <div className="sm-workbench">
          {/* Left Stage: Optical ROI Viewport + Telemetry Measurements */}
          <section className="sm-panel sm-optical-panel">
            <div className="sm-panel-bar">
              <div className="sm-panel-bar-left">
                <button
                  type="button"
                  className="sm-btn sm-btn-primary"
                  disabled={busy}
                  onClick={analyze}
                >
                  <ScanSearch size={15} />
                  <span>{busy ? 'Analyzing Features…' : 'Analyze Image'}</span>
                </button>
                <button
                  type="button"
                  className="sm-btn sm-btn-sm"
                  disabled={busy}
                  title="Target the central 80% plot area to exclude titles & outer axis labels"
                  onClick={() => auto.change({
                    roi: [
                      Math.round(image.width * 0.1),
                      Math.round(image.height * 0.1),
                      Math.round(image.width * 0.9),
                      Math.round(image.height * 0.9),
                    ],
                    reference: null,
                    seed: null,
                  })}
                >
                  <Crosshair size={13} />
                  <span>Plot Area</span>
                </button>
                <button
                  type="button"
                  className="sm-btn sm-btn-sm"
                  disabled={busy || !auto.settings.roi}
                  onClick={() => auto.change({ roi: null, reference: null, seed: null })}
                >
                  <Maximize2 size={13} />
                  <span>Full image</span>
                </button>
              </div>
              <span className="sm-hint-chip">
                {auto.settings.roi ? 'ROI active · Drag to adjust' : 'Drag on image to isolate ROI'}
              </span>
            </div>

            <SourceViewport image={image} auto={auto} busy={busy} />

            {(error || auto.error) && (
              <p className="sm-alert" role="alert">
                <AlertTriangle size={14} /> {error || auto.error}
              </p>
            )}
            {busy && (
              <p className="sm-status" role="status">
                <Activity size={14} className="sm-pulse" /> Measuring image noise, edges, continuity and color clusters…
              </p>
            )}

            {report && (() => {
              const entries = Object.entries(report.metrics)
              const primaryKeys = new Set(['Contrast', 'Noise', 'Continuity', 'Color separation'])
              const primary = entries.filter(([k]) => primaryKeys.has(k))
              const rest = entries.filter(([k]) => !primaryKeys.has(k))
              return (
                <div className="sm-telemetry-section">
                  <div className="sm-subhead">
                    <h2><Activity size={14} /> Key Optical Signals</h2>
                    <div className="sm-subhead-right">
                      {report.colors?.length > 0 && (
                        <div className="sm-inline-swatches" title="Detected target colors — click to copy">
                          {report.colors.slice(0, 5).map(c => (
                            <button
                              key={c}
                              type="button"
                              className="sm-mini-dot"
                              style={{ background: c }}
                              title={copiedHex === c ? `Copied ${c}` : `Copy ${c}`}
                              onClick={() => copyColor(c)}
                            />
                          ))}
                        </div>
                      )}
                      <span>{image.width} × {image.height} px · Page {image.number}</span>
                    </div>
                  </div>
                  <div className="sm-metrics-grid sm-metrics-key">
                    {(primary.length ? primary : entries.slice(0, 4)).map(([label, value]) => {
                      const isPct = PERCENT_METRICS.has(label)
                      const grade = signalGrade(label, value)
                      return (
                        <div className="sm-metric-card" key={label}>
                          <div className="sm-metric-top">
                            <span>{label}</span>
                            <div className="sm-metric-val-group">
                              {grade.tag && <em className={`sm-grade-tag is-${grade.tone}`}>{grade.tag}</em>}
                              <strong>{value}{isPct ? '%' : ''}</strong>
                            </div>
                          </div>
                          <div className="sm-metric-track" aria-hidden="true">
                            <div className={`sm-metric-fill is-${grade.tone}`} style={{ width: `${grade.pct}%` }} />
                          </div>
                        </div>
                      )
                    })}
                  </div>

                  <details className="sm-more-metrics">
                    <summary>All {entries.length} measurements &amp; detected colors</summary>
                    <div className="sm-metrics-grid">
                      {rest.map(([label, value]) => {
                        const isPct = PERCENT_METRICS.has(label)
                        return (
                          <div className="sm-metric-card" key={label}>
                            <div className="sm-metric-top">
                              <span>{label}</span>
                              <strong>{value}{isPct ? '%' : ''}</strong>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                    <div className="sm-palette-bar">
                      <div className="sm-palette-group">
                        <span className="sm-palette-label"><Palette size={13} /> Background</span>
                        <button type="button" className="sm-swatch-chip" onClick={() => copyColor(report.background)} title="Click to copy hex">
                          <i style={{ background: report.background }} />
                          <code>{report.background}</code>
                          {copiedHex === report.background ? <Check size={11} /> : <Copy size={11} />}
                        </button>
                      </div>
                      <div className="sm-palette-group">
                        <span className="sm-palette-label">Targets</span>
                        {!report.colors.length ? (
                          <span className="sm-muted-inline">No distinct color clusters</span>
                        ) : (
                          <div className="sm-swatch-list">
                            {report.colors.map(c => (
                              <button type="button" key={c} className="sm-swatch-chip" onClick={() => copyColor(c)} title={`Copy ${c}`}>
                                <i style={{ background: c }} />
                                <code>{c}</code>
                                {copiedHex === c && <Check size={11} />}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </details>
                </div>
              )
            })()}
          </section>

          {/* Right Stage: Ranked Method Scorecard */}
          <section className="sm-panel sm-ranking-panel">
            <div className="sm-subhead">
              <h2><SlidersHorizontal size={14} /> Method Suitability Ranking</h2>
              {report ? (
                <button
                  type="button"
                  className="sm-btn sm-btn-sm"
                  onClick={() => {
                    navigator.clipboard?.writeText(JSON.stringify(report, null, 2)).catch(() => {})
                    setCopiedDiag(true)
                    setTimeout(() => setCopiedDiag(false), 1400)
                  }}
                  title="Copy full optical diagnostics JSON for lab notes"
                >
                  {copiedDiag ? <Check size={12} /> : <Copy size={12} />}
                  <span>{copiedDiag ? 'Copied JSON' : 'Copy JSON'}</span>
                </button>
              ) : (
                <span>Rule-based 0–100 score</span>
              )}
            </div>
            <p className="sm-disclaimer">
              Deterministic heuristic scores comparing four extraction strategies. Preview results in Studio before committing points.
            </p>

            {!report ? (
              <div className="sm-awaiting">
                <div className="sm-awaiting-orb" aria-hidden="true">
                  <Sparkles size={24} />
                </div>
                <h3>Ready to evaluate</h3>
                <p>Click <strong>Analyze Image</strong> (or drag a region of interest first) to score all four extraction methods and auto-tune their parameters.</p>
                <div className="sm-method-preview-chips">
                  {['color', 'segment', 'match', 'contours'].map(k => (
                    <span key={k} className="sm-preview-chip" style={{ '--m-accent': METHOD_META[k].accent }}>
                      <i /> {METHOD_META[k].short}
                    </span>
                  ))}
                </div>
              </div>
            ) : (
              <>
                {/* Unified #1 Recommendation Hero Card (No duplicate #1 card below!) */}
                <div className="sm-recommend-hero">
                  <div className="sm-rec-top-row">
                    <ScoreRing score={bestEntry ? bestEntry.score : 100} size={62} />
                    <div className="sm-recommend-info">
                      <span className="sm-rec-badge">
                        <CheckCircle2 size={12} /> #1 Recommended Strategy
                        {report.ranked?.length >= 2 && !report.manual && (
                          <> · +{Math.max(0, report.ranked[0].score - report.ranked[1].score)} pts lead</>
                        )}
                      </span>
                      <h3>{METHOD_META[best]?.name || best}</h3>
                      <p>{report.manual || bestEntry?.reason || METHOD_META[best]?.desc}</p>
                    </div>
                    <button
                      type="button"
                      className="sm-btn sm-btn-primary sm-apply-hero"
                      disabled={busy}
                      onClick={() => apply(best)}
                    >
                      <span>Apply in Studio</span>
                      <ArrowRight size={15} />
                    </button>
                  </div>
                  {bestEntry && (
                    <div className="sm-rec-details">
                      <ParameterPills settings={bestEntry.settings} />
                      {!!bestEntry.requires?.length && (
                        <div className="sm-requires-note">
                          <Layers size={12} /> Select in Studio: {bestEntry.requires.join(', ')}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Alternative Methods (#2–#4) — Zero duplication, all 4 fit cleanly! */}
                {report.ranked.filter(item => item.method !== best).length > 0 && (
                  <div className="sm-alt-heading">
                    <span>Alternative Methods</span>
                    <em>{report.ranked.filter(item => item.method !== best).length} other options</em>
                  </div>
                )}
                <div className="sm-rank-list">
                  {report.ranked
                    .map((item, idx) => ({ item, rankNum: idx + 1 }))
                    .filter(({ item }) => item.method !== best)
                    .map(({ item, rankNum }) => {
                      const meta = METHOD_META[item.method] || { name: item.method, accent: '#6366f1' }
                      const tone = scoreTone(item.score)
                      return (
                        <article
                          key={item.method}
                          className="sm-rank-card"
                          style={{ '--m-accent': meta.accent }}
                        >
                          <div className="sm-rank-head">
                            <span className={`sm-score-pill is-${tone}`}>
                              {item.score}<span>/100</span>
                            </span>
                            <div className="sm-rank-title-wrap">
                              <strong>#{rankNum} · {meta.name}</strong>
                              <div className="sm-score-bar" aria-hidden="true">
                                <div className={`sm-score-bar-fill is-${tone}`} style={{ width: `${item.score}%` }} />
                              </div>
                            </div>
                            <button
                              type="button"
                              className="sm-btn sm-btn-sm"
                              disabled={busy}
                              onClick={() => apply(item.method)}
                              aria-label={'Use ' + meta.name}
                            >
                              Use <ArrowRight size={12} />
                            </button>
                          </div>
                          <p className="sm-rank-reason">{item.reason}</p>
                          <ParameterPills settings={item.settings} />
                          {!!item.requires.length && (
                            <div className="sm-requires-note">
                              <Layers size={12} /> Select in Studio: {item.requires.join(', ')}
                            </div>
                          )}
                        </article>
                      )
                    })}
                </div>

                {report.applied && (
                  <div className="sm-applied-footer">
                    <CheckCircle2 size={13} /> Last applied method: <strong>{METHOD_META[report.applied]?.name || report.applied}</strong>
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      )}
    </main>
  )
}
