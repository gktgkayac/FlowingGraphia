import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  BookOpen, Check, Compass, Copy, Download, FileOutput, HardDriveDownload,
  Keyboard, Monitor, Palette, PenTool, RotateCcw, Save, Search, Share2, SlidersHorizontal, Trash2, Upload, X,
} from 'lucide-react'
import ReturnToDashboard from '../components/ReturnToDashboard'
import { request } from './Projects'
import './preferences.css'

const defaults = {
  presets: [], threshold: 180, tolerance: 45, spacing: 8, minimum: 8, similarity: .85,
  marker: 'circle', size: 10, format: 'csv', precision: 10, headers: true,
  visible: false, color: '#8976c2', x: 1, y: 1,
  // Extended Engauge-parity defaults
  curveColor: '#5b48a2', curveStroke: 2, curvePattern: 'solid', curveKind: 'function',
  coordMode: 'cartesian', scaleX: 'linear', scaleY: 'linear', angleUnit: 'deg', clockwise: false,
  checkerColor: '#d97706', checkerWidth: 2,
  snapTolerance: 8, defaultBackground: 'original', canvasSurface: 'grid', zoomStep: 1.2,
  delimiter: ',', sampling: 'original', interpolation: 'linear',
  headerUnits: false, combined: false, extrapolate: false, missing: 'NaN',
  uiDensity: 'default', reduceMotion: false, reportTheme: 'editorial',
}
const key = 'flowing.preferences'
const themeKey = 'flowing.settings.theme'
const autoSaveKey = 'flowing.settings.autosave'
const customProfilesKey = 'flowing.customProfiles.v1'

function loadCustomProfiles() {
  try {
    const raw = JSON.parse(localStorage.getItem(customProfilesKey))
    return Array.isArray(raw) ? raw : []
  } catch {
    return []
  }
}

function estimateSamplingAccuracy(spacingPx) {
  // Analytic test curve y(u) = 50 + 35*sin(1.85*pi*u) over a 450px-wide plot
  const widthPx = 450
  const n = Math.max(3, Math.min(450, Math.round(widthPx / Math.max(1, spacingPx)) + 1))
  const fn = u => 50 + 35 * Math.sin(u * Math.PI * 1.85)
  const xs = Array.from({ length: n }, (_, i) => i / (n - 1))
  const ys = xs.map(fn)
  let maxErr = 0
  let sumSq = 0
  const evalN = 200
  for (let i = 0; i <= evalN; i++) {
    const u = i / evalN
    const trueY = fn(u)
    const seg = Math.min(n - 2, Math.floor(u * (n - 1)))
    const t = (u - xs[seg]) / (xs[seg + 1] - xs[seg] || 1)
    const interpY = ys[seg] + (ys[seg + 1] - ys[seg]) * t
    const err = Math.abs(trueY - interpY)
    if (err > maxErr) maxErr = err
    sumSq += err * err
  }
  const rmse = Math.sqrt(sumSq / (evalN + 1))
  const maxPct = (maxErr / 70) * 100
  return { points: n, maxPct, rmse }
}

function formatRoundingError(precision) {
  const p = Math.max(1, Math.min(17, precision || 10))
  const rel = 0.5 * Math.pow(10, 1 - p)
  return rel >= 0.001 ? `±${(rel * 100).toFixed(3)}%` : `±${rel.toExponential(0)}`
}

const THEMES = [
  { id: 'light', group: 'Day', name: 'Porcelain', swatches: ['#f6f6f3', '#ffffff', '#4c3b99'] },
  { id: 'sage', group: 'Day', name: 'Paper Sage', swatches: ['#f3f5f1', '#fcfdf9', '#2c6e49'] },
  { id: 'obsidian', group: 'Night', name: 'Obsidian', swatches: ['#0e1017', '#151823', '#8b7cf6'] },
  { id: 'forest', group: 'Night', name: 'Midnight Forest', swatches: ['#0b1310', '#111d18', '#34d399'] },
  { id: 'espresso', group: 'Night', name: 'Warm Espresso', swatches: ['#15110e', '#1f1915', '#e09f5a'] },
  { id: 'amoled', group: 'Night', name: 'AMOLED Pitch', swatches: ['#000000', '#0a0a0d', '#38bdf8'] },
]

function encodeShareCode(values) {
  // Include only modified fields (plus presets if any) so the share code stays compact
  const compact = {}
  Object.keys(defaults).forEach(k => {
    if (k === 'presets') {
      if (values.presets?.length) compact.presets = values.presets
    } else if (values[k] !== defaults[k]) {
      compact[k] = values[k]
    }
  })
  const json = JSON.stringify(compact)
  const bytes = new TextEncoder().encode(json)
  let bin = ''
  bytes.forEach(b => { bin += String.fromCharCode(b) })
  const b64 = btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  return 'FG1-' + b64
}

function sanitizePreferences(raw) {
  const next = { ...defaults }
  const isHex = v => typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v)
  const clamp = (v, min, max, int = false) => {
    if (typeof v !== 'number' || !Number.isFinite(v)) return null
    const c = Math.max(min, Math.min(max, v))
    return int ? Math.round(c) : c
  }
  const pick = (v, list) => (list.includes(v) ? v : null)

  const numRules = [
    ['threshold', 0, 255, true],
    ['tolerance', 0, 442, true],
    ['spacing', 1, 100, true],
    ['minimum', 1, 500, true],
    ['similarity', 0.1, 1, false],
    ['size', 4, 20, true],
    ['precision', 1, 17, true],
    ['x', 1e-9, 1e15, false],
    ['y', 1e-9, 1e15, false],
    ['curveStroke', 1, 8, true],
    ['checkerWidth', 1, 6, true],
    ['snapTolerance', 2, 24, true],
    ['zoomStep', 1.05, 1.6, false],
  ]
  numRules.forEach(([k, min, max, isInt]) => {
    const val = clamp(raw[k], min, max, isInt)
    if (val !== null) next[k] = val
  })

  const enumRules = [
    ['marker', MARKER_SHAPES],
    ['format', EXPORT_FORMATS],
    ['curvePattern', ['solid', 'dashed', 'dotted', 'dashdot']],
    ['curveKind', ['function', 'relation']],
    ['coordMode', ['cartesian', 'floating', 'polar', 'bar']],
    ['scaleX', ['linear', 'log', 'date', 'dms']],
    ['scaleY', ['linear', 'log', 'date', 'dms']],
    ['angleUnit', ['deg', 'rad']],
    ['defaultBackground', ['original', 'filtered', 'hidden']],
    ['canvasSurface', ['grid', 'light', 'dark']],
    ['delimiter', [',', ';', '\t', ' ']],
    ['sampling', ['original', 'union', 'grid', 'interval']],
    ['interpolation', ['linear', 'cubic']],
    ['missing', ['NaN', '', 'null', 'NA']],
    ['uiDensity', ['compact', 'default', 'comfortable']],
    ['reportTheme', ['editorial', 'monochrome', 'technical']],
  ]
  enumRules.forEach(([k, allowed]) => {
    const val = pick(raw[k], allowed)
    if (val !== null) next[k] = val
  })

  ;['headers', 'visible', 'clockwise', 'headerUnits', 'combined', 'extrapolate', 'reduceMotion'].forEach(k => {
    if (typeof raw[k] === 'boolean') next[k] = raw[k]
  })
  ;['color', 'curveColor', 'checkerColor'].forEach(k => {
    if (isHex(raw[k])) next[k] = raw[k]
  })
  if (Array.isArray(raw.presets)) {
    next.presets = raw.presets.slice(0, 40)
  }
  return next
}

function decodeShareCode(code) {
  const clean = code.trim()
  if (!clean.startsWith('FG1-')) throw new Error('Invalid code. Share codes must start with FG1-.')
  let b64 = clean.slice(4).replace(/-/g, '+').replace(/_/g, '/')
  while (b64.length % 4) b64 += '='
  let parsed
  try {
    const bin = atob(b64)
    const bytes = Uint8Array.from(bin, c => c.charCodeAt(0))
    parsed = JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    throw new Error('Could not decode share code. Make sure the full FG1- code was copied.')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Share code payload is not valid settings data.')
  }
  return sanitizePreferences(parsed)
}
const steps = [
  ['Import', '/studio', 'Choose an image or PDF, paste it, or drop it into Studio.'],
  ['Calibrate', '/studio', 'Choose Calibration. Detect Cartesian axes or click known ticks, enter values and check the axes.'],
  ['Digitize', '/studio', 'Create a curve in Manual Digitization or preview Automatic Extraction before applying.'],
  ['Analyze', '/data', 'Inspect the data, compare two curves or analyze candidate models.'],
  ['Export', '/exports', 'Choose curves and sampling, then preview before downloading or copying.'],
]

const EXTRACTION_PROFILES = [
  {
    id: 'clean',
    name: 'Clean Digital Plot',
    desc: 'Sharp PDFs & vector exports — tight color match',
    patch: { threshold: 190, tolerance: 28, spacing: 6, minimum: 6, similarity: 0.9 },
  },
  {
    id: 'noisy',
    name: 'Noisy Scanned Paper',
    desc: 'Aged scans & faint ink — forgiving tolerance',
    patch: { threshold: 155, tolerance: 68, spacing: 10, minimum: 14, similarity: 0.76 },
  },
  {
    id: 'lab',
    name: 'High-Precision Lab',
    desc: 'Dense sampling for curve fitting & residuals',
    patch: { threshold: 180, tolerance: 40, spacing: 4, minimum: 5, similarity: 0.92 },
  },
]

const MARKER_SHAPES = ['circle', 'square', 'diamond', 'triangle', 'cross', 'plus']
const LINE_PATTERNS = [
  { id: 'solid', label: 'Solid', dash: undefined },
  { id: 'dashed', label: 'Dashed', dash: '8 5' },
  { id: 'dotted', label: 'Dotted', dash: '2 5' },
  { id: 'dashdot', label: 'Dash-dot', dash: '8 3 2 3' },
]
const COORD_MODES = [
  { id: 'cartesian', label: 'Cartesian' },
  { id: 'floating', label: 'Floating' },
  { id: 'polar', label: 'Polar' },
  { id: 'bar', label: 'Scale bar' },
]
const AXIS_SCALES = [
  { id: 'linear', label: 'Linear' },
  { id: 'log', label: 'Log' },
  { id: 'date', label: 'Date' },
  { id: 'dms', label: 'DMS' },
]
const EXPORT_FORMATS = ['csv', 'tsv', 'txt', 'json', 'gnuplot']
const DELIMITERS = [
  { id: ',', label: 'Comma (,)' },
  { id: ';', label: 'Semicolon (;)' },
  { id: '\t', label: 'Tab' },
  { id: ' ', label: 'Space' },
]
const SAMPLING_MODES = [
  { id: 'original', label: 'Original' },
  { id: 'union', label: 'Shared X' },
  { id: 'grid', label: 'Grid' },
  { id: 'interval', label: 'Interval' },
]
const MISSING_TOKENS = [
  { id: 'NaN', label: 'NaN' },
  { id: '', label: 'Blank' },
  { id: 'null', label: 'null' },
  { id: 'NA', label: 'NA' },
]

const GUIDE_TOPICS = [
  { title: 'Projects', to: '/projects', text: 'Save locally, export .fgp for a complete portable copy, or import a compatible .dig. Replacing a source requires identical framing and page order.' },
  { title: 'Digitization Studio', to: '/studio', text: 'Select Calibration. Check detected references or click three known XY locations. Enter matching units for measurements. Shift-drag pans.' },
  { title: 'Layers & guides', text: 'Place a guide, move it in Pan mode or change its angle. Snapping uses the closest visible line. Choose distance, angle or area and click vertices.' },
  { title: 'Manual Digitization', text: 'New Curve adds a layer. Click to add points and drag to correct them. Save style stores a named preset. Ctrl+Z and Ctrl+Y follow project edits.' },
  { title: 'Smart Method Selection', to: '/smart', text: 'Review suggestions, pick a color, segment or reference marker, preview and then apply. Use a smaller region to exclude labels.' },
  { title: 'Data Explorer', to: '/data', text: 'Choose an Analysis Type. Check duplicate X values before fitting. Compare only curves sharing calibration and units.' },
  { title: 'Export', to: '/exports', text: 'Choose curves, sample locations and precision. Preview before copying, dragging text or downloading. Extrapolation can distort endpoints.' },
  { title: 'Reports', to: '/reports', text: 'Select sections and source curves. Run scientific analyses first and include both curves in comparisons. Generate a fresh preview after edits.' },
]

const SHORTCUT_GROUPS = [
  {
    title: 'General & History',
    items: [
      { keys: ['Ctrl', 'Z'], desc: 'Undo last project edit (Studio, Smart, Explorer)' },
      { keys: ['Ctrl', 'Y'], desc: 'Redo last undone edit (or Ctrl+Shift+Z)' },
      { keys: ['Ctrl', 'V'], desc: 'Paste graph image directly from clipboard' },
      { keys: ['Esc'], desc: 'Close open popovers or cancel active menu' },
    ],
  },
  {
    title: 'Canvas & Navigation',
    items: [
      { keys: ['Scroll'], desc: 'Zoom in / out centered on cursor' },
      { keys: ['Drag'], desc: 'Pan around the graph in Pan mode' },
      { keys: ['Shift', 'Drag'], desc: 'Temporarily pan while calibrating or digitizing' },
    ],
  },
  {
    title: 'Calibration & Digitization',
    items: [
      { keys: ['Click'], desc: 'Place axis reference, guide, measurement or curve point' },
      { keys: ['Drag point'], desc: 'Reposition an existing reference or digitized point' },
      { keys: ['Ctrl', 'Click'], desc: 'Select multiple digitized points in Manual mode' },
    ],
  },
]

const TABS = [
  { id: 'extraction', label: 'Extraction', Icon: SlidersHorizontal, keys: ['threshold', 'tolerance', 'spacing', 'minimum', 'similarity'], keywords: 'threshold tolerance spacing minimum similarity grayscale color point match profile' },
  { id: 'curves', label: 'Curve & Markers', Icon: PenTool, keys: ['marker', 'size', 'curveColor', 'curveStroke', 'curvePattern', 'curveKind'], keywords: 'marker shape circle square diamond triangle cross plus size diameter stroke width dashed dotted solid function relation color preset' },
  { id: 'coordinates', label: 'Coordinates & Axes', Icon: Compass, keys: ['coordMode', 'scaleX', 'scaleY', 'angleUnit', 'clockwise', 'checkerColor', 'checkerWidth', 'visible', 'color', 'x', 'y'], keywords: 'cartesian floating polar scale bar linear log date dms degree radian clockwise axes checker grid color visible step' },
  { id: 'canvas', label: 'Canvas & Interaction', Icon: Monitor, keys: ['snapTolerance', 'zoomStep', 'canvasSurface', 'defaultBackground', 'uiDensity', 'reduceMotion'], keywords: 'snap tolerance zoom sensitivity wheel canvas background surface dark light grid original filtered hidden density compact comfortable reduce motion accessibility' },
  { id: 'exports', label: 'Export', Icon: FileOutput, keys: ['format', 'delimiter', 'headers', 'headerUnits', 'precision', 'sampling', 'interpolation', 'combined', 'extrapolate', 'missing'], keywords: 'export format csv tsv txt json gnuplot header precision significant digits delimiter semicolon comma sampling interpolation extrapolate missing' },
  { id: 'shortcuts', label: 'Shortcuts', Icon: Keyboard, keys: [], keywords: 'keyboard shortcuts hotkeys ctrl z y v shift drag scroll zoom esc' },
  { id: 'backup', label: 'Backup & Reset', Icon: HardDriveDownload, keys: [], keywords: 'save load import json backup reset defaults share code profile' },
  { id: 'guide', label: 'Guide', Icon: BookOpen, keys: [], keywords: 'help guide workflow tutorial studio calibration smart explorer reports' },
]

function read(name, fallback) {
  try { return JSON.parse(localStorage.getItem(name)) ?? fallback } catch { return fallback }
}
export function preferences() { return { ...defaults, ...read(key, {}) } }
export function savePreset(name, curve) {
  const current = preferences()
  const presets = current.presets.filter(p => p.name !== name)
  if (name.length > 40 || presets.length >= 40) throw new Error('Use at most 40 presets and 40 characters per name.')
  const { marker, color, size, stroke, lines, markers, dashed, pattern } = curve
  presets.push({ name, marker, color, size, stroke, lines, markers, dashed, pattern })
  localStorage.setItem(key, JSON.stringify({ ...current, presets }))
  return presets
}

export function gridDefaults() {
  const { x, y, color, visible } = preferences()
  return { x, y, color, visible, checker: false }
}

export function Tutorial({ restart = false }) {
  const [open, show] = useState(!restart && !read('flowing.skip', false))
  const [done, setDone] = useState(read('flowing.done', []))
  function close() { localStorage.setItem('flowing.skip', 'true'); show(false) }
  function check(values) { localStorage.setItem('flowing.done', JSON.stringify(values)); setDone(values) }
  if (!open) return <button type="button" className="tour-link" onClick={() => {
    if (restart || done.length === steps.length) check([])
    localStorage.removeItem('flowing.skip')
    show(true)
  }}>{restart ? 'Restart tutorial' : 'Workflow checklist'}</button>
  const next = steps.findIndex((_, i) => !done.includes(i))
  return <div className="tour" role="region" aria-label="First-use tutorial">
    <b>{next < 0 ? 'Workflow complete' : steps[next][2]}</b>
    <div className="actions">{steps.map(([title, path], i) => <label key={title}>
      <input type="checkbox" checked={done.includes(i)} onChange={e =>
        check(e.target.checked ? [...done, i] : done.filter(n => n !== i))} />
      <Link to={path} state={{ tool: ['pan', 'calibration', 'manual'][i] }}>{title}</Link>
    </label>)}<button type="button" onClick={close}>{next < 0 ? 'Finish' : 'Skip tutorial'}</button></div>
  </div>
}

function NumberSetting({ id, value, min, max, step, change }) {
  const [draft, setDraft] = useState(null)
  return (
    <input
      id={id}
      className="setting-num"
      type="number"
      min={min}
      max={max}
      step={step}
      value={draft ?? value}
      onChange={e => {
        const input = e.target
        setDraft(input.value)
        if (input.value && input.validity.valid) change(input.valueAsNumber)
      }}
      onBlur={() => setDraft(null)}
    />
  )
}

function TickSlider({ min, max, step = 1, value, onChange, label }) {
  return (
    <div className="tick-slider-wrap">
      <input
        className="tick-slider"
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        onChange={e => onChange(e.target.valueAsNumber)}
      />
      <div className="tick-marks" aria-hidden="true">
        {Array.from({ length: 9 }, (_, i) => <span key={i} />)}
      </div>
    </div>
  )
}

function Toggle({ checked, onChange, label }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className="toggle-switch"
      onClick={() => onChange(!checked)}
    >
      <span className="toggle-thumb" />
    </button>
  )
}

function PillGroup({ options, value, onChange, label }) {
  return (
    <div className="format-pills" role="radiogroup" aria-label={label}>
      {options.map(opt => {
        const id = typeof opt === 'string' ? opt : opt.id
        const text = typeof opt === 'string' ? opt : opt.label
        return (
          <button
            key={String(id)}
            type="button"
            role="radio"
            aria-checked={value === id}
            className={`format-pill${value === id ? ' is-active' : ''}`}
            onClick={() => onChange(id)}
          >
            {text}
          </button>
        )
      })}
    </div>
  )
}

function SettingRow({ label, htmlFor, desc, modified, onReset, full = false, children }) {
  return (
    <div className={`setting-row${full ? ' is-full' : ''}`}>
      <div className="setting-info">
        <div className="setting-label-line">
          {htmlFor ? <label htmlFor={htmlFor}>{label}</label> : <strong>{label}</strong>}
          {modified && (
            <>
              <span className="mod-dot" title="Modified from default" aria-hidden="true" />
              <button type="button" className="row-reset-btn" title={`Reset ${label} to default`} aria-label={`Reset ${label}`} onClick={onReset}>
                <RotateCcw size={12} />
              </button>
            </>
          )}
        </div>
        {desc && <small>{desc}</small>}
      </div>
      <div className="setting-control">{children}</div>
    </div>
  )
}

function MarkerGlyph({ shape, size = 12, color = 'currentColor' }) {
  const half = size / 2
  if (shape === 'circle') return <circle cx="0" cy="0" r={half} fill={color} stroke="#ffffff" strokeWidth="1.4" />
  if (shape === 'square') return <rect x={-half} y={-half} width={size} height={size} rx="1.5" fill={color} stroke="#ffffff" strokeWidth="1.4" />
  if (shape === 'diamond') return <polygon points={`0,${-half} ${half},0 0,${half} ${-half},0`} fill={color} stroke="#ffffff" strokeWidth="1.4" />
  if (shape === 'triangle') return <polygon points={`0,${-half} ${half},${half} ${-half},${half}`} fill={color} stroke="#ffffff" strokeWidth="1.4" />
  if (shape === 'plus') return <path d={`M0 ${-half}V${half}M${-half} 0H${half}`} stroke={color} strokeWidth="2.4" strokeLinecap="round" />
  return <path d={`M${-half * 0.8} ${-half * 0.8}L${half * 0.8} ${half * 0.8}M${half * 0.8} ${-half * 0.8}L${-half * 0.8} ${half * 0.8}`} stroke={color} strokeWidth="2.4" strokeLinecap="round" />
}

function buildExportPreview(values) {
  const sample = [
    [0, 12.0],
    [2.5, 16.0123456789],
    [5.0, null],
    [7.5, 24.0019283746],
  ]
  const fmt = n => n == null ? values.missing : Number(n.toPrecision(Math.max(1, Math.min(17, values.precision || 10)))).toString()
  if (values.format === 'json') {
    return JSON.stringify({
      columns: values.headerUnits ? ['t (s)', 'V (mV)'] : ['x', 'y'],
      sampling: values.sampling,
      points: sample.slice(0, 3).map(([x, y]) => [Number(fmt(x)), y == null ? null : Number(fmt(y))]),
    }, null, 2)
  }
  const sep = values.format === 'tsv' ? '\t' : values.format === 'csv' ? (values.delimiter || ',') : '  '
  const lines = []
  if (values.headers) {
    const h = values.headerUnits ? `t (s)${sep}V (mV)` : `x${sep}y`
    lines.push(values.format === 'gnuplot' ? `# ${h}` : h)
  }
  sample.forEach(([x, y]) => lines.push(`${fmt(x)}${sep}${fmt(y)}`))
  return lines.join('\n')
}

function HeroStage({ tab, values }) {
  const [probe, setProbe] = useState({ x: 260, y: 92, snapped: true })
  const [copied, setCopied] = useState(false)
  const [sampleProjects, setSampleProjects] = useState([])
  const [selectedProjId, setSelectedProjId] = useState('sinusoid')
  const [waveTick, setWaveTick] = useState({ phase: 0, amp: 0, mx: 260 })
  const waveState = useRef({ hovering: false, amp: 0, phase: 0, mx: 260, raf: 0 })

  useEffect(() => {
    request('projects')
      .then(r => r.json())
      .then(list => { if (Array.isArray(list)) setSampleProjects(list.filter(p => p.sparkline?.length)) })
      .catch(() => {})
    return () => { if (waveState.current.raf) cancelAnimationFrame(waveState.current.raf) }
  }, [])

  function kickWaveLoop() {
    const ws = waveState.current
    if (ws.raf) return
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ||
      document.documentElement.getAttribute('data-reduce-motion') === 'true'
    if (reduced) return
    let last = performance.now()
    function step(now) {
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      const target = ws.hovering ? 1 : 0
      ws.amp += (target - ws.amp) * Math.min(1, dt * (ws.hovering ? 7 : 5))
      ws.phase += dt * 4.2
      if (!ws.hovering && ws.amp < 0.008) {
        ws.amp = 0
        ws.raf = 0
        setWaveTick({ phase: ws.phase, amp: 0, mx: ws.mx })
        return
      }
      setWaveTick({ phase: ws.phase, amp: ws.amp, mx: ws.mx })
      ws.raf = requestAnimationFrame(step)
    }
    ws.raf = requestAnimationFrame(step)
  }

  if (tab === 'canvas') {
    const bg = values.canvasSurface === 'dark' ? '#121521' : values.canvasSurface === 'light' ? '#ffffff' : '#f3f2f9'
    const dotColor = values.canvasSurface === 'dark' ? '#333954' : '#cfcbe0'
    const guideX = 260
    const guideY = 92
    const snapR = Math.max(8, values.snapTolerance * 2.1)

    function onStageMove(e) {
      const rect = e.currentTarget.getBoundingClientRect()
      const rx = ((e.clientX - rect.left) / rect.width) * 520
      const ry = ((e.clientY - rect.top) / rect.height) * 185
      let sx = rx
      let sy = ry
      let snapped = false
      if (Math.abs(rx - guideX) < snapR) { sx = guideX; snapped = true }
      if (Math.abs(ry - guideY) < snapR) { sy = guideY; snapped = true }
      setProbe({ x: sx, y: sy, snapped })
    }

    return (
      <section className="stage-frame" aria-label="Interactive canvas and snap test stage">
        <div className="stage-canvas-wrap">
          <svg
            className="stage-svg is-interactive"
            viewBox="0 0 520 185"
            style={{ background: bg }}
            onPointerMove={onStageMove}
          >
            {values.canvasSurface !== 'light' && (
              <g fill={dotColor}>
                {Array.from({ length: 16 }, (_, ix) =>
                  Array.from({ length: 6 }, (_, iy) => (
                    <circle key={`${ix}-${iy}`} cx={24 + ix * 32} cy={18 + iy * 30} r="1.2" />
                  )),
                )}
              </g>
            )}
            <line x1={guideX} y1="12" x2={guideX} y2="173" stroke={values.color} strokeOpacity="0.65" strokeDasharray="5 4" />
            <line x1="20" y1={guideY} x2="500" y2={guideY} stroke={values.color} strokeOpacity="0.65" strokeDasharray="5 4" />
            <circle cx={probe.x} cy={probe.y} r={snapR} fill={probe.snapped ? 'rgba(139,124,246,0.18)' : 'rgba(139,124,246,0.08)'} stroke="var(--st-accent)" strokeDasharray="3 3" />
            <circle cx={probe.x} cy={probe.y} r="4.5" fill={probe.snapped ? 'var(--st-accent)' : '#94a3b8'} stroke="#ffffff" strokeWidth="1.5" />
          </svg>
          <span className="stage-interactive-hint">
            {probe.snapped ? 'Snapped to guide' : 'Move cursor across guides to test snap'}
          </span>
        </div>
        <div className="stage-meta">
          <div className="stage-meta-head">
            <h2>Canvas &amp; interaction</h2>
            <p>Move your cursor over the stage to feel your live magnetic snap radius and surface contrast.</p>
          </div>
          <div className="stage-readouts">
            <div className="stage-readout"><span>Snap radius</span><strong>{values.snapTolerance} px</strong></div>
            <div className="stage-readout"><span>Zoom factor</span><strong>{values.zoomStep}× / tick</strong></div>
            <div className="stage-readout"><span>Surface</span><strong>{values.canvasSurface}</strong></div>
            <div className="stage-readout"><span>Default layer</span><strong>{values.defaultBackground}</strong></div>
          </div>
        </div>
      </section>
    )
  }

  if (tab === 'curves') {
    const pts = values.curveKind === 'relation'
      ? [[66, 140], [148, 42], [286, 44], [412, 92], [326, 148], [218, 114]]
      : [[54, 146], [126, 118], [202, 94], [280, 68], [362, 52], [456, 32]]
    const dash = LINE_PATTERNS.find(p => p.id === values.curvePattern)?.dash
    const pathD = pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x} ${y}`).join(' ')
    return (
      <section className="stage-frame" aria-label="Curve and markers live stage">
        <div className="stage-canvas-wrap">
          <svg className="stage-svg" viewBox="0 0 520 185">
            <g stroke="var(--st-border)" strokeWidth="1">
              {[100, 180, 260, 340, 420].map(x => <line key={x} x1={x} y1="18" x2={x} y2="162" />)}
              {[42, 82, 122].map(y => <line key={y} x1="36" y1={y} x2="486" y2={y} />)}
            </g>
            <path d="M36 18V162H486" fill="none" stroke="var(--st-border-strong)" strokeWidth="1.5" />
            <path d={pathD} fill="none" stroke={values.curveColor} strokeWidth={values.curveStroke} strokeDasharray={dash} strokeLinecap="round" strokeLinejoin="round" />
            {pts.map(([x, y], i) => (
              <g key={i} transform={`translate(${x}, ${y})`}>
                <MarkerGlyph shape={values.marker} size={Math.max(4, Math.min(20, values.size))} color={values.curveColor} />
              </g>
            ))}
          </svg>
        </div>
        <div className="stage-meta">
          <div className="stage-meta-head">
            <h2>Curve &amp; markers</h2>
            <p>Live preview of default point symbols, stroke thickness, dash pattern and point ordering.</p>
          </div>
          <div className="stage-readouts">
            <div className="stage-readout"><span>Marker</span><strong>{values.marker} · {values.size} px</strong></div>
            <div className="stage-readout"><span>Line</span><strong>{values.curveStroke} px · {values.curvePattern}</strong></div>
            <div className="stage-readout"><span>Connect as</span><strong>{values.curveKind}</strong></div>
            <div className="stage-readout"><span>Saved presets</span><strong>{values.presets.length}</strong></div>
          </div>
        </div>
      </section>
    )
  }

  if (tab === 'coordinates') {
    const mode = values.coordMode || 'cartesian'
    const gxCount = Math.max(2, Math.min(20, Math.round(values.x || 5)))
    const gyCount = Math.max(2, Math.min(16, Math.round(values.y || 4)))

    const x0 = 54, x1 = 480, y0 = 152, y1 = 22
    const xW = x1 - x0
    const yH = y0 - y1

    function makeAxisTicks(scale, count, start, span, isY = false) {
      if (scale === 'log') {
        return [0, 1, 2, 3].map(p => ({
          pos: isY ? start - (p / 3) * span : start + (p / 3) * span,
          label: `10^${p}`,
        }))
      }
      if (scale === 'date') {
        const labels = ['Jan 24', 'Apr 24', 'Jul 24', 'Oct 24']
        return labels.map((label, i) => ({
          pos: isY ? start - (i / 3) * span : start + (i / 3) * span,
          label,
        }))
      }
      if (scale === 'dms') {
        const labels = ['0°00\'', '15°30\'', '31°00\'', '46°30\'']
        return labels.map((label, i) => ({
          pos: isY ? start - (i / 3) * span : start + (i / 3) * span,
          label,
        }))
      }
      const stepLabel = Math.max(1, Math.ceil(count / (isY ? 5 : 6)))
      return Array.from({ length: count + 1 }, (_, i) => ({
        pos: isY ? start - (i / count) * span : start + (i / count) * span,
        label: i % stepLabel === 0 || i === count ? String(i) : '',
      }))
    }

    const xTicks = makeAxisTicks(values.scaleX, gxCount, x0, xW, false)
    const yTicks = makeAxisTicks(values.scaleY, gyCount, y0, yH, true)
    const xSubLog = values.scaleX === 'log'
      ? [0, 1, 2].flatMap(d => [2, 3, 5, 7].map(m => x0 + ((d + Math.log10(m)) / 3) * xW))
      : []
    const ySubLog = values.scaleY === 'log'
      ? [0, 1, 2].flatMap(d => [2, 3, 5, 7].map(m => y0 - ((d + Math.log10(m)) / 3) * yH))
      : []

    const polarAngles = values.angleUnit === 'rad'
      ? ['0', 'π/2', 'π', '3π/2']
      : ['0°', '90°', '180°', '270°']
    const polarRings = Math.max(2, Math.min(8, gyCount))
    const polarSpokes = Math.max(4, Math.min(16, gxCount))
    const topLabel = values.clockwise ? polarAngles[3] : polarAngles[1]
    const botLabel = values.clockwise ? polarAngles[1] : polarAngles[3]

    return (
      <section className="stage-frame" aria-label="Coordinates and axes live stage">
        <div className="stage-canvas-wrap">
          <svg className="stage-svg" viewBox="0 0 520 185">
            {mode === 'polar' ? (
              <g>
                {values.visible && (
                  <g stroke={values.color} strokeOpacity="0.45" strokeWidth="1">
                    {Array.from({ length: polarRings }, (_, i) => (
                      <circle key={i} cx="260" cy="92" r={((i + 1) / polarRings) * 72} fill="none" />
                    ))}
                    {Array.from({ length: polarSpokes }, (_, i) => {
                      const a = (i / polarSpokes) * Math.PI * 2
                      return (
                        <line
                          key={i}
                          x1="260"
                          y1="92"
                          x2={260 + Math.cos(a) * 72}
                          y2={92 + Math.sin(a) * 72}
                          strokeDasharray="3 3"
                          strokeOpacity="0.32"
                        />
                      )
                    })}
                  </g>
                )}
                <circle cx="260" cy="92" r="72" fill="none" stroke="var(--st-border-strong)" strokeWidth="1" strokeDasharray="3 3" />
                <line x1="176" y1="92" x2="344" y2="92" stroke={values.checkerColor} strokeWidth={values.checkerWidth} />
                <line x1="260" y1="16" x2="260" y2="168" stroke={values.checkerColor} strokeWidth={values.checkerWidth} />
                <path
                  d={values.clockwise ? 'M 304 92 A 44 44 0 0 1 260 136' : 'M 304 92 A 44 44 0 0 0 260 48'}
                  fill="none"
                  stroke="var(--st-accent)"
                  strokeWidth="2"
                  strokeDasharray="4 3"
                />
                <polygon
                  points={values.clockwise ? '260,136 268,131 267,140' : '260,48 268,53 267,44'}
                  fill="var(--st-accent)"
                />
                <circle cx="260" cy="92" r="4.5" fill={values.checkerColor} stroke="#ffffff" strokeWidth="1.2" />
                <circle cx="332" cy="92" r="4" fill={values.checkerColor} stroke="#ffffff" strokeWidth="1.2" />
                <g fill="var(--st-ink-muted)" fontSize="10.5" fontFamily="ui-monospace, monospace" fontWeight="600">
                  <text x="350" y="96" textAnchor="start">{polarAngles[0]}</text>
                  <text x="260" y="13" textAnchor="middle">{topLabel}</text>
                  <text x="170" y="96" textAnchor="end">{polarAngles[2]}</text>
                  <text x="260" y="180" textAnchor="middle">{botLabel}</text>
                </g>
              </g>
            ) : mode === 'floating' ? (
              <g>
                {/* Floating / Affine 3-point tilted coordinate frame */}
                {values.visible && (
                  <g stroke={values.color} strokeOpacity="0.4" strokeWidth="1">
                    {Array.from({ length: Math.min(8, gxCount) }, (_, i) => {
                      const t = (i + 1) / Math.min(8, gxCount)
                      const ax = 112 + t * 296, ay = 148 - t * 24
                      const bx = 76 + t * 296, by = 46 - t * 24
                      return <line key={`fx-${i}`} x1={ax} y1={ay} x2={bx} y2={by} />
                    })}
                    {Array.from({ length: Math.min(6, gyCount) }, (_, i) => {
                      const t = (i + 1) / Math.min(6, gyCount)
                      const ax = 112 - t * 36, ay = 148 - t * 102
                      const bx = 408 - t * 36, by = 124 - t * 102
                      return <line key={`fy-${i}`} x1={ax} y1={ay} x2={bx} y2={by} />
                    })}
                  </g>
                )}
                {/* Dashed affine reference triangle connecting 3 arbitrary calibration points */}
                <polygon
                  points="112,148 408,124 76,46"
                  fill={values.checkerColor}
                  fillOpacity="0.06"
                  stroke={values.checkerColor}
                  strokeWidth="1.2"
                  strokeDasharray="5 4"
                  strokeOpacity="0.6"
                />
                <path
                  d="M76 46 L112 148 L408 124"
                  fill="none"
                  stroke={values.checkerColor}
                  strokeWidth={values.checkerWidth}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <circle cx="112" cy="148" r="5" fill={values.checkerColor} stroke="#ffffff" strokeWidth="1.4" />
                <circle cx="408" cy="124" r="5" fill={values.checkerColor} stroke="#ffffff" strokeWidth="1.4" />
                <circle cx="76" cy="46" r="5" fill={values.checkerColor} stroke="#ffffff" strokeWidth="1.4" />
                <g fill="var(--st-ink-muted)" fontSize="10" fontFamily="ui-monospace, monospace" fontWeight="600">
                  <text x="112" y="168" textAnchor="middle">P1 (x₁, y₁)</text>
                  <text x="418" y="128" textAnchor="start">P2 (x₂, y₂)</text>
                  <text x="76" y="34" textAnchor="middle">P3 (x₃, y₃)</text>
                </g>
              </g>
            ) : mode === 'bar' ? (
              <g>
                {/* Scale bar 2-point length calibration */}
                {values.visible && (
                  <g stroke={values.color} strokeOpacity="0.34" strokeWidth="1">
                    {Array.from({ length: Math.min(10, gxCount) }, (_, i) => {
                      const px = 64 + (i / Math.min(10, gxCount)) * 392
                      return <line key={`bx-${i}`} x1={px} y1="22" x2={px} y2="162" strokeDasharray="3 3" />
                    })}
                    {Array.from({ length: Math.min(6, gyCount) }, (_, i) => {
                      const py = 26 + (i / Math.min(6, gyCount)) * 132
                      return <line key={`by-${i}`} x1="64" y1={py} x2="456" y2={py} strokeDasharray="3 3" />
                    })}
                  </g>
                )}
                {/* Subtle sample feature silhouette above scale bar */}
                <path
                  d="M110 88 C165 38, 250 112, 315 56 C352 28, 396 58, 412 76"
                  fill="none"
                  stroke="var(--st-border-strong)"
                  strokeWidth="2"
                  strokeDasharray="4 4"
                />
                {/* Caliper scale bar with end caps and midpoint ticks */}
                <line x1="120" y1="128" x2="400" y2="128" stroke={values.checkerColor} strokeWidth={Math.max(2, values.checkerWidth)} strokeLinecap="round" />
                <line x1="120" y1="114" x2="120" y2="142" stroke={values.checkerColor} strokeWidth={values.checkerWidth} />
                <line x1="400" y1="114" x2="400" y2="142" stroke={values.checkerColor} strokeWidth={values.checkerWidth} />
                {[0.25, 0.5, 0.75].map((f, i) => (
                  <line key={i} x1={120 + f * 280} y1="122" x2={120 + f * 280} y2="134" stroke={values.checkerColor} strokeWidth="1.2" strokeOpacity="0.7" />
                ))}
                <circle cx="120" cy="128" r="5" fill={values.checkerColor} stroke="#ffffff" strokeWidth="1.4" />
                <circle cx="400" cy="128" r="5" fill={values.checkerColor} stroke="#ffffff" strokeWidth="1.4" />
                <g fill="var(--st-ink-muted)" fontSize="10.5" fontFamily="ui-monospace, monospace" fontWeight="600">
                  <text x="260" y="114" textAnchor="middle" fill={values.checkerColor}>Known length = {values.x} units</text>
                  <text x="120" y="160" textAnchor="middle">Point A</text>
                  <text x="400" y="160" textAnchor="middle">Point B</text>
                </g>
              </g>
            ) : (
              <g>
                {values.visible && (
                  <g stroke={values.color} strokeWidth="1">
                    {xTicks.slice(1).map((t, i) => (
                      <line key={`gx-${i}`} x1={t.pos} y1={y1} x2={t.pos} y2={y0} strokeOpacity="0.46" />
                    ))}
                    {xSubLog.map((px, i) => (
                      <line key={`gxs-${i}`} x1={px} y1={y1} x2={px} y2={y0} strokeOpacity="0.2" strokeDasharray="2 3" />
                    ))}
                    {yTicks.slice(1).map((t, i) => (
                      <line key={`gy-${i}`} x1={x0} y1={t.pos} x2={x1} y2={t.pos} strokeOpacity="0.46" />
                    ))}
                    {ySubLog.map((py, i) => (
                      <line key={`gys-${i}`} x1={x0} y1={py} x2={x1} y2={py} strokeOpacity="0.2" strokeDasharray="2 3" />
                    ))}
                  </g>
                )}
                <g stroke={values.checkerColor} strokeWidth="1.2" strokeOpacity="0.7">
                  {xTicks.map((t, i) => <line key={`tx-${i}`} x1={t.pos} y1={y0} x2={t.pos} y2={y0 + 5} />)}
                  {xSubLog.map((px, i) => <line key={`txs-${i}`} x1={px} y1={y0} x2={px} y2={y0 + 3} strokeOpacity="0.4" />)}
                  {yTicks.map((t, i) => <line key={`ty-${i}`} x1={x0 - 5} y1={t.pos} x2={x0} y2={t.pos} />)}
                  {ySubLog.map((py, i) => <line key={`tys-${i}`} x1={x0 - 3} y1={py} x2={x0} y2={py} strokeOpacity="0.4" />)}
                </g>
                <g fill="var(--st-ink-muted)" fontSize="9.5" fontFamily="ui-monospace, monospace">
                  {xTicks.map((t, i) => t.label ? (
                    <text key={`lx-${i}`} x={t.pos} y={y0 + 16} textAnchor="middle">{t.label}</text>
                  ) : null)}
                  {yTicks.map((t, i) => t.label ? (
                    <text key={`ly-${i}`} x={x0 - 8} y={t.pos + 3} textAnchor="end">{t.label}</text>
                  ) : null)}
                </g>
                <path d={`M${x0} ${y1}V${y0}H${x1}`} fill="none" stroke={values.checkerColor} strokeWidth={values.checkerWidth} strokeLinecap="round" strokeLinejoin="round" />
                <circle cx={x0} cy={y0} r="4.5" fill={values.checkerColor} stroke="#ffffff" strokeWidth="1.2" />
                <circle cx={x1} cy={y0} r="4.5" fill={values.checkerColor} stroke="#ffffff" strokeWidth="1.2" />
                <circle cx={x0} cy={y1} r="4.5" fill={values.checkerColor} stroke="#ffffff" strokeWidth="1.2" />
              </g>
            )}
          </svg>
        </div>
        <div className="stage-meta">
          <div className="stage-meta-head">
            <h2>Coordinates &amp; axes</h2>
            <p>Starting coordinate system, axis scales, Axes Checker styling and calibrated reference grid.</p>
          </div>
          <div className="stage-readouts">
            <div className="stage-readout"><span>Mode</span><strong>{values.coordMode}</strong></div>
            <div className="stage-readout"><span>Scales (X / Y)</span><strong>{values.scaleX} / {values.scaleY}</strong></div>
            <div className="stage-readout"><span>Polar</span><strong>{values.angleUnit}{values.clockwise ? ' · CW' : ' · CCW'}</strong></div>
            <div className="stage-readout"><span>Grid</span><strong>{values.visible ? `On (${values.x}/${values.y})` : 'Hidden'}</strong></div>
          </div>
        </div>
      </section>
    )
  }

  if (tab === 'exports') {
    const preview = buildExportPreview(values)
    return (
      <section className="stage-frame" aria-label="Export live output stage">
        <div className="stage-canvas-wrap">
          <pre className="stage-code">{preview}</pre>
        </div>
        <div className="stage-meta">
          <div className="stage-meta-head">
            <h2>Export defaults</h2>
            <p>Real-time sample output reflecting your format, delimiter, units and numeric precision.</p>
          </div>
          <div className="stage-readouts">
            <div className="stage-readout"><span>Format</span><strong>{values.format.toUpperCase()}</strong></div>
            <div className="stage-readout"><span>Rounding error</span><strong>{formatRoundingError(values.precision)}</strong></div>
            <div className="stage-readout"><span>Sampling</span><strong>{values.sampling}</strong></div>
            <div className="stage-readout"><span>Interpolation</span><strong>{values.interpolation}</strong></div>
          </div>
          <button
            type="button"
            className="settings-btn"
            onClick={() => {
              navigator.clipboard?.writeText(preview).catch(() => {})
              setCopied(true)
              setTimeout(() => setCopied(false), 1200)
            }}
          >
            {copied ? <Check size={14} /> : <Copy size={14} />}
            <span>{copied ? 'Sample copied' : 'Copy sample'}</span>
          </button>
        </div>
      </section>
    )
  }

  if (tab === 'extraction') {
    const realProj = selectedProjId === 'sinusoid'
      ? null
      : (sampleProjects.find(p => p.id === selectedProjId) || sampleProjects[0] || null)

    const count = Math.max(5, Math.min(34, Math.round(230 / Math.max(1, values.spacing))))
    const dots = Array.from({ length: count }, (_, i) => {
      const u = i / Math.max(1, count - 1)
      const x = 36 + u * 448
      const baseY = 96 - Math.sin(u * Math.PI * 1.85) * 52
      let waveOffset = 0
      let boost = 0
      if (waveTick.amp > 0) {
        const dist = Math.abs(x - waveTick.mx)
        const proximity = Math.exp(-(dist * dist) / (2 * 95 * 95))
        const travel = Math.sin(u * Math.PI * 3.4 - waveTick.phase) * (7.5 + proximity * 12)
        const harmonic = Math.cos(u * Math.PI * 5.2 + waveTick.phase * 0.7) * (2.5 + proximity * 4)
        waveOffset = (travel + harmonic) * waveTick.amp
        boost = proximity * waveTick.amp
      }
      return [x, baseY + waveOffset, boost]
    })
    const accuracy = estimateSamplingAccuracy(values.spacing)
    const contrast = (0.8 + (255 - values.threshold) / 255 * 0.75).toFixed(2)
    const bright = (0.82 + values.threshold / 255 * 0.3).toFixed(2)
    const stepSample = Math.max(1, Math.round(values.spacing / 7))

    return (
      <section className="stage-frame" aria-label="Real-graph live extraction simulator">
        <div className="stage-canvas-wrap stage-real-wrap">
          {realProj ? (
            <div className="stage-real-box">
              <div className="stage-real-media">
                <img
                  src={`/api/projects/${realProj.id}/thumbnail?v=${Math.floor(realProj.modified || 0)}`}
                  alt={realProj.name}
                  className="stage-real-img"
                  style={{ filter: `contrast(${contrast}) brightness(${bright})` }}
                />
                <svg className="stage-real-overlay" viewBox="0 0 1000 1000" preserveAspectRatio="none">
                  {realProj.sparkline.map((trace, tIdx) => {
                    const pts = trace.pts.map(([nx, ny]) => [nx * 1000, ny * 1000])
                    const d = pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ')
                    return (
                      <g key={tIdx}>
                        <path
                          d={d}
                          fill="none"
                          stroke={trace.color || values.curveColor}
                          strokeWidth="2.2"
                          vectorEffect="non-scaling-stroke"
                          strokeOpacity="0.9"
                        />
                        {pts.filter((_, i) => i % stepSample === 0 || i === pts.length - 1).map(([x, y], i) => (
                          <circle
                            key={i}
                            cx={x.toFixed(1)}
                            cy={y.toFixed(1)}
                            r={Math.max(2.2, Math.min(4.8, values.size * 0.34))}
                            vectorEffect="non-scaling-stroke"
                            fill={trace.color || values.curveColor}
                            stroke="#ffffff"
                            strokeWidth="1.2"
                          />
                        ))}
                      </g>
                    )
                  })}
                </svg>
              </div>
              <span className="stage-real-badge">Live · {realProj.name}</span>
            </div>
          ) : (
            (() => {
              const grayTone = Math.round(60 + (values.threshold / 255) * 188)
              const dotShade = Math.max(20, grayTone - 46)
              const haloWidth = Math.max(4, Math.min(28, 4 + (values.tolerance / 442) * 24))
              const pathD = dots.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ')
              return (
                <svg
                  className="stage-svg is-interactive"
                  viewBox="0 0 520 185"
                  style={{ background: `rgb(${grayTone}, ${grayTone}, ${grayTone})` }}
                  onPointerEnter={e => {
                    const rect = e.currentTarget.getBoundingClientRect()
                    waveState.current.mx = ((e.clientX - rect.left) / rect.width) * 520
                    waveState.current.hovering = true
                    kickWaveLoop()
                  }}
                  onPointerMove={e => {
                    const rect = e.currentTarget.getBoundingClientRect()
                    waveState.current.mx = ((e.clientX - rect.left) / rect.width) * 520
                    if (!waveState.current.hovering) {
                      waveState.current.hovering = true
                      kickWaveLoop()
                    }
                  }}
                  onPointerLeave={() => {
                    waveState.current.hovering = false
                    kickWaveLoop()
                  }}
                >
                  <defs>
                    <pattern id="fgThreshDots" width="14" height="14" patternUnits="userSpaceOnUse">
                      <circle cx="7" cy="7" r="1.35" fill={`rgb(${dotShade}, ${dotShade}, ${dotShade})`} fillOpacity="0.65" />
                    </pattern>
                  </defs>
                  <rect width="520" height="185" fill="url(#fgThreshDots)" />
                  <path
                    d={pathD}
                    fill="none"
                    stroke="var(--st-accent)"
                    strokeOpacity={0.18 + waveTick.amp * 0.08}
                    strokeWidth={haloWidth}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <path
                    d={pathD}
                    fill="none"
                    stroke="#1e2230"
                    strokeOpacity="0.55"
                    strokeWidth="4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  {dots.map(([x, y, boost], i) => (
                    <circle
                      key={i}
                      cx={x}
                      cy={y}
                      r={4.1 + boost * 1.4}
                      fill="var(--st-accent)"
                      stroke="#ffffff"
                      strokeWidth="1.5"
                    />
                  ))}
                </svg>
              )
            })()
          )}
        </div>
        <div className="stage-meta">
          <div className="stage-meta-head">
            <div className="stage-title-row">
              <h2>Automatic extraction</h2>
              {sampleProjects.length > 0 && (
                <select
                  className="stage-proj-select"
                  aria-label="Test graph source"
                  value={selectedProjId}
                  onChange={e => setSelectedProjId(e.target.value)}
                >
                  <option value="sinusoid">Reference Sinusoid</option>
                  {sampleProjects.slice(0, 6).map(p => (
                    <option key={p.id} value={p.id}>Real: {p.name}</option>
                  ))}
                </select>
              )}
            </div>
            <p>Tune threshold, tolerance &amp; spacing live directly on your real digitized graphs.</p>
          </div>
          <div className="stage-readouts">
            <div className="stage-readout"><span>Max curve error</span><strong>±{accuracy.maxPct < 0.01 ? accuracy.maxPct.toFixed(4) : accuracy.maxPct.toFixed(2)}%</strong></div>
            <div className="stage-readout"><span>Est. RMSE</span><strong>{accuracy.rmse.toFixed(3)} u</strong></div>
            <div className="stage-readout"><span>Sample points</span><strong>{accuracy.points} pts</strong></div>
            <div className="stage-readout"><span>Threshold / Tol</span><strong>{values.threshold} · ±{values.tolerance}</strong></div>
          </div>
        </div>
      </section>
    )
  }

  return (
    <section className="stage-frame" aria-label="Preferences summary stage">
      <div className="stage-canvas-wrap">
        <div className="stage-readouts">
          <div className="stage-readout"><span>Coordinate mode</span><strong>{values.coordMode}</strong></div>
          <div className="stage-readout"><span>Default curve</span><strong>{values.marker} · {values.curveStroke}px</strong></div>
          <div className="stage-readout"><span>Export format</span><strong>{values.format.toUpperCase()} ({values.precision}d)</strong></div>
          <div className="stage-readout"><span>Canvas &amp; snap</span><strong>{values.canvasSurface} · {values.snapTolerance}px</strong></div>
        </div>
      </div>
      <div className="stage-meta">
        <div className="stage-meta-head">
          <h2>{tab === 'backup' ? 'Backup & reset' : tab === 'shortcuts' ? 'Keyboard shortcuts' : 'Workflow guide'}</h2>
          <p>
            {tab === 'backup'
              ? 'Export portable JSON preferences validated by the Python API, or restore factory defaults.'
              : tab === 'shortcuts'
                ? 'Speed up calibration, panning, zooming and point editing across Studio and Explorer.'
                : 'Follow the five-stage digitization checklist or jump directly to any workspace tool.'}
          </p>
        </div>
      </div>
    </section>
  )
}

export default function Preferences({ focus }) {
  const initialTab = focus === 'palettes' ? 'curves' : focus === 'templates' ? 'extraction' : 'extraction'
  const [tab, setTab] = useState(initialTab)
  const [values, set] = useState(preferences)
  const [persisted, setPersisted] = useState(preferences)
  const [autoSave, setAutoSave] = useState(() => {
    try { return localStorage.getItem(autoSaveKey) !== 'false' } catch { return true }
  })
  const [theme, setTheme] = useState(() => {
    try {
      const saved = localStorage.getItem(themeKey) || 'light'
      return saved === 'dark' ? 'obsidian' : saved
    } catch { return 'light' }
  })
  const [themeOpen, setThemeOpen] = useState(false)
  const [error, warn] = useState('')
  const [query, setQuery] = useState('')
  const [freshSave, setFreshSave] = useState(false)
  const [shareCopied, setShareCopied] = useState(false)
  const [codeInput, setCodeInput] = useState('')
  const [codeSuccess, setCodeSuccess] = useState('')
  const [codeError, setCodeError] = useState('')
  const [customProfiles, setCustomProfiles] = useState(loadCustomProfiles)
  const [profileName, setProfileName] = useState('')
  const importInput = useRef(null)
  const themeRef = useRef(null)
  const saveTimer = useRef(null)

  useEffect(() => () => clearTimeout(saveTimer.current), [])

  // Live sync when Graphia Flux updates preferences or theme from chat
  useEffect(() => {
    function onPrefsSync() {
      const fresh = preferences()
      set(fresh)
      setPersisted(fresh)
    }
    function onThemeSync(e) {
      if (e.detail) setTheme(e.detail)
    }
    window.addEventListener('fg-prefs-changed', onPrefsSync)
    window.addEventListener('fg-theme-changed', onThemeSync)
    return () => {
      window.removeEventListener('fg-prefs-changed', onPrefsSync)
      window.removeEventListener('fg-theme-changed', onThemeSync)
    }
  }, [])

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
  }, [theme])

  useEffect(() => {
    document.documentElement.setAttribute('data-density', values.uiDensity || 'default')
    document.documentElement.setAttribute('data-reduce-motion', values.reduceMotion ? 'true' : 'false')
  }, [values.uiDensity, values.reduceMotion])

  const hasUnsaved = JSON.stringify(values) !== JSON.stringify(persisted)

  useEffect(() => {
    if (autoSave || !hasUnsaved) return
    function warnUnload(e) { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', warnUnload)
    return () => window.removeEventListener('beforeunload', warnUnload)
  }, [autoSave, hasUnsaved])

  useEffect(() => {
    if (!themeOpen) return
    function onOutside(e) {
      if (themeRef.current && !themeRef.current.contains(e.target)) setThemeOpen(false)
    }
    function onKey(e) {
      if (e.key === 'Escape') setThemeOpen(false)
    }
    window.addEventListener('pointerdown', onOutside)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onOutside)
      window.removeEventListener('keydown', onKey)
    }
  }, [themeOpen])

  function pickTheme(id) {
    setTheme(id)
    setThemeOpen(false)
    document.documentElement.setAttribute('data-theme', id)
    try { localStorage.setItem(themeKey, id) } catch {}
  }

  function guardNavigation(e) {
    if (!autoSave && hasUnsaved && !window.confirm('You have unsaved settings changes. Leave without saving?')) {
      e.preventDefault()
    }
  }

  function saveCustomProfile() {
    const name = profileName.trim()
    if (!name) return
    const next = [
      ...customProfiles.filter(p => p.name.toLowerCase() !== name.toLowerCase()),
      { name, code: encodeShareCode(values), values: { ...values } },
    ].slice(-12)
    setCustomProfiles(next)
    try { localStorage.setItem(customProfilesKey, JSON.stringify(next)) } catch {}
    setProfileName('')
  }

  function deleteCustomProfile(name) {
    const next = customProfiles.filter(p => p.name !== name)
    setCustomProfiles(next)
    try { localStorage.setItem(customProfilesKey, JSON.stringify(next)) } catch {}
  }

  function toggleAutoSave() {
    setAutoSave(prev => {
      const next = !prev
      try { localStorage.setItem(autoSaveKey, String(next)) } catch {}
      if (next && JSON.stringify(values) !== JSON.stringify(persisted)) {
        commitSave(values)
      }
      return next
    })
  }

  function commitSave(next) {
    localStorage.setItem(key, JSON.stringify(next))
    set(next)
    setPersisted(next)
    setFreshSave(true)
    clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => setFreshSave(false), 1200)
  }

  function save(next, forcePersist = false) {
    if (autoSave || forcePersist) {
      commitSave(next)
    } else {
      set(next)
    }
  }

  function setField(field, value) {
    save({ ...values, [field]: value })
  }

  function resetField(...fields) {
    const patch = {}
    fields.forEach(f => { patch[f] = persisted[f] })
    save({ ...values, ...patch })
  }

  function isModified(...fields) {
    return fields.some(f => values[f] !== persisted[f])
  }

  async function restore(file) {
    if (!file) return
    try {
      if (file.size > 32768) throw new Error('Select a small preferences JSON file.')
      const response = await request('preferences', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: file })
      save({ ...defaults, ...(await response.json()) }, true)
      warn('')
    } catch (e) { warn(e.message) }
  }

  function applyShareCode() {
    setCodeSuccess('')
    setCodeError('')
    warn('')
    if (!codeInput.trim()) return
    try {
      const validated = decodeShareCode(codeInput)
      save(validated, true)
      setCodeInput('')
      setCodeSuccess('Shared settings applied!')
    } catch (e) {
      setCodeError(e.message || 'Could not apply share code.')
    }
  }

  function confirmReset() {
    if (window.confirm('Reset all preferences and remove saved style presets?')) {
      save(defaults, true)
      warn('')
    }
  }

  const shareCode = encodeShareCode(values)
  const currentThemeObj = THEMES.find(t => t.id === theme) || THEMES[0]

  const modifiedCount = Object.keys(defaults).filter(k => k !== 'presets' && values[k] !== persisted[k]).length
  const q = query.trim().toLowerCase()
  const matches = text => !q || text.toLowerCase().includes(q)
  const visibleTabs = q ? TABS.filter(t => matches(t.label + ' ' + t.keywords)) : TABS
  const activeTab = visibleTabs.some(t => t.id === tab) ? tab : (visibleTabs[0]?.id || tab)

  function isProfileActive(profile) {
    return Object.entries(profile.patch).every(([k, v]) => values[k] === v)
  }

  return (
    <main className="settings-page" data-theme={theme}>
      <header className="settings-header">
        <div className="settings-header-left" onClickCapture={e => { if (e.target.closest('a')) guardNavigation(e) }}>
          <ReturnToDashboard />
          <div className="settings-title-group">
            <h1>Settings</h1>
            {modifiedCount > 0 && (
              <span className="settings-mod-badge">{modifiedCount} customized</span>
            )}
          </div>
        </div>
        <div className="settings-header-right">
          <div className="settings-search">
            <Search size={15} aria-hidden="true" />
            <input
              type="search"
              placeholder="Search settings…"
              aria-label="Search settings"
              value={query}
              onChange={e => setQuery(e.target.value)}
            />
            {query && (
              <button type="button" className="settings-search-clear" aria-label="Clear search" onClick={() => setQuery('')}>
                <X size={14} />
              </button>
            )}
          </div>
          <button
            type="button"
            className={`settings-saved-pill${autoSave ? ' is-auto' : ''}${freshSave ? ' is-fresh' : ''}`}
            onClick={toggleAutoSave}
            title={autoSave ? 'Auto-save is ON. Click to switch to manual save.' : 'Auto-save is OFF. Click to enable automatic saving.'}
          >
            {autoSave ? <Check size={14} aria-hidden="true" /> : <span className="autosave-off-dot" aria-hidden="true" />}
            <span>{autoSave ? (freshSave ? 'Saved' : 'Auto-save') : 'Manual'}</span>
          </button>
          {!autoSave && (
            <button
              type="button"
              className={`settings-btn${hasUnsaved ? ' settings-btn-primary' : ''}`}
              disabled={!hasUnsaved}
              onClick={() => commitSave(values)}
              title="Save pending settings changes"
            >
              <Save size={15} aria-hidden="true" />
              <span>Save</span>
            </button>
          )}
          <div className="theme-picker" ref={themeRef}>
            <button
              type="button"
              className="settings-btn"
              aria-expanded={themeOpen}
              aria-haspopup="menu"
              onClick={() => setThemeOpen(o => !o)}
              title="Choose day or night theme"
            >
              <Palette size={15} aria-hidden="true" />
              <span>{currentThemeObj.name}</span>
            </button>
            {themeOpen && (
              <div className="theme-menu" role="menu" aria-label="Color themes">
                {['Day', 'Night'].map(group => (
                  <div key={group}>
                    <div className="theme-group-label">{group} themes</div>
                    {THEMES.filter(t => t.group === group).map(t => (
                      <button
                        key={t.id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={theme === t.id}
                        className={`theme-option${theme === t.id ? ' is-active' : ''}`}
                        onClick={() => pickTheme(t.id)}
                      >
                        <span>{t.name}</span>
                        <span className="theme-swatches" aria-hidden="true">
                          {t.swatches.map((hex, i) => (
                            <span key={i} className="theme-swatch" style={{ background: hex }} />
                          ))}
                        </span>
                      </button>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>
          <Link className="settings-btn settings-btn-primary" to="/studio" onClick={guardNavigation}>Open Studio</Link>
        </div>
      </header>

      {error && <p className="settings-alert" role="alert">{error}</p>}

      <div className="settings-shell">
        <nav className="stage-tabs settings-sidebar" aria-label="Settings categories">
          {TABS.map(({ id, label, Icon, keys }) => {
            const dimmed = q && !visibleTabs.some(t => t.id === id)
            const hasMod = keys.some(k => values[k] !== persisted[k])
            return (
              <button
                key={id}
                type="button"
                className={`stage-tab${activeTab === id ? ' is-active' : ''}`}
                style={dimmed ? { opacity: 0.38 } : undefined}
                onClick={() => setTab(id)}
              >
                <Icon size={15} aria-hidden="true" />
                <span>{label}</span>
                {hasMod && <span className="stage-tab-dot" aria-hidden="true" />}
              </button>
            )
          })}
        </nav>

        <div className="settings-main-col">
          <HeroStage tab={activeTab} values={values} />

          <section className="control-deck" aria-label="Category controls">
        {q && visibleTabs.length === 0 ? (
          <div className="search-empty">
            <strong>No settings match “{query}”</strong>
            <p>Try searching for threshold, marker, polar, snap, csv, delimiter or reset.</p>
            <button type="button" className="settings-btn" onClick={() => setQuery('')}>Clear search</button>
          </div>
        ) : (
        <>
        {activeTab === 'extraction' && (
          <>
            <div className="profile-strip" role="group" aria-label="Extraction profiles">
              {EXTRACTION_PROFILES.map(profile => (
                <button
                  key={profile.id}
                  type="button"
                  className={`profile-chip${isProfileActive(profile) ? ' is-active' : ''}`}
                  onClick={() => save({ ...values, ...profile.patch })}
                >
                  <strong>{profile.name}</strong>
                  <span>{profile.desc}</span>
                </button>
              ))}
            </div>
            <div className="deck-grid">
              {matches('Grayscale threshold 0 255') && (
                <SettingRow label="Grayscale threshold" htmlFor="pref-threshold" desc="Separates dark strokes from light paper (0–255)." modified={isModified('threshold')} onReset={() => resetField('threshold')}>
                  <TickSlider min={0} max={255} value={values.threshold} onChange={v => setField('threshold', v)} label="Grayscale threshold" />
                  <NumberSetting id="pref-threshold" value={values.threshold} min={0} max={255} step={1} change={v => setField('threshold', v)} />
                </SettingRow>
              )}
              {matches('Color tolerance') && (
                <SettingRow label="Color tolerance" htmlFor="pref-tolerance" desc="Allowed distance around a picked curve color (0–442)." modified={isModified('tolerance')} onReset={() => resetField('tolerance')}>
                  <TickSlider min={0} max={442} value={values.tolerance} onChange={v => setField('tolerance', v)} label="Color tolerance" />
                  <NumberSetting id="pref-tolerance" value={values.tolerance} min={0} max={442} step={1} change={v => setField('tolerance', v)} />
                </SettingRow>
              )}
              {matches('Spacing px density') && (
                <SettingRow label="Spacing (px)" htmlFor="pref-spacing" desc="Minimum pixel distance between extracted points." modified={isModified('spacing')} onReset={() => resetField('spacing')}>
                  <TickSlider min={1} max={100} value={values.spacing} onChange={v => setField('spacing', v)} label="Spacing" />
                  <NumberSetting id="pref-spacing" value={values.spacing} min={1} max={100} step={1} change={v => setField('spacing', v)} />
                </SettingRow>
              )}
              {matches('Minimum area px noise') && (
                <SettingRow label="Minimum area (px²)" htmlFor="pref-minimum" desc="Ignores isolated speckles smaller than this area." modified={isModified('minimum')} onReset={() => resetField('minimum')}>
                  <TickSlider min={1} max={200} value={Math.min(200, values.minimum)} onChange={v => setField('minimum', v)} label="Minimum area" />
                  <NumberSetting id="pref-minimum" value={values.minimum} min={1} max={500} step={1} change={v => setField('minimum', v)} />
                </SettingRow>
              )}
              {matches('Point Match similarity') && (
                <SettingRow label="Point Match similarity" htmlFor="pref-similarity" desc="Minimum template match score for scatter markers." modified={isModified('similarity')} onReset={() => resetField('similarity')} full>
                  <TickSlider min={0.1} max={1} step={0.01} value={values.similarity} onChange={v => setField('similarity', v)} label="Similarity" />
                  <NumberSetting id="pref-similarity" value={values.similarity} min={0.1} max={1} step={0.01} change={v => setField('similarity', v)} />
                </SettingRow>
              )}
            </div>
          </>
        )}

        {activeTab === 'curves' && (
          <div className="deck-grid">
            {matches('Marker shape circle square diamond triangle cross plus') && (
              <SettingRow label="Marker shape" desc="Default symbol for newly digitized points." modified={isModified('marker')} onReset={() => resetField('marker')}>
                <div className="shape-grid" role="radiogroup" aria-label="Marker shape">
                  {MARKER_SHAPES.map(shape => (
                    <button
                      key={shape}
                      type="button"
                      role="radio"
                      aria-checked={values.marker === shape}
                      title={shape}
                      className={`shape-btn${values.marker === shape ? ' is-active' : ''}`}
                      onClick={() => setField('marker', shape)}
                    >
                      <svg width="18" height="18" viewBox="-10 -10 20 20" aria-hidden="true">
                        <MarkerGlyph shape={shape} size={11} />
                      </svg>
                    </button>
                  ))}
                </div>
              </SettingRow>
            )}
            {matches('Diameter size px') && (
              <SettingRow label="Marker diameter (px)" htmlFor="pref-size" desc="Visual size on the canvas (4–20 px)." modified={isModified('size')} onReset={() => resetField('size')}>
                <TickSlider min={4} max={20} value={values.size} onChange={v => setField('size', v)} label="Marker diameter" />
                <NumberSetting id="pref-size" value={values.size} min={4} max={20} step={1} change={v => setField('size', v)} />
              </SettingRow>
            )}
            {matches('Curve color') && (
              <SettingRow label="Default curve color" htmlFor="pref-curve-color" desc="Starting stroke and marker tint." modified={isModified('curveColor')} onReset={() => resetField('curveColor')}>
                <label className="color-control">
                  <input id="pref-curve-color" type="color" value={values.curveColor} onChange={e => setField('curveColor', e.target.value)} />
                  <code>{values.curveColor}</code>
                </label>
              </SettingRow>
            )}
            {matches('Curve stroke width line thickness') && (
              <SettingRow label="Line width (px)" htmlFor="pref-stroke" desc="Stroke thickness connecting points (1–8 px)." modified={isModified('curveStroke')} onReset={() => resetField('curveStroke')}>
                <TickSlider min={1} max={8} value={values.curveStroke} onChange={v => setField('curveStroke', v)} label="Line width" />
                <NumberSetting id="pref-stroke" value={values.curveStroke} min={1} max={8} step={1} change={v => setField('curveStroke', v)} />
              </SettingRow>
            )}
            {matches('Line pattern solid dashed dotted dashdot') && (
              <SettingRow label="Line pattern" desc="Default dash style for connecting segments." modified={isModified('curvePattern')} onReset={() => resetField('curvePattern')}>
                <PillGroup options={LINE_PATTERNS} value={values.curvePattern} onChange={v => setField('curvePattern', v)} label="Line pattern" />
              </SettingRow>
            )}
            {matches('Connect as function relation') && (
              <SettingRow label="Connect points as" desc="Function sorts by X; Relation preserves click order." modified={isModified('curveKind')} onReset={() => resetField('curveKind')}>
                <PillGroup options={[{ id: 'function', label: 'Function' }, { id: 'relation', label: 'Relation' }]} value={values.curveKind} onChange={v => setField('curveKind', v)} label="Connect points as" />
              </SettingRow>
            )}
            {values.presets.length > 0 && (
              <div className="setting-row is-full">
                <div className="setting-info">
                  <strong>Saved style presets</strong>
                  <small>Named curve styles saved from Manual Digitization.</small>
                  <div className="preset-tags">
                    {values.presets.map(p => (
                      <span className="preset-tag" key={p.name}>
                        <span>{p.name}</span>
                        <button type="button" aria-label={`Remove ${p.name}`} onClick={() => save({ ...values, presets: values.presets.filter(v => v !== p) })}>
                          <Trash2 size={13} />
                        </button>
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {activeTab === 'coordinates' && (
          <div className="deck-grid">
            {matches('Coordinate system cartesian floating polar scale bar') && (
              <SettingRow label="Coordinate mode" desc="Default system for new graphs." modified={isModified('coordMode')} onReset={() => resetField('coordMode')}>
                <PillGroup options={COORD_MODES} value={values.coordMode} onChange={v => setField('coordMode', v)} label="Coordinate mode" />
              </SettingRow>
            )}
            {matches('Polar angle unit degree radian clockwise') && (
              <SettingRow label="Polar angles" desc="Angle unit and clockwise direction." modified={isModified('angleUnit', 'clockwise')} onReset={() => resetField('angleUnit', 'clockwise')}>
                <PillGroup options={[{ id: 'deg', label: 'Deg' }, { id: 'rad', label: 'Rad' }]} value={values.angleUnit} onChange={v => setField('angleUnit', v)} label="Angle unit" />
                <Toggle checked={values.clockwise} onChange={v => setField('clockwise', v)} label="Clockwise angles" />
              </SettingRow>
            )}
            {matches('X axis scale linear log date dms') && (
              <SettingRow label="X / R axis scale" desc="Default horizontal or radial scale." modified={isModified('scaleX')} onReset={() => resetField('scaleX')}>
                <PillGroup options={AXIS_SCALES} value={values.scaleX} onChange={v => setField('scaleX', v)} label="X axis scale" />
              </SettingRow>
            )}
            {matches('Y axis scale linear log date dms') && (
              <SettingRow label="Y / θ axis scale" desc="Default vertical axis scale." modified={isModified('scaleY')} onReset={() => resetField('scaleY')}>
                <PillGroup options={AXIS_SCALES} value={values.scaleY} onChange={v => setField('scaleY', v)} label="Y axis scale" />
              </SettingRow>
            )}
            {matches('Axes Checker color width') && (
              <SettingRow label="Axes Checker style" desc="Color and line width for axis verification." modified={isModified('checkerColor', 'checkerWidth')} onReset={() => resetField('checkerColor', 'checkerWidth')}>
                <label className="color-control">
                  <input type="color" value={values.checkerColor} onChange={e => setField('checkerColor', e.target.value)} />
                  <code>{values.checkerColor}</code>
                </label>
                <NumberSetting id="pref-checker-w" value={values.checkerWidth} min={1} max={6} step={1} change={v => setField('checkerWidth', v)} />
              </SettingRow>
            )}
            {matches('Show calibrated grid visible') && (
              <SettingRow label="Show calibrated grid" desc="Display grid lines automatically after calibration." modified={isModified('visible')} onReset={() => resetField('visible')}>
                <Toggle checked={values.visible} onChange={v => setField('visible', v)} label="Show calibrated grid" />
              </SettingRow>
            )}
            {matches('Grid color') && (
              <SettingRow label="Grid color" htmlFor="pref-color" desc="Tint used for calibrated grid lines." modified={isModified('color')} onReset={() => resetField('color')}>
                <label className="color-control">
                  <input id="pref-color" type="color" value={values.color} onChange={e => setField('color', e.target.value)} />
                  <code>{values.color}</code>
                </label>
              </SettingRow>
            )}
            {matches('X step Y step grid') && (
              <SettingRow label="Grid step (X / Y)" desc="Data units, log decades or date seconds." modified={isModified('x', 'y')} onReset={() => resetField('x', 'y')}>
                <NumberSetting id="pref-x" value={values.x} min={1e-9} max={1e15} step="any" change={v => setField('x', v)} />
                <NumberSetting id="pref-y" value={values.y} min={1e-9} max={1e15} step="any" change={v => setField('y', v)} />
              </SettingRow>
            )}
          </div>
        )}

        {activeTab === 'canvas' && (
          <div className="deck-grid">
            {matches('Snap tolerance px magnetic guide') && (
              <SettingRow label="Snap tolerance (px)" htmlFor="pref-snap" desc="Magnetic lock radius for guides & grid (2–24 px)." modified={isModified('snapTolerance')} onReset={() => resetField('snapTolerance')}>
                <TickSlider min={2} max={24} value={values.snapTolerance} onChange={v => setField('snapTolerance', v)} label="Snap tolerance" />
                <NumberSetting id="pref-snap" value={values.snapTolerance} min={2} max={24} step={1} change={v => setField('snapTolerance', v)} />
              </SettingRow>
            )}
            {matches('Zoom wheel sensitivity step') && (
              <SettingRow label="Wheel zoom factor" htmlFor="pref-zoom" desc="Scale multiplier per mouse wheel tick (1.05–1.60)." modified={isModified('zoomStep')} onReset={() => resetField('zoomStep')}>
                <TickSlider min={1.05} max={1.6} step={0.05} value={values.zoomStep} onChange={v => setField('zoomStep', v)} label="Zoom factor" />
                <NumberSetting id="pref-zoom" value={values.zoomStep} min={1.05} max={1.6} step={0.05} change={v => setField('zoomStep', v)} />
              </SettingRow>
            )}
            {matches('Canvas surface background dark light grid') && (
              <SettingRow label="Studio canvas surface" desc="Dark surface improves contrast around bright plots." modified={isModified('canvasSurface')} onReset={() => resetField('canvasSurface')}>
                <PillGroup options={[{ id: 'grid', label: 'Dotted' }, { id: 'light', label: 'Light' }, { id: 'dark', label: 'Dark' }]} value={values.canvasSurface} onChange={v => setField('canvasSurface', v)} label="Studio canvas surface" />
              </SettingRow>
            )}
            {matches('Default image view original filtered hidden') && (
              <SettingRow label="Default image layer" desc="Initial background shown when opening a graph." modified={isModified('defaultBackground')} onReset={() => resetField('defaultBackground')}>
                <PillGroup options={[{ id: 'original', label: 'Original' }, { id: 'filtered', label: 'Filtered' }, { id: 'hidden', label: 'Hidden' }]} value={values.defaultBackground} onChange={v => setField('defaultBackground', v)} label="Default image layer" />
              </SettingRow>
            )}
            {matches('Interface density compact default comfortable font size scale') && (
              <SettingRow label="Interface density" desc="Adjust text scale for small laptops or large monitors." modified={isModified('uiDensity')} onReset={() => resetField('uiDensity')}>
                <PillGroup options={[{ id: 'compact', label: 'Compact' }, { id: 'default', label: 'Default' }, { id: 'comfortable', label: 'Comfortable' }]} value={values.uiDensity} onChange={v => setField('uiDensity', v)} label="Interface density" />
              </SettingRow>
            )}
            {matches('Reduce motion animation accessibility') && (
              <SettingRow label="Reduce motion" desc="Disable fluid waves and page transitions across the app." modified={isModified('reduceMotion')} onReset={() => resetField('reduceMotion')}>
                <Toggle checked={values.reduceMotion} onChange={v => setField('reduceMotion', v)} label="Reduce motion" />
              </SettingRow>
            )}
          </div>
        )}

        {activeTab === 'exports' && (
          <div className="deck-grid">
            {matches('Format csv tsv txt json gnuplot') && (
              <SettingRow label="Default format" desc="Pre-selected file format in Export." modified={isModified('format')} onReset={() => resetField('format')}>
                <PillGroup options={EXPORT_FORMATS} value={values.format} onChange={v => setField('format', v)} label="Export format" />
              </SettingRow>
            )}
            {matches('Delimiter comma semicolon tab space excel') && (
              <SettingRow label="CSV column delimiter" desc="Use Semicolon (;) for Turkish/European Excel." modified={isModified('delimiter')} onReset={() => resetField('delimiter')}>
                <PillGroup options={DELIMITERS} value={values.delimiter} onChange={v => setField('delimiter', v)} label="CSV delimiter" />
              </SettingRow>
            )}
            {matches('Significant digits precision') && (
              <SettingRow label="Significant digits" htmlFor="pref-precision" desc="Numeric precision for exported values (1–17)." modified={isModified('precision')} onReset={() => resetField('precision')}>
                <TickSlider min={1} max={17} value={values.precision} onChange={v => setField('precision', v)} label="Significant digits" />
                <NumberSetting id="pref-precision" value={values.precision} min={1} max={17} step={1} change={v => setField('precision', v)} />
              </SettingRow>
            )}
            {matches('Sampling mode original union grid interval') && (
              <SettingRow label="Default X sampling" desc="Raw points or resampled shared/grid X values." modified={isModified('sampling')} onReset={() => resetField('sampling')}>
                <PillGroup options={SAMPLING_MODES} value={values.sampling} onChange={v => setField('sampling', v)} label="Default sampling" />
              </SettingRow>
            )}
            {matches('Interpolation linear cubic') && (
              <SettingRow label="Interpolation" desc="Used when resampling curves onto shared X." modified={isModified('interpolation')} onReset={() => resetField('interpolation')}>
                <PillGroup options={[{ id: 'linear', label: 'Linear' }, { id: 'cubic', label: 'Cubic spline' }]} value={values.interpolation} onChange={v => setField('interpolation', v)} label="Interpolation" />
              </SettingRow>
            )}
            {matches('Missing value token NaN null NA blank') && (
              <SettingRow label="Missing value token" desc="Placeholder for gaps or unmatched rows." modified={isModified('missing')} onReset={() => resetField('missing')}>
                <PillGroup options={MISSING_TOKENS} value={values.missing} onChange={v => setField('missing', v)} label="Missing value token" />
              </SettingRow>
            )}
            {matches('Include text headers') && (
              <SettingRow label="Include text headers" desc="Add column names to exported tables." modified={isModified('headers')} onReset={() => resetField('headers')}>
                <Toggle checked={values.headers} onChange={v => setField('headers', v)} label="Include text headers" />
              </SettingRow>
            )}
            {matches('Include units in headers') && (
              <SettingRow label="Include axis units" desc="Append calibrated units to column headers." modified={isModified('headerUnits')} onReset={() => resetField('headerUnits')}>
                <Toggle checked={values.headerUnits} onChange={v => setField('headerUnits', v)} label="Include axis units" />
              </SettingRow>
            )}
            {matches('Combined table') && (
              <SettingRow label="Combine curves in one table" desc="Merge curves side-by-side instead of blocks." modified={isModified('combined')} onReset={() => resetField('combined')}>
                <Toggle checked={values.combined} onChange={v => setField('combined', v)} label="Combine curves" />
              </SettingRow>
            )}
            {matches('Extrapolate endpoints') && (
              <SettingRow label="Allow extrapolation" desc="Extend resampled values outside X bounds." modified={isModified('extrapolate')} onReset={() => resetField('extrapolate')}>
                <Toggle checked={values.extrapolate} onChange={v => setField('extrapolate', v)} label="Allow extrapolation" />
              </SettingRow>
            )}
            {matches('PDF Report theme editorial monochrome technical') && (
              <SettingRow label="Default PDF report style" desc="Starting print theme used in Report Generator." modified={isModified('reportTheme')} onReset={() => resetField('reportTheme')} full>
                <PillGroup
                  options={[
                    { id: 'editorial', label: 'Editorial' },
                    { id: 'monochrome', label: 'Academic B&W' },
                    { id: 'technical', label: 'Technical Slate' },
                  ]}
                  value={values.reportTheme || 'editorial'}
                  onChange={v => setField('reportTheme', v)}
                  label="Default PDF report style"
                />
              </SettingRow>
            )}
          </div>
        )}

        {activeTab === 'shortcuts' && (
          <div className="shortcut-groups">
            {SHORTCUT_GROUPS.map(group => (
              <div className="shortcut-group" key={group.title}>
                <h3>{group.title}</h3>
                <div className="shortcut-list">
                  {group.items.map(item => (
                    <div className="shortcut-row" key={item.desc}>
                      <span>{item.desc}</span>
                      <span className="shortcut-keys">
                        {item.keys.map((k, i) => (
                          <span key={k} className="shortcut-key-wrap">
                            {i > 0 && <span className="shortcut-plus">+</span>}
                            <kbd>{k}</kbd>
                          </span>
                        ))}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}

        {activeTab === 'backup' && (
          <>
            <div className="share-box">
              <div className="share-box-head">
                <h3>My custom profiles</h3>
                <p>Save your entire configuration as a named workspace profile and switch with one click.</p>
              </div>
              <div className="share-row">
                <input
                  className="share-input"
                  type="text"
                  maxLength={32}
                  placeholder="Profile name (e.g. Thesis Plots, Lab Oscilloscope)"
                  aria-label="Custom profile name"
                  value={profileName}
                  onChange={e => setProfileName(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter' && profileName.trim()) saveCustomProfile() }}
                />
                <button type="button" className="settings-btn settings-btn-primary" disabled={!profileName.trim()} onClick={saveCustomProfile}>
                  Save profile
                </button>
              </div>
              {customProfiles.length > 0 && (
                <div className="custom-profile-list">
                  {customProfiles.map(prof => (
                    <div className="custom-profile-item" key={prof.name}>
                      <strong>{prof.name}</strong>
                      <div className="custom-profile-actions">
                        <button type="button" className="settings-btn" onClick={() => save(sanitizePreferences(prof.values), true)}>Apply</button>
                        <button
                          type="button"
                          className="settings-btn"
                          title="Copy this profile's share code"
                          onClick={() => { navigator.clipboard?.writeText(prof.code).catch(() => {}); setCodeSuccess(`Copied code for "${prof.name}"`) }}
                        >
                          <Copy size={13} />
                          <span>Code</span>
                        </button>
                        <button type="button" className="settings-btn settings-btn-danger" aria-label={`Delete ${prof.name}`} onClick={() => deleteCustomProfile(prof.name)}>
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="share-box">
              <div className="share-box-head">
                <h3>Share settings with a code</h3>
                <p>Send this code to a teammate so they can load your exact defaults in one click, or paste a code you received.</p>
              </div>
              <div className="share-row">
                <input className="share-input" type="text" readOnly value={shareCode} aria-label="Your settings share code" onFocus={e => e.target.select()} />
                <button
                  type="button"
                  className="settings-btn"
                  onClick={() => {
                    navigator.clipboard?.writeText(shareCode).catch(() => {})
                    setShareCopied(true)
                    setTimeout(() => setShareCopied(false), 1400)
                  }}
                >
                  {shareCopied ? <Check size={15} /> : <Share2 size={15} />}
                  <span>{shareCopied ? 'Code copied' : 'Copy code'}</span>
                </button>
              </div>
              <div className="share-row">
                <input
                  className="share-input"
                  type="text"
                  placeholder="Paste share code here (FG1-...)"
                  aria-label="Enter share code"
                  value={codeInput}
                  onChange={e => { setCodeInput(e.target.value); setCodeSuccess(''); setCodeError('') }}
                  onKeyDown={e => { if (e.key === 'Enter' && codeInput.trim()) applyShareCode() }}
                />
                <button type="button" className="settings-btn settings-btn-primary" disabled={!codeInput.trim()} onClick={applyShareCode}>
                  Apply code
                </button>
              </div>
              {codeSuccess && <p className="share-feedback" role="status">{codeSuccess}</p>}
              {codeError && <p className="settings-alert" role="alert">{codeError}</p>}
            </div>

            <div className="backup-grid">
              <div className="backup-card">
                <strong>Save preferences file</strong>
                <p>Download all extraction, curve, coordinate, canvas and export defaults as portable JSON.</p>
                <a
                  className="settings-btn"
                  download="flowing-preferences.json"
                  href={'data:application/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(values, null, 2))}
                >
                  <Download size={15} aria-hidden="true" />
                  <span>Download JSON</span>
                </a>
              </div>
              <div className="backup-card">
                <strong>Load preferences file</strong>
                <p>Validate via the Python API and import a saved Flowing Graphia preferences JSON file.</p>
                <input
                  ref={importInput}
                  hidden
                  type="file"
                  accept=".json"
                  onChange={e => {
                    restore(e.target.files?.[0])
                    e.target.value = ''
                  }}
                />
                <button type="button" className="settings-btn" onClick={() => importInput.current?.click()}>
                  <Upload size={15} aria-hidden="true" />
                  <span>Import JSON</span>
                </button>
              </div>
            </div>
            <div className="danger-zone">
              <div>
                <strong>Reset all defaults</strong>
                <p>Restores factory settings across all categories and clears saved style presets.</p>
              </div>
              <button type="button" className="settings-btn settings-btn-danger" onClick={confirmReset}>
                <RotateCcw size={15} aria-hidden="true" />
                <span>Reset defaults</span>
              </button>
            </div>
          </>
        )}

        {activeTab === 'guide' && (
          <>
            <Tutorial restart />
            <div className="guide-grid">
              {GUIDE_TOPICS.map(topic => (
                <div className="guide-card" key={topic.title}>
                  {topic.to ? <Link to={topic.to} onClick={guardNavigation}>{topic.title}</Link> : <strong>{topic.title}</strong>}
                  <p>{topic.text}</p>
                </div>
              ))}
            </div>
          </>
        )}
        </>
        )}
          </section>
        </div>
      </div>
    </main>
  )
}
