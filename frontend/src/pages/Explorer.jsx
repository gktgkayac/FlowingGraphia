import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Activity, ArrowLeft, ArrowRight, BarChart3, Check, ChevronDown, Code2, Copy, Download,
  FileSpreadsheet, FolderOpen, GitCompare, Mountain, Package, ShieldCheck, Sigma, Sparkles,
  Table2, TrendingUp, Upload, AlertTriangle, Waves, X,
} from 'lucide-react'
import { post, ProjectBar, changePage, request, WorkspaceHistory } from './Projects'
import { preferences, gridDefaults } from './Preferences'
import { Field, useManual, useTableWindow } from './Manual'
import useScience from './Science'
import SignalLabPanel from '../components/SignalLabPanel'
import './explorer.css'

function buildCodeSnippet(lang, curve, values, axes, units) {
  const xs = values.map(v => Number(v[0].toPrecision(7)))
  const ys = values.map(v => Number(v[1].toPrecision(7)))
  const xl = `${axes[0]}${units[0] ? ` (${units[0]})` : ''}`
  const yl = `${axes[1]}${units[1] ? ` (${units[1]})` : ''}`
  const title = curve.name.replace(/"/g, '\\"')
  if (lang === 'python') {
    return [
      'import numpy as np',
      'import matplotlib.pyplot as plt',
      '',
      `x = np.array([${xs.join(', ')}])`,
      `y = np.array([${ys.join(', ')}])`,
      '',
      'plt.figure(figsize=(8, 4.8))',
      `plt.plot(x, y, '-o', color='${curve.color || '#2563eb'}', markersize=4, label="${title}")`,
      `plt.xlabel("${xl}")`,
      `plt.ylabel("${yl}")`,
      `plt.title("${title} — Digitized with Flowing Graphia")`,
      'plt.grid(True, alpha=0.3)',
      'plt.legend()',
      'plt.tight_layout()',
      'plt.show()',
    ].join('\n')
  }
  if (lang === 'matlab') {
    return [
      `% ${title} — Digitized with Flowing Graphia`,
      `x = [${xs.join(', ')}];`,
      `y = [${ys.join(', ')}];`,
      '',
      'figure;',
      `plot(x, y, '-o', 'LineWidth', 1.6, 'MarkerSize', 4);`,
      `xlabel('${xl.replace(/'/g, "''")}');`,
      `ylabel('${yl.replace(/'/g, "''")}');`,
      `title('${title.replace(/'/g, "''")}');`,
      'grid on;',
    ].join('\n')
  }
  return [
    '# Digitized with Flowing Graphia',
    'library(ggplot2)',
    `df <- data.frame(x = c(${xs.join(', ')}), y = c(${ys.join(', ')}))`,
    '',
    'ggplot(df, aes(x = x, y = y)) +',
    `  geom_line(color = "${curve.color || '#2563eb'}", linewidth = 0.9) +`,
    `  geom_point(color = "${curve.color || '#2563eb'}", size = 1.8) +`,
    `  labs(title = "${title}", x = "${xl}", y = "${yl}") +`,
    '  theme_minimal()',
  ].join('\n')
}

function computeSignalTelemetry(values) {
  if (!values || values.length < 2) return null
  const sorted = [...values].sort((a, b) => a[0] - b[0])
  let area = 0
  for (let i = 1; i < sorted.length; i++) {
    area += 0.5 * (sorted[i][1] + sorted[i - 1][1]) * (sorted[i][0] - sorted[i - 1][0])
  }
  const ys = values.map(v => v[1])
  const xs = values.map(v => v[0])
  const spanX = Math.max(...xs) - Math.min(...xs)
  const peakToPeak = Math.max(...ys) - Math.min(...ys)
  // Local jump outlier detection (> 2.6 sigma)
  const diffs = []
  for (let i = 1; i < values.length; i++) diffs.push(Math.abs(values[i][1] - values[i - 1][1]))
  const meanD = diffs.reduce((s, d) => s + d, 0) / Math.max(1, diffs.length)
  const stdD = Math.sqrt(diffs.reduce((s, d) => s + (d - meanD) ** 2, 0) / Math.max(1, diffs.length))
  const outliers = new Set()
  if (stdD > 0) {
    for (let i = 1; i < values.length - 1; i++) {
      const prev = Math.abs(values[i][1] - values[i - 1][1])
      const next = Math.abs(values[i + 1][1] - values[i][1])
      if (prev > meanD + 2.6 * stdD && next > meanD + 2.6 * stdD) outliers.add(i)
    }
  }
  const fmt = n => Number(n.toPrecision(4)).toString()
  return { area: fmt(area), peakToPeak: fmt(peakToPeak), spanX: fmt(spanX), outliers }
}

function fmtSig4(n) {
  if (!Number.isFinite(n)) return '—'
  const a = Math.abs(n)
  if (a === 0) return '0'
  if (a >= 1e5 || a < 1e-3) return n.toExponential(2)
  return Number(n.toPrecision(4)).toString()
}

// Feature #1: Auto Peak / Valley & Full Width at Half Maximum (FWHM) Detector
function detectPeaksAndFWHM(values) {
  if (!values || values.length < 3) return { peaks: [], valleys: [] }
  const pts = values
    .filter(p => Number.isFinite(p[0]) && Number.isFinite(p[1]))
    .slice()
    .sort((a, b) => a[0] - b[0])
  if (pts.length < 3) return { peaks: [], valleys: [] }
  const ys = pts.map(p => p[1])
  const yMin = Math.min(...ys)
  const yMax = Math.max(...ys)
  const span = yMax - yMin
  if (span <= 0) return { peaks: [], valleys: [] }
  const minProm = span * 0.045
  const win = pts.length >= 16 ? 2 : 1
  const peaks = []
  const valleys = []

  for (let i = win; i < pts.length - win; i++) {
    const y = pts[i][1]
    let isMax = true, isMin = true
    for (let k = 1; k <= win; k++) {
      if (y < pts[i - k][1] || y <= pts[i + k][1]) isMax = false
      if (y > pts[i - k][1] || y >= pts[i + k][1]) isMin = false
    }
    if (isMax) {
      let leftMin = y
      for (let j = i - 1; j >= 0; j--) {
        if (pts[j][1] < leftMin) leftMin = pts[j][1]
        if (pts[j][1] > y) break
      }
      let rightMin = y
      for (let j = i + 1; j < pts.length; j++) {
        if (pts[j][1] < rightMin) rightMin = pts[j][1]
        if (pts[j][1] > y) break
      }
      const base = Math.max(leftMin, rightMin)
      const prom = y - base
      if (prom >= minProm) {
        const yHalf = base + prom * 0.5
        let xLeft = null, xRight = null
        for (let j = i; j > 0; j--) {
          if (pts[j][1] >= yHalf && pts[j - 1][1] <= yHalf) {
            const dy = pts[j][1] - pts[j - 1][1]
            const t = dy !== 0 ? (yHalf - pts[j - 1][1]) / dy : 0
            xLeft = pts[j - 1][0] + t * (pts[j][0] - pts[j - 1][0])
            break
          }
        }
        for (let j = i; j < pts.length - 1; j++) {
          if (pts[j][1] >= yHalf && pts[j + 1][1] <= yHalf) {
            const dy = pts[j + 1][1] - pts[j][1]
            const t = dy !== 0 ? (yHalf - pts[j][1]) / dy : 0
            xRight = pts[j][0] + t * (pts[j + 1][0] - pts[j][0])
            break
          }
        }
        const fwhm = xLeft !== null && xRight !== null ? Math.abs(xRight - xLeft) : null
        peaks.push({ x: pts[i][0], y, prominence: prom, yHalf, xLeft, xRight, fwhm })
      }
    } else if (isMin) {
      let leftMax = y
      for (let j = i - 1; j >= 0; j--) {
        if (pts[j][1] > leftMax) leftMax = pts[j][1]
        if (pts[j][1] < y) break
      }
      let rightMax = y
      for (let j = i + 1; j < pts.length; j++) {
        if (pts[j][1] > rightMax) rightMax = pts[j][1]
        if (pts[j][1] < y) break
      }
      const prom = Math.min(leftMax, rightMax) - y
      if (prom >= minProm) valleys.push({ x: pts[i][0], y, prominence: prom })
    }
  }
  peaks.sort((a, b) => b.prominence - a.prominence)
  valleys.sort((a, b) => b.prominence - a.prominence)
  return { peaks: peaks.slice(0, 12), valleys: valleys.slice(0, 8) }
}

// Feature #3: External CSV Parser + Interpolated RMSE / MAE / R² / Max Dev Comparator
function parseExternalCsv(text) {
  const pts = []
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const parts = line.split(/[,\t;]+/).map(s => s.trim())
    if (parts.length < 2) continue
    const x = Number(parts[0]), y = Number(parts[1])
    if (Number.isFinite(x) && Number.isFinite(y)) pts.push([x, y])
  }
  pts.sort((a, b) => a[0] - b[0])
  return pts
}

function compareWithReference(refValues, extPts) {
  if (!refValues?.length || !extPts?.length) return null
  const ref = refValues
    .filter(p => Number.isFinite(p[0]) && Number.isFinite(p[1]))
    .slice()
    .sort((a, b) => a[0] - b[0])
  if (ref.length < 2) return null
  const xMin = ref[0][0], xMax = ref[ref.length - 1][0]
  const pairs = []
  let j = 0
  for (const [ex, ey] of extPts) {
    if (ex < xMin || ex > xMax) continue
    while (j < ref.length - 2 && ref[j + 1][0] < ex) j++
    const [x0, y0] = ref[j]
    const [x1, y1] = ref[j + 1]
    const t = x1 !== x0 ? (ex - x0) / (x1 - x0) : 0
    const ry = y0 + t * (y1 - y0)
    pairs.push({ x: ex, ey, ry, err: ey - ry })
  }
  if (!pairs.length) return { overlap: 0 }
  const n = pairs.length
  let sse = 0, sae = 0, maxDev = -1, maxAtX = pairs[0].x
  const meanY = pairs.reduce((s, p) => s + p.ey, 0) / n
  let sst = 0
  for (const p of pairs) {
    const ae = Math.abs(p.err)
    sse += p.err * p.err
    sae += ae
    sst += (p.ey - meanY) ** 2
    if (ae > maxDev) { maxDev = ae; maxAtX = p.x }
  }
  return {
    overlap: n,
    rmse: Math.sqrt(sse / n),
    mae: sae / n,
    r2: sst > 0 ? 1 - sse / sst : 1,
    maxDev,
    maxAtX,
  }
}

const UNIT_FAMILIES = {
  temp: {
    label: 'Temperature',
    units: {
      '°C': { toBase: v => v + 273.15, fromBase: v => v - 273.15 },
      K: { toBase: v => v, fromBase: v => v },
      '°F': { toBase: v => (v - 32) * (5 / 9) + 273.15, fromBase: v => (v - 273.15) * (9 / 5) + 32 },
    },
  },
  time: {
    label: 'Time',
    units: {
      'µs': { toBase: v => v * 1e-6, fromBase: v => v * 1e6 },
      ms: { toBase: v => v * 1e-3, fromBase: v => v * 1e3 },
      s: { toBase: v => v, fromBase: v => v },
      min: { toBase: v => v * 60, fromBase: v => v / 60 },
      h: { toBase: v => v * 3600, fromBase: v => v / 3600 },
    },
  },
  length: {
    label: 'Length',
    units: {
      nm: { toBase: v => v * 1e-9, fromBase: v => v * 1e9 },
      'µm': { toBase: v => v * 1e-6, fromBase: v => v * 1e6 },
      mm: { toBase: v => v * 1e-3, fromBase: v => v * 1e3 },
      cm: { toBase: v => v * 1e-2, fromBase: v => v * 1e2 },
      m: { toBase: v => v, fromBase: v => v },
    },
  },
  voltage: {
    label: 'Voltage',
    units: {
      'µV': { toBase: v => v * 1e-6, fromBase: v => v * 1e6 },
      mV: { toBase: v => v * 1e-3, fromBase: v => v * 1e3 },
      V: { toBase: v => v, fromBase: v => v },
      kV: { toBase: v => v * 1e3, fromBase: v => v * 1e-3 },
    },
  },
  pressure: {
    label: 'Pressure',
    units: {
      Pa: { toBase: v => v, fromBase: v => v },
      kPa: { toBase: v => v * 1e3, fromBase: v => v * 1e-3 },
      MPa: { toBase: v => v * 1e6, fromBase: v => v * 1e-6 },
      GPa: { toBase: v => v * 1e9, fromBase: v => v * 1e-9 },
      bar: { toBase: v => v * 1e5, fromBase: v => v * 1e-5 },
    },
  },
  freq: {
    label: 'Frequency',
    units: {
      Hz: { toBase: v => v, fromBase: v => v },
      kHz: { toBase: v => v * 1e3, fromBase: v => v * 1e-3 },
      MHz: { toBase: v => v * 1e6, fromBase: v => v * 1e-6 },
      GHz: { toBase: v => v * 1e9, fromBase: v => v * 1e-9 },
    },
  },
  angle: {
    label: 'Angle',
    units: {
      deg: { toBase: v => v * (Math.PI / 180), fromBase: v => v * (180 / Math.PI) },
      rad: { toBase: v => v, fromBase: v => v },
    },
  },
}

function Chart({ result, curve, system, axes, lines, setLines, selected, selectPoint, mean }) {
  const [copiedCsv, setCopiedCsv] = useState(false)
  const [copiedPeaks, setCopiedPeaks] = useState(false)
  const [showPeaks, setShowPeaks] = useState(false)
  const [showUncert, setShowUncert] = useState(false)
  const [showUnits, setShowUnits] = useState(false)
  const [unitAxis, setUnitAxis] = useState('y')
  const [unitFam, setUnitFam] = useState('voltage')
  const [unitFrom, setUnitFrom] = useState('mV')
  const [unitTo, setUnitTo] = useState('V')
  const [showAudit, setShowAudit] = useState(false)
  const [auditData, setAuditData] = useState(null)
  const [showWhatIf, setShowWhatIf] = useState(false)
  const [whatMode, setWhatMode] = useState('forward')
  const [whatTarget, setWhatTarget] = useState('')
  const [whatResult, setWhatResult] = useState(null)
  const [pixelSigma, setPixelSigma] = useState(0.5)
  const [uncertData, setUncertData] = useState(null)
  const [extCsv, setExtCsv] = useState(null) // { name, points }
  const [extErr, setExtErr] = useState('')
  const [codeLang, setCodeLang] = useState('')
  const [copiedCode, setCopiedCode] = useState(false)
  const [hoverIdx, setHoverIdx] = useState(-1)
  const draggingRef = useRef(false)
  const csvInputRef = useRef(null)
  const { values, derived, breaks } = result

  useEffect(() => {
    if (!showUncert || !curve?.points?.length || !system) {
      setUncertData(null)
      return
    }
    const ctrl = new AbortController()
    post('uncertainty', {
      points: curve.points,
      system,
      pixel_sigma: pixelSigma,
    }, ctrl.signal)
      .then(r => r.json())
      .then(d => { if (!ctrl.signal.aborted) setUncertData(d) })
      .catch(() => { if (!ctrl.signal.aborted) setUncertData(null) })
    return () => ctrl.abort()
  }, [showUncert, pixelSigma, curve?.points, system])

  useEffect(() => {
    if (!showAudit || !values.length) {
      setAuditData(null)
      return
    }
    const ctrl = new AbortController()
    post('data-audit', {
      x: values.map(v => v[0]),
      y: values.map(v => v[1]),
      system,
    }, ctrl.signal)
      .then(r => r.json())
      .then(d => { if (!ctrl.signal.aborted) setAuditData(d) })
      .catch(() => {})
    return () => ctrl.abort()
  }, [showAudit, values, system])

  async function runWhatIfQuery(nextMode = whatMode, nextVal = whatTarget) {
    const num = Number(nextVal)
    if (!Number.isFinite(num) || !values.length) {
      setWhatResult(null)
      return
    }
    try {
      const res = await post('what-if', {
        x: values.map(v => v[0]),
        y: values.map(v => v[1]),
        mode: nextMode,
        target: num,
      })
      setWhatResult(await res.json())
    } catch {
      setWhatResult(null)
    }
  }

  function downloadUncertCsv() {
    if (!uncertData?.points?.length) return
    const rows = [`"${axes[0]}","${axes[1]}","±Δ${axes[0]}","±Δ${axes[1]}"`]
    for (const [xv, yv, dx, dy] of uncertData.points) {
      rows.push(`${xv},${yv},${dx},${dy}`)
    }
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${(curve?.name || 'curve').replace(/\s+/g, '_')}_uncertainty.csv`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const sig = computeSignalTelemetry(values)
  const peakData = showPeaks ? detectPeaksAndFWHM(values) : null
  const extStats = extCsv ? compareWithReference(values, extCsv.points) : null
  const rows = values.concat(derived, extCsv ? extCsv.points : [])
  const scales = system.mode === 'polar' ? ['linear', 'linear'] : [system.sx, system.sy]
  const units = [system.xUnit, system.mode === 'polar' ? system.unit : system.yUnit]
  const dimensions = scales.map((scale, axis) => {
    const log = scale === 'log' && rows.every(row => row[axis] > 0)
    const transform = log ? Math.log10 : n => n
    const low = transform(rows.reduce((n, row) => Math.min(n, row[axis]), Infinity))
    const high = transform(rows.reduce((n, row) => Math.max(n, row[axis]), -Infinity))
    const ratios = low === high ? [.5] : [0, .25, .5, .75, 1]
    const ticks = ratios.map(t => {
      const n = low + (high - low) * t
      const raw = log ? 10 ** n : n
      const date = scale === 'date' && new Date(raw * 1000)
      const number = Number(raw.toPrecision(4)).toString()
      const label = date && Number.isFinite(date.getTime())
        ? date.toISOString().slice(0, 19).replace('T', ' ')
        : (number.length > 9 ? raw.toExponential(3) : number) + (scale === 'dms' ? '°' : '')
      return { t, label }
    })
    return {
      ticks,
      position: n => low === high ? .5 : (transform(n) - low) / (high - low),
      title: [axes[axis], units[axis], log && 'log', scale === 'date' && 'UTC'].filter(Boolean).join(' · '),
    }
  })
  const [x, y] = dimensions
  const point = ([a, b]) => [108 + 520 * x.position(a), 306 - 284 * y.position(b)]
  const plot = values.map(point)
  const activeIdx = hoverIdx >= 0 && hoverIdx < plot.length ? hoverIdx : selected
  const current = plot[activeIdx]

  function findNearest(event, maxDist = 42) {
    const matrix = event.currentTarget.getScreenCTM()
    if (!matrix || !plot.length) return -1
    // First check exact 2D proximity; if dragging/hovering inside plot area, snap by nearest X for buttery scrubbing
    let nearest = -1, bestD = maxDist
    plot.forEach(([px, py], i) => {
      const sx = matrix.a * px + matrix.e
      const sy = matrix.d * py + matrix.f
      const d = Math.hypot(sx - event.clientX, sy - event.clientY)
      if (d < bestD) { bestD = d; nearest = i }
    })
    if (nearest >= 0) return nearest
    // Fallback: nearest X inside the chart frame [108..628]
    const svgX = (event.clientX - matrix.e) / matrix.a
    const svgY = (event.clientY - matrix.f) / matrix.d
    if (svgX >= 96 && svgX <= 640 && svgY >= 12 && svgY <= 318) {
      let bestDx = Infinity
      plot.forEach(([px], i) => {
        const dx = Math.abs(px - svgX)
        if (dx < bestDx) { bestDx = dx; nearest = i }
      })
    }
    return nearest
  }

  function onChartPointerDown(event) {
    if (event.button !== 0) return
    draggingRef.current = true
    event.currentTarget.setPointerCapture?.(event.pointerId)
    const idx = findNearest(event, 60)
    if (idx >= 0) {
      setHoverIdx(idx)
      selectPoint(idx)
    }
  }

  function onChartPointerMove(event) {
    const idx = findNearest(event, 48)
    setHoverIdx(idx)
    if (draggingRef.current && idx >= 0) {
      selectPoint(idx)
    }
  }

  function onChartPointerUp(event) {
    if (draggingRef.current) {
      draggingRef.current = false
      event.currentTarget.releasePointerCapture?.(event.pointerId)
    }
  }

  function copyQuickCsv() {
    const header = `${axes[0]}${units[0] ? ` (${units[0]})` : ''},${axes[1]}${units[1] ? ` (${units[1]})` : ''}`
    const body = result.labels.map(pair => pair.join(',')).join('\n')
    navigator.clipboard?.writeText(`${header}\n${body}`).catch(() => {})
    setCopiedCsv(true)
    setTimeout(() => setCopiedCsv(false), 1400)
  }

  function copyPeaksCsv() {
    if (!peakData) return
    const linesOut = ['type,x,y,prominence,fwhm']
    for (const p of peakData.peaks) {
      linesOut.push(`peak,${p.x},${p.y},${p.prominence},${p.fwhm ?? ''}`)
    }
    for (const v of peakData.valleys) {
      linesOut.push(`valley,${v.x},${v.y},${v.prominence},`)
    }
    navigator.clipboard?.writeText(linesOut.join('\n')).catch(() => {})
    setCopiedPeaks(true)
    setTimeout(() => setCopiedPeaks(false), 1500)
  }

  async function onUploadOverlayCsv(file) {
    if (!file) return
    setExtErr('')
    try {
      const text = await file.text()
      const points = parseExternalCsv(text)
      if (points.length < 2) {
        setExtErr('Need at least 2 numeric X,Y rows in CSV/TSV.')
        return
      }
      setExtCsv({ name: file.name, points })
    } catch {
      setExtErr('Could not read CSV file.')
    }
  }

  const safe = !curve.breaks?.length || breaks.length > 0
  const line = points => points.map(pair => pair.join(',')).join(' ')

  return (
    <section className="exp-panel exp-chart-panel">
      <div className="exp-panel-head">
        <div className="exp-panel-title">
          <TrendingUp size={15} />
          <h2>Reconstructed Plot</h2>
          <span className="exp-curve-pill">
            <i style={{ background: curve.color }} />
            {curve.name}
          </span>
        </div>
        <div className="exp-chart-actions">
          <label className="exp-inline-check">
            <input type="checkbox" checked={safe && lines} disabled={!safe} onChange={e => setLines(e.target.checked)} />
            <span>Connect</span>
          </label>
          <button
            type="button"
            className={`exp-btn exp-btn-sm${showPeaks ? ' is-active-pill' : ''}`}
            onClick={() => setShowPeaks(v => !v)}
            title="Auto-detect local peaks, valleys & Full Width at Half Maximum (FWHM)"
          >
            <Mountain size={13} />
            <span>Peaks &amp; FWHM</span>
          </button>
          <button
            type="button"
            className={`exp-btn exp-btn-sm${showUncert ? ' is-active-pill' : ''}`}
            onClick={() => setShowUncert(v => !v)}
            title="Compute pixel-resolution & Jacobian calibration uncertainty band (±Δx, ±Δy)"
          >
            <ShieldCheck size={13} />
            <span>±Δx, ±Δy</span>
          </button>
          <button
            type="button"
            className={`exp-btn exp-btn-sm${showUnits ? ' is-active-pill' : ''}`}
            onClick={() => setShowUnits(v => !v)}
            title="Convert X or Y axis physical units (°C↔K, ms↔s, mV↔V, MPa↔bar, Hz↔kHz, deg↔rad)"
          >
            <TrendingUp size={13} />
            <span>Units</span>
          </button>
          <button
            type="button"
            className={`exp-btn exp-btn-sm${showAudit ? ' is-active-pill' : ''}`}
            onClick={() => setShowAudit(v => !v)}
            title="Peer-Review Data Integrity Auditor (6 scientific quality checks & A+ grade)"
          >
            <Sparkles size={13} />
            <span>Audit</span>
          </button>
          <button
            type="button"
            className={`exp-btn exp-btn-sm${showWhatIf ? ' is-active-pill' : ''}`}
            onClick={() => setShowWhatIf(v => !v)}
            title="What-If Predictor (X → Y) & Inverse Solver (find all X where Y = target)"
          >
            <Sigma size={13} />
            <span>What-If</span>
          </button>
          <input
            hidden
            ref={csvInputRef}
            type="file"
            accept=".csv,.tsv,.txt"
            onChange={e => { onUploadOverlayCsv(e.target.files?.[0]); e.target.value = '' }}
          />
          <button
            type="button"
            className={`exp-btn exp-btn-sm${extCsv ? ' is-active-pill' : ''}`}
            onClick={() => csvInputRef.current?.click()}
            title="Overlay your own experimental CSV/TSV and compute RMSE, MAE & R²"
          >
            <Upload size={13} />
            <span>Overlay CSV</span>
          </button>
          <button type="button" className="exp-btn exp-btn-sm" onClick={copyQuickCsv} title="Copy displayed X,Y table as CSV">
            {copiedCsv ? <Check size={13} /> : <Copy size={13} />}
            <span>{copiedCsv ? 'Copied' : 'Copy CSV'}</span>
          </button>
          <button type="button" className="exp-btn exp-btn-sm" onClick={() => { setCopiedCode(false); setCodeLang('python') }} title="Generate ready-to-run Python, MATLAB or R plotting code">
            <Code2 size={13} />
            <span>Code</span>
          </button>
        </div>
      </div>

      <div className="exp-svg-stage">
        <svg
          viewBox="0 0 680 380"
          role="img"
          aria-label="Reconstructed graph in calibrated coordinates"
          onPointerDown={onChartPointerDown}
          onPointerMove={onChartPointerMove}
          onPointerUp={onChartPointerUp}
          onPointerLeave={() => { draggingRef.current = false; setHoverIdx(-1) }}
        >
          {x.ticks.map(({ t, label }) => (
            <g key={t} transform={'translate(' + (108 + 520 * t) + ' 0)'}>
              <path d="M0 22V306" className="exp-grid-line" />
              <text y="329" textAnchor="middle" className="exp-axis-tick">
                {label.split(' ').map((part, i) => <tspan key={i} x="0" dy={i * 15}>{part}</tspan>)}
              </text>
            </g>
          ))}
          {y.ticks.map(({ t, label }) => (
            <g key={t} transform={'translate(0 ' + (306 - 284 * t) + ')'}>
              <path d="M108 0H628" className="exp-grid-line" />
              <text x="100" y="5" textAnchor="end" className="exp-axis-tick">
                {label.split(' ').map((part, i) => <tspan key={i} x="100" dy={i * 15}>{part}</tspan>)}
              </text>
            </g>
          ))}
          <path d="M108 22V306H628" fill="none" className="exp-axis-frame" />
          <text x="368" y="370" textAnchor="middle" className="exp-axis-title">{x.title}</text>
          <text transform="translate(16 164) rotate(-90)" textAnchor="middle" className="exp-axis-title">{y.title}</text>
          {/* Digitization Uncertainty Confidence Band (±Δy) */}
          {showUncert && uncertData?.points?.length > 1 && (() => {
            const sorted = [...uncertData.points].sort((a, b) => a[0] - b[0])
            const upper = sorted.map(([xv, yv, , dy]) => point([xv, yv + dy]))
            const lower = sorted.slice().reverse().map(([xv, yv, , dy]) => point([xv, yv - dy]))
            const polyPts = [...upper, ...lower].map(([px, py]) => `${px.toFixed(1)},${Math.max(22, Math.min(306, py)).toFixed(1)}`).join(' ')
            return (
              <polygon
                pointerEvents="none"
                points={polyPts}
                fill={curve.color}
                fillOpacity="0.16"
                stroke={curve.color}
                strokeOpacity="0.35"
                strokeWidth="1"
                strokeDasharray="3 3"
              />
            )
          })()}
          {lines && safe && [0, ...breaks].map((start, i) => (
            <polyline
              key={start}
              fill="none"
              stroke={curve.color}
              strokeDasharray={curve.dashed ? '7 4' : ({ dot: '2 4', 'dash-dot': '7 3 2 3' })[curve.pattern]}
              points={line(plot.slice(start, breaks[i]))}
              strokeWidth={curve.stroke || 2}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ))}
          {plot.map(([cx, cy], i) => (
            <g key={result.indices[i]}>
              {sig?.outliers.has(i) && (
                <circle cx={cx} cy={cy} r="7.5" fill="rgba(245,158,11,0.22)" stroke="#f59e0b" strokeWidth="1.5" />
              )}
              <circle
                className="original-point"
                cx={cx}
                cy={cy}
                r="3.4"
                fill={!lines || !safe || curve.markers !== false || plot.length === 1 ? curve.color : 'transparent'}
              >
                <title>#{result.indices[i] + 1} · {result.labels[i].join(', ')}{sig?.outliers.has(i) ? ' (Potential spike)' : ''}</title>
              </circle>
            </g>
          ))}
          {!!derived.length && (
            <polyline
              pointerEvents="none"
              fill="none"
              stroke="#10b981"
              strokeWidth="2.2"
              strokeDasharray="6 3"
              points={line(derived.map(point))}
            />
          )}
          {/* Feature #3: Overlaid External Experimental CSV */}
          {extCsv && (
            <g pointerEvents="none">
              <polyline
                fill="none"
                stroke="#9333ea"
                strokeWidth="2.2"
                strokeDasharray="5 4"
                points={line(extCsv.points.map(point))}
              />
              {extCsv.points.slice(0, 180).map((p, idx) => {
                const [ex, ey] = point(p)
                return <circle key={idx} cx={ex} cy={ey} r="3" fill="#ffffff" stroke="#9333ea" strokeWidth="1.6" />
              })}
            </g>
          )}
          {/* Feature #1: Auto Peaks, Valleys & FWHM Calipers */}
          {peakData && (
            <g pointerEvents="none">
              {peakData.peaks.map((p, idx) => {
                const [px, py] = point([p.x, p.y])
                const hasFwhm = p.xLeft !== null && p.xRight !== null
                const [lx, ly] = hasFwhm ? point([p.xLeft, p.yHalf]) : [0, 0]
                const [rx] = hasFwhm ? point([p.xRight, p.yHalf]) : [0, 0]
                return (
                  <g key={`pk-${idx}`}>
                    {hasFwhm && (
                      <>
                        <line x1={lx} y1={ly} x2={rx} y2={ly} stroke="#e11d48" strokeWidth="1.8" strokeDasharray="3 2" />
                        <line x1={lx} y1={ly - 4} x2={lx} y2={ly + 4} stroke="#e11d48" strokeWidth="1.6" />
                        <line x1={rx} y1={ly - 4} x2={rx} y2={ly + 4} stroke="#e11d48" strokeWidth="1.6" />
                      </>
                    )}
                    <polygon points={`${px},${py - 12} ${px - 5},${py - 4} ${px + 5},${py - 4}`} fill="#e11d48" />
                    <text x={px} y={Math.max(18, py - 15)} textAnchor="middle" className="exp-peak-label">
                      P{idx + 1}
                    </text>
                  </g>
                )
              })}
              {peakData.valleys.map((v, idx) => {
                const [vx, vy] = point([v.x, v.y])
                return (
                  <g key={`vl-${idx}`}>
                    <polygon points={`${vx},${vy + 12} ${vx - 4.5},${vy + 4} ${vx + 4.5},${vy + 4}`} fill="#0284c7" />
                  </g>
                )
              })}
            </g>
          )}
          {current && (
            <g pointerEvents="none">
              <path d={`M108 ${current[1]} H${current[0]} V306`} fill="none" className="exp-crosshair" />
              <circle cx={current[0]} cy={current[1]} r="11" className="exp-selected-halo" />
              <circle className="selected-point" cx={current[0]} cy={current[1]} r="6" fill={curve.color} stroke="#ffffff" strokeWidth="2" />
              {(() => {
                const tipW = 148
                const tipX = current[0] + tipW + 18 > 640 ? current[0] - tipW - 12 : current[0] + 12
                const tipY = Math.max(24, Math.min(268, current[1] - 28))
                return (
                  <g transform={`translate(${tipX} ${tipY})`}>
                    <rect width={tipW} height="34" rx="8" className="exp-svg-tip-bg" />
                    <text x="9" y="14" className="exp-svg-tip-title">#{result.indices[activeIdx] + 1}</text>
                    <text x="9" y="27" className="exp-svg-tip-val">
                      {result.labels[activeIdx][0]}, {result.labels[activeIdx][1]}
                    </text>
                  </g>
                )
              })()}
            </g>
          )}
        </svg>
      </div>

      {extErr && <p className="exp-alert" role="alert"><AlertTriangle size={13} /> {extErr}</p>}

      {/* Peer-Review Data Integrity Auditor Card */}
      {showAudit && auditData && (
        <div className="exp-audit-card">
          <div className="exp-audit-head">
            <div className="exp-audit-grade">
              <strong>{auditData.grade}</strong>
              <span>{auditData.score}/100 · Peer-Review Audit</span>
            </div>
            <button type="button" className="exp-btn exp-btn-sm" onClick={() => setShowAudit(false)}>
              <X size={12} /> Close
            </button>
          </div>
          <div className="exp-audit-grid">
            {auditData.checks.map(c => (
              <div key={c.id} className={`exp-audit-item is-${c.status}`}>
                <strong>{c.label}</strong>
                <span>{c.detail}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* What-If Forward Predictor & Inverse Solver */}
      {showWhatIf && (
        <div className="exp-uncert-strip">
          <div className="exp-uncert-metrics">
            <span className="exp-uncert-badge"><Sigma size={12} /> What-If Solver</span>
            <select
              value={whatMode}
              onChange={e => { setWhatMode(e.target.value); runWhatIfQuery(e.target.value, whatTarget) }}
              aria-label="Solver mode"
            >
              <option value="forward">Predict {axes[1]} from {axes[0]}</option>
              <option value="inverse">Find {axes[0]} for target {axes[1]}</option>
            </select>
            <input
              type="number"
              step="any"
              placeholder={whatMode === 'forward' ? `Enter ${axes[0]}…` : `Enter target ${axes[1]}…`}
              value={whatTarget}
              onChange={e => { setWhatTarget(e.target.value); runWhatIfQuery(whatMode, e.target.value) }}
              style={{ width: 120, padding: '4px 8px', borderRadius: 8, border: '1px solid var(--fg-border)' }}
            />
          </div>
          <div className="exp-uncert-actions">
            {whatResult?.mode === 'forward' && (
              <span>
                {axes[1]} = <strong>{whatResult.y}</strong> (slope {whatResult.slope})
                {whatResult.extrapolated && <em> · extrapolated</em>}
              </span>
            )}
            {whatResult?.mode === 'inverse' && (
              <span>
                {whatResult.roots.length > 0
                  ? <>{axes[0]} = <strong>{whatResult.roots.join(', ')}</strong> ({whatResult.roots.length} crossing{whatResult.roots.length > 1 ? 's' : ''})</>
                  : <>No crossing at {axes[1]} = {whatResult.target_y}</>}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Live Scientific Unit Converter Strip */}
      {showUnits && (() => {
        const fam = UNIT_FAMILIES[unitFam] || UNIT_FAMILIES.voltage
        const uKeys = Object.keys(fam.units)
        const fKey = fam.units[unitFrom] ? unitFrom : uKeys[0]
        const tKey = fam.units[unitTo] ? unitTo : uKeys[Math.min(1, uKeys.length - 1)]
        const convert = v => fam.units[tKey].fromBase(fam.units[fKey].toBase(v))
        const colIdx = unitAxis === 'x' ? 0 : 1
        const convertedCol = values.map(r => convert(r[colIdx])).filter(Number.isFinite)
        const cMin = convertedCol.length ? Math.min(...convertedCol) : 0
        const cMax = convertedCol.length ? Math.max(...convertedCol) : 0
        function downloadConverted() {
          const hX = unitAxis === 'x' ? `${axes[0]} (${tKey})` : axes[0]
          const hY = unitAxis === 'y' ? `${axes[1]} (${tKey})` : axes[1]
          const rows = [`"${hX}","${hY}"`, ...values.map(([xv, yv]) =>
            `${unitAxis === 'x' ? convert(xv) : xv},${unitAxis === 'y' ? convert(yv) : yv}`)]
          const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8' })
          const url = URL.createObjectURL(blob)
          const a = document.createElement('a')
          a.href = url
          a.download = `${(curve?.name || 'curve').replace(/\s+/g, '_')}_${tKey}.csv`
          a.click()
          setTimeout(() => URL.revokeObjectURL(url), 1000)
        }
        return (
          <div className="exp-uncert-strip">
            <div className="exp-uncert-metrics">
              <span className="exp-uncert-badge">Unit Converter</span>
              <select value={unitAxis} onChange={e => setUnitAxis(e.target.value)} aria-label="Axis to convert">
                <option value="x">{axes[0]} axis</option>
                <option value="y">{axes[1]} axis</option>
              </select>
              <select
                value={unitFam}
                onChange={e => {
                  const next = e.target.value
                  const ks = Object.keys(UNIT_FAMILIES[next].units)
                  setUnitFam(next)
                  setUnitFrom(ks[0])
                  setUnitTo(ks[Math.min(1, ks.length - 1)])
                }}
                aria-label="Physical quantity"
              >
                {Object.entries(UNIT_FAMILIES).map(([id, f]) => <option key={id} value={id}>{f.label}</option>)}
              </select>
              <select value={fKey} onChange={e => setUnitFrom(e.target.value)} aria-label="From unit">
                {uKeys.map(u => <option key={u} value={u}>{u}</option>)}
              </select>
              <span>→</span>
              <select value={tKey} onChange={e => setUnitTo(e.target.value)} aria-label="To unit">
                {uKeys.map(u => <option key={u} value={u}>{u}</option>)}
              </select>
            </div>
            <div className="exp-uncert-actions">
              <span>Range: <strong>{Number(cMin.toPrecision(4))}</strong> .. <strong>{Number(cMax.toPrecision(4))} {tKey}</strong></span>
              <button type="button" className="exp-btn exp-btn-sm" onClick={downloadConverted}>
                <Download size={12} /> CSV ({tKey})
              </button>
            </div>
          </div>
        )
      })()}

      {/* Uncertainty Propagation Telemetry Strip */}
      {showUncert && uncertData && (
        <div className="exp-uncert-strip">
          <div className="exp-uncert-metrics">
            <span className="exp-uncert-badge"><ShieldCheck size={13} /> Uncertainty (±{uncertData.pixel_sigma} px)</span>
            <span>Mean ±Δ{axes[0]}: <strong>{Number(uncertData.mean_dx.toPrecision(3))}</strong> ({uncertData.rel_x_pct}%)</span>
            <span>Mean ±Δ{axes[1]}: <strong>{Number(uncertData.mean_dy.toPrecision(3))}</strong> ({uncertData.rel_y_pct}%)</span>
          </div>
          <div className="exp-uncert-actions">
            <label>
              σ (px)
              <input
                type="range"
                min="0.25"
                max="3"
                step="0.25"
                value={pixelSigma}
                onChange={e => setPixelSigma(Number(e.target.value))}
              />
              <em>{pixelSigma}</em>
            </label>
            <button type="button" className="exp-btn exp-btn-sm" onClick={downloadUncertCsv}>
              <Download size={12} /> CSV (±Δx, ±Δy)
            </button>
          </div>
        </div>
      )}

      {/* Feature #3: External CSV Overlay Comparison Strip */}
      {extCsv && (
        <div className="exp-overlay-card">
          <div className="exp-overlay-head">
            <span className="exp-overlay-title">
              <i /> <strong>{extCsv.name}</strong> ({extCsv.points.length} pts)
            </span>
            <button type="button" className="exp-btn exp-btn-sm" onClick={() => { setExtCsv(null); setExtErr('') }}>
              <X size={12} /> Clear
            </button>
          </div>
          {extStats?.overlap > 0 ? (
            <div className="exp-overlay-metrics">
              <div><span>Overlap</span><strong>{extStats.overlap} pts</strong></div>
              <div><span>RMSE</span><strong>{fmtSig4(extStats.rmse)}</strong></div>
              <div><span>MAE</span><strong>{fmtSig4(extStats.mae)}</strong></div>
              <div><span>R²</span><strong>{extStats.r2.toFixed(4)}</strong></div>
              <div><span>Max Δ</span><strong>{fmtSig4(extStats.maxDev)} @ {fmtSig4(extStats.maxAtX)}</strong></div>
            </div>
          ) : (
            <small className="exp-footnote">No overlapping X range between external CSV and digitized curve.</small>
          )}
        </div>
      )}

      {/* Feature #1: Auto Peaks & FWHM Table */}
      {peakData && (
        <div className="exp-peaks-card">
          <div className="exp-overlay-head">
            <span className="exp-overlay-title">
              <Mountain size={13} />
              <strong>{peakData.peaks.length} Peak{peakData.peaks.length === 1 ? '' : 's'}</strong>
              <span>· {peakData.valleys.length} Valley{peakData.valleys.length === 1 ? '' : 's'}</span>
            </span>
            {(peakData.peaks.length > 0 || peakData.valleys.length > 0) && (
              <button type="button" className="exp-btn exp-btn-sm" onClick={copyPeaksCsv}>
                {copiedPeaks ? <Check size={12} /> : <Copy size={12} />}
                <span>{copiedPeaks ? 'Copied' : 'Copy Peaks CSV'}</span>
              </button>
            )}
          </div>
          {peakData.peaks.length > 0 ? (
            <div className="exp-peaks-list">
              {peakData.peaks.map((p, idx) => (
                <div key={idx} className="exp-peak-row">
                  <span className="exp-peak-tag">P{idx + 1}</span>
                  <span>{axes[0]} = <b>{fmtSig4(p.x)}</b></span>
                  <span>{axes[1]} = <b>{fmtSig4(p.y)}</b></span>
                  <span className="exp-peak-fwhm">FWHM: <b>{p.fwhm !== null ? fmtSig4(p.fwhm) : '—'}</b></span>
                </div>
              ))}
            </div>
          ) : (
            <small className="exp-footnote">No prominent local peaks detected on this curve (monotonic or flat signal).</small>
          )}
        </div>
      )}

      {sig && (
        <div className="exp-calculus-strip">
          <div className="exp-calc-pill"><span>Integral ∫y dx</span><strong>{sig.area}</strong></div>
          <div className="exp-calc-pill"><span>Peak-to-Peak ΔY</span><strong>{sig.peakToPeak}</strong></div>
          <div className="exp-calc-pill"><span>X Span ΔX</span><strong>{sig.spanX}</strong></div>
          <div className={`exp-calc-pill${sig.outliers.size > 0 ? ' is-warn' : ''}`}>
            <span>Spikes</span>
            <strong>{sig.outliers.size > 0 ? `${sig.outliers.size} flagged` : 'Clean'}</strong>
          </div>
        </div>
      )}

      <div className="exp-chart-footer">
        <output className="exp-point-readout" aria-live="polite">
          {current ? (
            <>
              <b>Point #{result.indices[activeIdx] + 1}</b>
              {axes.map((axis, i) => (
                <span key={axis}>{axis} = <code>{result.labels[activeIdx][i]}</code>{units[i] ? ` ${units[i]}` : ''}</span>
              ))}
            </>
          ) : (
            <span>Move cursor or drag along the curve to scrub points live.</span>
          )}
        </output>
        <div className="exp-legend">
          <span><i style={{ background: curve.color }} /> {mean ? 'Mean Y by X' : 'Original'}</span>
          {!!derived.length && <span><i className="is-dashed" /> Derived fit</span>}
        </div>
      </div>
      {!safe && <small className="exp-footnote">Use original order and keep duplicates to connect multi-path curves.</small>}

      {codeLang && (
        <div className="exp-modal-backdrop" onClick={() => setCodeLang('')}>
          <div className="exp-modal" role="dialog" aria-modal="true" aria-label="Plot code generator" onClick={e => e.stopPropagation()}>
            <div className="exp-modal-head">
              <div className="exp-panel-title"><Code2 size={16} /><h3>Plot Code Generator</h3></div>
              <button type="button" className="exp-btn exp-btn-sm" onClick={() => setCodeLang('')} aria-label="Close"><X size={14} /></button>
            </div>
            <div className="exp-code-tabs">
              {[['python', 'Python (Matplotlib)'], ['matlab', 'MATLAB'], ['r', 'R (ggplot2)']].map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={`exp-code-tab${codeLang === id ? ' is-active' : ''}`}
                  onClick={() => { setCodeLang(id); setCopiedCode(false) }}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="exp-code-box">
              <pre>{buildCodeSnippet(codeLang, curve, values, axes, units)}</pre>
            </div>
            <div className="exp-modal-foot">
              <button
                type="button"
                className="exp-btn"
                onClick={() => {
                  navigator.clipboard?.writeText(buildCodeSnippet(codeLang, curve, values, axes, units)).catch(() => {})
                  setCopiedCode(true)
                  setTimeout(() => setCopiedCode(false), 1400)
                }}
              >
                {copiedCode ? <Check size={14} /> : <Copy size={14} />}
                <span>{copiedCode ? 'Copied' : 'Copy script'}</span>
              </button>
              <button
                type="button"
                className="exp-btn exp-btn-primary"
                onClick={() => {
                  const ext = codeLang === 'python' ? 'py' : codeLang === 'matlab' ? 'm' : 'R'
                  download(buildCodeSnippet(codeLang, curve, values, axes, units), `${curve.name.replace(/\W+/g, '_') || 'curve'}.${ext}`)
                }}
              >
                <Download size={14} />
                <span>Download .{codeLang === 'python' ? 'py' : codeLang === 'matlab' ? 'm' : 'R'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}

function TablePreview({ text, delimiter, headers }) {
  const rows = []
  let quoted = false, row = [], field = '', heading = headers
  for (let i = 0; i < text.length && rows.length < 100; i++) {
    const ch = text[i]
    if (ch === '"') {
      if (quoted && text[i + 1] === '"') { field += '"'; i++ }
      else quoted = !quoted
    } else if (!quoted && (ch === delimiter || ch === '\n')) {
      row.push(field)
      field = ''
      if (ch === '\n') {
        rows.push({ row, heading })
        heading = headers && row.length === 1 && !row[0]
        row = []
      }
    } else field += ch
  }
  return (
    <>
      <small className="exp-footnote">First 100 rows, including headers and block breaks</small>
      <table className="exp-table">
        <tbody>
          {rows.map(({ row: r, heading: h }, i) => {
            const Cell = h ? 'th' : 'td'
            return <tr key={i}>{r.map((v, j) => <Cell key={j}>{v}</Cell>)}</tr>
          })}
        </tbody>
      </table>
    </>
  )
}

function download(text, filename, type = 'text/plain;charset=utf-8') {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([text], { type }))
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

function ExportPanel({ curves, systems, options, grid, project, image, children }) {
  const p = preferences()
  const [sampling, setSampling] = useState(p.sampling || 'original')
  const [interpolation, setInterpolation] = useState(p.interpolation || 'linear')
  const [extrapolate, setExtrapolate] = useState(!!p.extrapolate)
  const [interval, setInterval] = useState({ start: '', stop: '', step: 1 })
  const [separator, setSeparator] = useState(' ')
  const [missing, setMissing] = useState(p.missing ?? 'NaN')
  const [drag, setDrag] = useState('')
  const pending = useRef(null)
  const [selected, setSelected] = useState(curves.map(c => c.id))
  const [format, setFormat] = useState(p.format)
  const [headers, setHeaders] = useState(p.headers)
  const [units, setUnits] = useState(!!p.headerUnits)
  const [table, setTable] = useState(false)
  const [delimiter, setDelimiter] = useState(p.delimiter || ',')
  const [combined, setCombined] = useState(!!p.combined)
  const [unmatched, setUnmatched] = useState('blank')
  const [message, setMessage] = useState('')
  const [preview, setPreview] = useState('')

  useEffect(() => {
    setDrag('')
    setPreview('')
    setMessage('')
    return () => pending.current?.abort()
  }, [units, sampling, interpolation, extrapolate, interval, selected, format, headers, delimiter, combined, unmatched, options, grid, curves, separator, missing])

  async function generate(action) {
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller
    setMessage('')
    setPreview('')
    try {
      const response = await post('export', {
        ...options, systems, curves: curves.filter(c => selected.includes(c.id)),
        format, headers, header_units: units, delimiter, combined, unmatched, sampling, interpolation, separator, missing,
        grid: grid || gridDefaults(), extrapolate: sampling !== 'original' && extrapolate,
        ...(sampling === 'interval' && { start: interval.start || null, stop: interval.stop || null, step: interval.step }),
      }, controller.signal)
      const text = await response.text()
      if (controller.signal.aborted) return
      setPreview(text.slice(0, 12000))
      setDrag(text)
      if (action === 'copy') {
        await navigator.clipboard.writeText(text)
        setMessage('Copied to clipboard.')
      }
      if (action === 'download') {
        download(text, 'curves.' + (format === 'gnuplot' ? 'dat' : format))
      }
    } catch (e) { if (!controller.signal.aborted) setMessage(e.message) }
  }

  async function downloadBundleOrXlsx(kind) {
    if (!selected.length) return
    setMessage('')
    try {
      const activeCurves = curves.filter(c => selected.includes(c.id))
      const res = await post('export', {
        systems, curves: activeCurves, ...options, format: 'json', sampling: 'original',
        interpolation: 'linear', headers: true, combined: false,
      })
      const parsed = await res.json()
      const byCurve = new Map()
      for (const row of Array.isArray(parsed) ? parsed : []) {
        const cname = row.curve || activeCurves[0]?.name || 'Curve'
        if (!byCurve.has(cname)) byCurve.set(cname, [])
        const xVal = row.x ?? row.X ?? row.r ?? Object.values(row)[0]
        const yVal = row.y ?? row.Y ?? row.theta ?? Object.values(row)[1]
        if (Number.isFinite(Number(xVal)) && Number.isFinite(Number(yVal))) {
          byCurve.get(cname).push([Number(xVal), Number(yVal)])
        }
      }
      const bundleCurves = Array.from(byCurve.entries()).map(([name, pts]) => ({ name, points: pts }))
      if (!bundleCurves.length) throw new Error('No calibrated numeric points available.')
      const firstSys = systems[activeCurves[0]?.system]
      const endpoint = kind === 'xlsx' ? 'export-xlsx' : 'research-bundle'
      const outRes = await post(endpoint, {
        title: project?.record?.name || image?.filename?.replace(/\.[^.]+$/, '') || 'Flowing Graphia Study',
        filename: image?.filename || 'plot.png',
        curves: bundleCurves,
        x_unit: firstSys?.xUnit || '',
        y_unit: firstSys?.yUnit || '',
      })
      const blob = await outRes.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      const stem = (project?.record?.name || 'flowing_graphia').replace(/\s+/g, '_')
      a.download = kind === 'xlsx' ? `${stem}.xlsx` : `${stem}_bundle.zip`
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      setMessage(kind === 'xlsx'
        ? 'Downloaded Excel (.xlsx) workbook with embedded XY chart.'
        : 'Downloaded Reproducible Research Bundle (analysis.ipynb + data.csv + citation.bib).')
    } catch (e) {
      setMessage(e.message)
    }
  }

  return (
    <>
      <div className="exp-ribbon">
        <div className="exp-ribbon-fields">{children}</div>
        <div className="exp-ribbon-actions">
          <button type="button" className="exp-btn" disabled={!selected.length} onClick={() => generate('preview')}>
            Preview
          </button>
          <button type="button" className="exp-btn" disabled={!selected.length} onClick={() => generate('copy')}>
            <Copy size={14} /> Copy
          </button>
          <button type="button" className="exp-btn" disabled={!selected.length} onClick={() => downloadBundleOrXlsx('xlsx')} title="Download Excel (.xlsx) with unit headers & embedded live XY chart">
            <FileSpreadsheet size={14} /> Excel (.xlsx)
          </button>
          <button type="button" className="exp-btn" disabled={!selected.length} onClick={() => downloadBundleOrXlsx('bundle')} title="Download Jupyter Notebook (.ipynb) + CSV + BibTeX (.bib) ZIP bundle">
            <Package size={14} /> Research Bundle (.zip)
          </button>
          <button type="button" className="exp-btn exp-btn-primary" disabled={!selected.length} onClick={() => generate('download')}>
            <Download size={14} /> Download {format.toUpperCase()}
          </button>
        </div>
      </div>

      <div className="exp-export-grid">
        <section className="exp-panel">
          <div className="exp-panel-head">
            <div className="exp-panel-title"><FileSpreadsheet size={15} /><h2>Curves &amp; Format</h2></div>
          </div>
          <div className="exp-check-list">
            {curves.map(c => (
              <label key={c.id} className="exp-curve-check">
                <input
                  type="checkbox"
                  checked={selected.includes(c.id)}
                  onChange={e => setSelected(e.target.checked ? [...selected, c.id] : selected.filter(id => id !== c.id))}
                />
                <i style={{ background: c.color }} />
                <span>{c.name}</span>
                <em>{c.points.length} pts</em>
              </label>
            ))}
          </div>

          <div className="exp-form-stack">
            <label>Format
              <select value={format} onChange={e => {
                setFormat(e.target.value)
                setDelimiter(['txt', 'tsv'].includes(e.target.value) ? '\t' : ',')
              }}>
                {['csv', 'tsv', 'txt', 'json', 'gnuplot'].map(f => <option key={f} value={f}>{f.toUpperCase()}</option>)}
              </select>
            </label>
            <label>Sample at
              <select value={sampling} onChange={e => { setSampling(e.target.value); setExtrapolate(false) }}>
                <option value="original">Original observations</option>
                <option value="grid">Calibrated X grid</option>
                <option value="interval">Regular X intervals</option>
                <option value="union">All selected X values</option>
              </select>
            </label>
            {sampling === 'grid' && <small className="exp-footnote">Studio grid step {(grid || gridDefaults()).x} · decades on log axes</small>}
            {sampling === 'interval' && Object.keys(interval).map(k => (
              <label key={k}>X {k}
                <input type="number" step="any" placeholder="Auto" value={interval[k]}
                  onChange={e => setInterval({ ...interval, [k]: e.target.value })} />
              </label>
            ))}
            {sampling !== 'original' && (
              <>
                <label>Interpolation
                  <select value={interpolation} onChange={e => setInterpolation(e.target.value)}>
                    <option value="linear">Linear</option>
                    <option value="cubic">Cubic spline</option>
                  </select>
                </label>
                <small className="exp-footnote">Requires unique X within non-overlapping paths. Internal gaps remain empty.</small>
                <label className="exp-inline-check">
                  <input type="checkbox" checked={extrapolate} onChange={e => setExtrapolate(e.target.checked)} />
                  <span>Allow extrapolation</span>
                </label>
                {extrapolate && <p className="exp-alert" role="alert">Values outside the measured range are estimates and can be unreliable.</p>}
              </>
            )}
            {format !== 'json' && (
              <>
                {format === 'gnuplot' && (
                  <label>Missing values
                    <select value={missing} onChange={e => setMissing(e.target.value)}>
                      <option>NaN</option><option>?</option>
                    </select>
                  </label>
                )}
                <label>Delimiter
                  <select
                    disabled={format === 'tsv'}
                    value={format === 'gnuplot' ? separator : format === 'tsv' ? '\t' : delimiter}
                    onChange={e => format === 'gnuplot' ? setSeparator(e.target.value) : setDelimiter(e.target.value)}
                  >
                    {[[',', 'Comma'], [';', 'Semicolon'], ['\t', 'Tab'], [' ', 'Space'], ['|', 'Pipe']]
                      .filter(([key]) => format !== 'gnuplot' || key !== '|')
                      .map(([key, label]) => <option value={key} key={key}>{label}</option>)}
                  </select>
                </label>
                <label className="exp-inline-check">
                  <input type="checkbox" checked={headers} onChange={e => setHeaders(e.target.checked)} />
                  <span>Include headers</span>
                </label>
                <label className="exp-inline-check">
                  <input type="checkbox" disabled={!headers} checked={units} onChange={e => setUnits(e.target.checked)} />
                  <span>Include calibrated units</span>
                </label>
              </>
            )}
            <label>Layout
              <select value={combined ? 'combined' : 'separate'} onChange={e => setCombined(e.target.value === 'combined')}>
                <option value="separate">Separate blocks</option>
                <option value="combined">Combined by exact X</option>
              </select>
            </label>
            {combined && (
              <label>Unmatched X
                <select value={unmatched} onChange={e => setUnmatched(e.target.value)}>
                  <option value="blank">Blank / null</option>
                  <option value="omit">Omit rows</option>
                  <option value="error">Stop with error</option>
                </select>
              </label>
            )}
          </div>
        </section>

        <section className="exp-panel exp-export-preview">
          <div className="exp-panel-head">
            <div className="exp-panel-title"><Table2 size={15} /><h2>Export Preview</h2></div>
            {drag && ['csv', 'tsv', 'txt'].includes(format) && (
              <label className="exp-inline-check">
                <input type="checkbox" checked={table} onChange={e => setTable(e.target.checked)} />
                <span>Table view</span>
              </label>
            )}
          </div>
          {drag && (
            <p className="exp-drag-pill" draggable onDragStart={e => {
              e.dataTransfer.setData('text/plain', drag)
              e.dataTransfer.effectAllowed = 'copy'
            }}>
              Drag exported text directly into Excel, Origin, or Python
            </p>
          )}
          {message && <p className="exp-status" role="status">{message}</p>}
          <small className="exp-footnote">Export precision applies to downloads and copied text independently of the Explorer display.</small>
          <div className="exp-code-box">
            {drag && table && ['csv', 'tsv', 'txt'].includes(format)
              ? <TablePreview text={drag} headers={headers} delimiter={format === 'tsv' ? '\t' : delimiter} />
              : <pre>{preview || 'Click Preview, Copy, or Download to generate formatted output.'}</pre>}
          </div>
        </section>
      </div>
    </>
  )
}

const defaultOptions = { order: 'original', duplicates: 'keep', precision: 10 }
const defaultFit = { method: 'none', samples: 101, degree: 2 }

const EXPLORER_MODES = [
  { id: 'data', label: 'Data & Statistics', Icon: BarChart3 },
  { id: 'signal', label: 'Signal Lab', Icon: Waves },
  { id: 'discovery', label: 'Model Discovery', Icon: Sigma },
  { id: 'comparison', label: 'Curve Comparison', Icon: GitCompare },
]

export default function Explorer({ image, setImage, project, exporting }) {
  const [connections, setConnections] = useState({})
  const [mode, setMode] = useState('data')
  const [showHub, setShowHub] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [libraryItems, setLibraryItems] = useState([])
  const [hubQuery, setHubQuery] = useState('')
  const [hubFilter, setHubFilter] = useState('all')
  const [hubSort, setHubSort] = useState('points')
  const [hubActiveId, setHubActiveId] = useState('')
  const [openingId, setOpeningId] = useState('')
  const pickerRef = useRef(null)
  const page = image?.pages[image.number]
  const [defaults] = useState(() => ({ ...defaultOptions, precision: preferences().precision }))
  const options = page?.options || defaults
  const [digits, setDigits] = useState(4)
  const fit = page?.fit?.method ? page.fit : defaultFit
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')

  function update(changes) {
    if (changes.travel) return project.travel(changes.travel)
    setImage(old => old?.url !== image.url ? old :
      { ...old, pages: { ...old.pages, [image.number]: changePage(old.pages[image.number], changes) } })
  }

  const setOptions = options => update({ options })
  const setFit = fit => update({ fit })
  const manual = useManual(page, image, false, update)
  const { curve, drawing, run, busy, system } = manual
  const { offset, controls, showRow } = useTableWindow(result?.labels.length || 0, curve?.id)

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

  const [selection, setSelection] = useState(null)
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
  const science = useScience({
    kind: mode, saved: page?.[mode], modelSelection: page?.modelSelection, active: curve,
    curves: drawing?.curves, systems, update, download, revision: page?.revision,
  })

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

  async function quickOpen(id) {
    if (openingId || !project?.open) return
    setOpeningId(id)
    setPickerOpen(false)
    try {
      await project.open(id, null, null)
      setShowHub(false)
    } catch (e) { setError(e.message) } finally { setOpeningId('') }
  }

  const orderControls = (
    <>
      <label className="exp-field">Order
        <select value={options.order} onChange={e => setOptions({ ...options, order: e.target.value })}>
          <option value="original">Original</option>
          <option value="asc">X ascending</option>
          <option value="desc">X descending</option>
        </select>
      </label>
      <label className="exp-field">Duplicate X
        <select value={options.duplicates} onChange={e => setOptions({ ...options, duplicates: e.target.value })}>
          <option value="keep">Keep</option>
          <option value="reject">Reject</option>
          <option value="first">First</option>
          <option value="mean">Mean Y</option>
        </select>
      </label>
      {exporting ? (
        <label className="exp-field">Precision
          <input type="number" min="1" max="17" value={options.precision}
            onChange={e => setOptions({ ...options, precision: Number(e.target.value) })} />
        </label>
      ) : (
        <label className="exp-field">Digits
          <select value={digits} onChange={e => setDigits(Number(e.target.value))}>
            {Array.from({ length: 17 }, (_, i) => <option key={i}>{i + 1}</option>)}
          </select>
        </label>
      )}
    </>
  )

  const axes = system?.mode === 'polar' ? ['Radius', 'Angle'] : ['X', 'Y']
  const statEntries = result ? Object.entries(result.stats) : []
  const kpiCards = statEntries.slice(0, 4)
  const isHub = !exporting && (!curve || showHub)

  return (
    <main className="explorer-page">
      {/* Frameless Linear-Style Inner Workspace Header (Zero stacked white boxes!) */}
      {!isHub && (
      <header className="exp-header">
        <div className="exp-header-left">
          {curve && !showHub && !exporting && (
            <div className="exp-breadcrumb">
              <button
                type="button"
                className="exp-ghost-link"
                onClick={() => setShowHub(true)}
                title="Back to Explorer project picker"
              >
                <ArrowLeft size={14} />
                <span>Projects</span>
              </button>
              <span className="exp-crumb-sep" aria-hidden="true">/</span>
              <div className="exp-picker-wrap" ref={pickerRef}>
                <button
                  type="button"
                  className={`exp-ghost-picker${pickerOpen ? ' is-open' : ''}`}
                  disabled={!!openingId}
                  onClick={() => setPickerOpen(o => !o)}
                  title="Switch project from Library"
                >
                  <span className="exp-picker-name">{openingId ? 'Loading…' : (project?.record?.name || image?.filename)}</span>
                  <ChevronDown size={13} />
                </button>
                {pickerOpen && (
                  <div className="exp-picker-menu" role="menu">
                    <div className="exp-picker-head">Switch from Library</div>
                    {libraryItems.length === 0 ? (
                      <div className="exp-picker-empty">No saved projects</div>
                    ) : libraryItems.map(item => (
                      <button
                        key={item.id}
                        type="button"
                        role="menuitem"
                        className={`exp-picker-item${item.id === project?.record?.id ? ' is-current' : ''}`}
                        onClick={() => quickOpen(item.id)}
                      >
                        <strong>{item.name}</strong>
                        <span>{item.curves ?? 0} curves · {item.points ?? 0} pts</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
          {exporting && <h1>Export Data</h1>}

          {!exporting && curve && !showHub && (
            <nav className="exp-mode-tabs" role="tablist" aria-label="Analysis mode">
              {EXPLORER_MODES.map(({ id, label, Icon }) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={mode === id}
                  disabled={busy || science.busy}
                  className={`exp-mode-tab${mode === id ? ' is-active' : ''}`}
                  onClick={() => setMode(id)}
                >
                  <Icon size={14} />
                  <span>{label}</span>
                </button>
              ))}
            </nav>
          )}
        </div>

        <div className="exp-header-right">
          {exporting && <Link className="exp-ghost-link" to="/data"><ArrowLeft size={14} /> Explorer</Link>}
          {!exporting && curve && !showHub && <Link className="exp-ghost-link" to="/exports"><Download size={13} /> Export</Link>}
          {curve && !showHub && mode === 'data' && <WorkspaceHistory image={image} save={update} disabled={busy} />}
          <ProjectBar image={image} project={project} compact />
        </div>
      </header>
      )}

      {isHub ? (
        (() => {
          const readyCount = libraryItems.filter(p => (p.points || 0) > 0).length
          const multiCount = libraryItems.filter(p => (p.curves || 0) >= 2).length
          const emptyCount = libraryItems.length - readyCount
          const maxPts = Math.max(1, ...libraryItems.map(p => p.points || 0))
          const filtered = libraryItems
            .filter(p => {
              if (hubFilter === 'ready' && (p.points || 0) <= 0) return false
              if (hubFilter === 'multi' && (p.curves || 0) < 2) return false
              if (hubFilter === 'empty' && (p.points || 0) > 0) return false
              if (hubQuery.trim() && !p.name.toLowerCase().includes(hubQuery.trim().toLowerCase())) return false
              return true
            })
            .sort((a, b) => {
              if (hubSort === 'points') return (b.points || 0) - (a.points || 0)
              if (hubSort === 'curves') return (b.curves || 0) - (a.curves || 0)
              if (hubSort === 'name') return a.name.localeCompare(b.name)
              return (b.modified || 0) - (a.modified || 0)
            })
          const activeItem = filtered.find(p => p.id === hubActiveId) || filtered[0] || libraryItems[0] || null
          const totalPts = libraryItems.reduce((s, p) => s + (p.points || 0), 0)

          return (
            <section className="exp-scope-hub" aria-label="Interactive Data Explorer Workbench">
              {/* Modern Frameless Editorial Title + Filter/Sort Bar */}
              <div className="exp-hub-top">
                <div className="exp-hub-heading">
                  <span className="exp-kicker"><Activity size={12} /> Calibrated Data &amp; Model Discovery</span>
                  <h1>Data Explorer</h1>
                </div>
                <div className="exp-hub-top-actions">
                  {curve && (
                    <button type="button" className="exp-btn exp-btn-primary" onClick={() => setShowHub(false)}>
                      <ArrowRight size={14} /> Resume “{project?.record?.name || image?.filename}”
                    </button>
                  )}
                  <Link to="/studio" className={`exp-btn${!curve ? ' exp-btn-primary' : ''}`}>
                    <Sparkles size={14} /> New in Studio
                  </Link>
                  <Link to="/projects" className="exp-btn">
                    <FolderOpen size={14} /> Library
                  </Link>
                </div>
              </div>

              <div className="exp-hub-controls">
                <div className="exp-hub-pills" role="group" aria-label="Filter datasets">
                  <button type="button" className={`exp-hub-pill${hubFilter === 'all' ? ' is-active' : ''}`} onClick={() => setHubFilter('all')}>
                    <span>All</span><em>{libraryItems.length}</em>
                  </button>
                  <button type="button" className={`exp-hub-pill${hubFilter === 'ready' ? ' is-active' : ''}`} onClick={() => setHubFilter('ready')}>
                    <span>Ready</span><em>{readyCount}</em>
                  </button>
                  <button type="button" className={`exp-hub-pill${hubFilter === 'multi' ? ' is-active' : ''}`} onClick={() => setHubFilter('multi')}>
                    <span>Multi-Curve</span><em>{multiCount}</em>
                  </button>
                  <button type="button" className={`exp-hub-pill${hubFilter === 'empty' ? ' is-active' : ''}`} onClick={() => setHubFilter('empty')}>
                    <span>Empty</span><em>{emptyCount}</em>
                  </button>
                </div>

                <div className="exp-hub-controls-right">
                  <input
                    type="text"
                    className="exp-ledger-search"
                    placeholder="Filter datasets…"
                    value={hubQuery}
                    onChange={e => setHubQuery(e.target.value)}
                  />
                  <div className="exp-hub-sort" role="group" aria-label="Sort datasets">
                    {[['points', 'Points'], ['curves', 'Curves'], ['recent', 'Recent'], ['name', 'A–Z']].map(([id, label]) => (
                      <button key={id} type="button" className={`exp-sort-btn${hubSort === id ? ' is-active' : ''}`} onClick={() => setHubSort(id)}>
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Split 42/58 Workbench: Left Filterable Signal List | Right Live Vector Oscilloscope */}
              <div className="exp-scope-split">
                <aside className="exp-hub-feed" aria-label="Dataset list">
                  <div className="exp-feed-head">
                    <span>Showing {filtered.length} of {libraryItems.length}</span>
                    <strong>{totalPts.toLocaleString()} total pts</strong>
                  </div>
                  <div className="exp-feed-list">
                    {filtered.length === 0 ? (
                      <p className="exp-ledger-empty">No datasets match these filters.</p>
                    ) : filtered.map(item => {
                      const isSelected = activeItem?.id === item.id
                      const hasData = (item.points || 0) > 0
                      const densityPct = Math.max(4, Math.round(((item.points || 0) / maxPts) * 100))
                      return (
                        <button
                          key={item.id}
                          type="button"
                          className={`exp-feed-item${isSelected ? ' is-selected' : ''}`}
                          onMouseEnter={() => setHubActiveId(item.id)}
                          onFocus={() => setHubActiveId(item.id)}
                          onClick={() => quickOpen(item.id)}
                        >
                          <div className="exp-feed-item-top">
                            <span className="exp-feed-dots">
                              {(item.colors?.length ? item.colors : ['#0284c7']).slice(0, 3).map((c, idx) => (
                                <i key={idx} style={{ background: c }} />
                              ))}
                            </span>
                            <strong>{openingId === item.id ? 'Loading…' : item.name}</strong>
                            <span className={`exp-feed-badge${hasData ? ' is-ready' : ''}`}>
                              {hasData ? `${item.points} pts` : 'Empty'}
                            </span>
                          </div>
                          <div className="exp-feed-item-bot">
                            <span>{item.curves ?? 0} curve{item.curves === 1 ? '' : 's'}</span>
                            <div className="exp-feed-bar" aria-hidden="true">
                              <div style={{ width: hasData ? `${densityPct}%` : '0%' }} />
                            </div>
                          </div>
                        </button>
                      )
                    })}
                  </div>
                </aside>

                {/* Right Sticky Live Vector Oscilloscope Preview */}
                <section className="exp-hub-scope" aria-label="Live curve preview">
                  {activeItem ? (
                    <>
                      <div className="exp-scope-head">
                        <div>
                          <span className="exp-scope-eyebrow">
                            <TrendingUp size={12} /> LIVE VECTOR OSCILLOSCOPE
                          </span>
                          <h2>{activeItem.name}</h2>
                        </div>
                        <button
                          type="button"
                          className="exp-btn exp-btn-primary"
                          disabled={!!openingId}
                          onClick={() => quickOpen(activeItem.id)}
                        >
                          <span>{openingId === activeItem.id ? 'Opening…' : 'Open in Data Explorer'}</span>
                          <ArrowRight size={15} />
                        </button>
                      </div>

                      <div className="exp-scope-canvas">
                        {activeItem.sparkline?.length ? (
                          <svg viewBox="0 0 560 220" className="exp-scope-svg" key={activeItem.id}>
                            <g stroke="color-mix(in srgb, var(--exp-ink) 10%, transparent)" strokeWidth="1">
                              {[70, 140, 210, 280, 350, 420, 490].map(x => <line key={x} x1={x} y1="16" x2={x} y2="204" />)}
                              {[48, 96, 144, 192].map(y => <line key={y} x1="20" y1={y} x2="540" y2={y} />)}
                            </g>
                            {activeItem.sparkline.slice(0, 6).map((tr, ti) => (
                              <g key={ti}>
                                <polyline
                                  fill="none"
                                  stroke={tr.color || '#0284c7'}
                                  strokeOpacity="0.18"
                                  strokeWidth="7"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  points={tr.pts.map(([nx, ny]) => `${(nx * 500 + 30).toFixed(1)},${(ny * 176 + 22).toFixed(1)}`).join(' ')}
                                />
                                <polyline
                                  className="exp-scope-trace"
                                  fill="none"
                                  stroke={tr.color || '#0284c7'}
                                  strokeWidth="2.4"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  points={tr.pts.map(([nx, ny]) => `${(nx * 500 + 30).toFixed(1)},${(ny * 176 + 22).toFixed(1)}`).join(' ')}
                                />
                              </g>
                            ))}
                          </svg>
                        ) : (
                          <div className="exp-scope-empty">
                            <BarChart3 size={28} />
                            <strong>No digitized curves in this dataset yet</strong>
                            <span>Open in Studio to trace curves, then return here for statistics, model fitting &amp; code export.</span>
                          </div>
                        )}
                      </div>

                      <div className="exp-scope-metrics">
                        <div className="exp-scope-stat"><span>Curves</span><strong>{activeItem.curves ?? 0}</strong></div>
                        <div className="exp-scope-stat"><span>Points</span><strong>{(activeItem.points ?? 0).toLocaleString()}</strong></div>
                        <div className="exp-scope-stat"><span>Status</span><strong>{(activeItem.points || 0) > 0 ? 'Ready' : 'Empty'}</strong></div>
                        <div className="exp-scope-stat"><span>Engines</span><strong>Stats · Fit · Code</strong></div>
                      </div>

                      <div className="exp-scope-foot">
                        <div className="exp-scope-tags">
                          <span><BarChart3 size={12} /> ∫y dx Integral</span>
                          <span><Sigma size={12} /> 7-Family Models</span>
                          <span><Code2 size={12} /> Python / MATLAB / R</span>
                        </div>
                        <Link to="/studio" className="exp-btn exp-btn-sm">
                          <Sparkles size={13} /> New in Studio
                        </Link>
                      </div>
                    </>
                  ) : (
                    <div className="exp-scope-empty">
                      <BarChart3 size={30} />
                      <strong>No datasets yet</strong>
                      <Link to="/studio" className="exp-btn exp-btn-primary">Open Studio</Link>
                    </div>
                  )}
                </section>
              </div>
            </section>
          )
        })()
      ) : exporting ? (
        <ExportPanel curves={drawing.curves} systems={systems} options={options} grid={page.grid} project={project} image={image}>
          {orderControls}
        </ExportPanel>
      ) : (
        <>
          {/* Contextual Control Ribbon */}
          <div className="exp-ribbon">
            {mode === 'signal' ? (
              <div className="exp-ribbon-fields">
                <label className="exp-field">
                  <span className="exp-curve-dot" style={{ background: curve.color }} />
                  Curve
                  <select value={drawing.active} disabled={busy} onChange={e => run('select', { index: Number(e.target.value) })}>
                    {drawing.curves.map((c, i) => <option key={c.id} value={i}>{c.name}</option>)}
                  </select>
                </label>
                <span className="exp-footnote" style={{ margin: 0 }}>FFT · Savitzky-Golay · Derivatives · Cumulative AUC · Baseline</span>
              </div>
            ) : mode !== 'data' ? (
              <div className="exp-science-controls">{science.controls}</div>
            ) : (
              <div className="exp-ribbon-fields">
                <label className="exp-field">
                  <span className="exp-curve-dot" style={{ background: curve.color }} />
                  Curve
                  <select value={drawing.active} disabled={busy} onChange={e => run('select', { index: Number(e.target.value) })}>
                    {drawing.curves.map((c, i) => <option key={c.id} value={i}>{c.name}</option>)}
                  </select>
                </label>
                {orderControls}
                <label className="exp-field">Fit
                  <select value={fit.method} onChange={e => setFit({ ...fit, method: e.target.value })}>
                    <option value="none">Original only</option>
                    <option value="linear">Linear interpolation</option>
                    <option value="cubic">Cubic spline</option>
                    <option value="polynomial">Polynomial fit</option>
                  </select>
                </label>
                {fit.method === 'polynomial' && (
                  <label className="exp-field">Degree
                    <input type="number" min="1" max="12" value={fit.degree}
                      onChange={e => setFit({ ...fit, degree: Number(e.target.value) })} />
                  </label>
                )}
                {fit.method !== 'none' && (
                  <label className="exp-field">Samples
                    <input type="number" min="2" max="5000" value={fit.samples}
                      onChange={e => setFit({ ...fit, samples: Number(e.target.value) })} />
                  </label>
                )}
                {fit.method !== 'none' && (
                  <button
                    type="button"
                    className="exp-btn exp-btn-primary exp-btn-sm"
                    disabled={busy || !result?.pixels}
                    onClick={async () => {
                      if (await run('extract', { system: curve.system, paths: [result.pixels], derived: { source: curve.name, fit, options } })) {
                        setFit({ ...fit, method: 'none' })
                      }
                    }}
                  >
                    + Add as new curve
                  </button>
                )}
              </div>
            )}
          </div>

          {mode === 'signal' ? (
            <SignalLabPanel result={result} curve={curve} system={system} axes={axes} />
          ) : mode !== 'data' ? (
            science.results
          ) : (
            <>
              {(error || manual.error || result?.warning) && (
                <p className="exp-alert" role="alert">
                  <AlertTriangle size={14} /> {error || manual.error || result?.warning}
                </p>
              )}

              {result && (
                <div className="exp-cockpit">
                  {/* Left: Editable Calibrated Ledger */}
                  <section className="exp-panel exp-ledger-panel">
                    <div className="exp-panel-head">
                      <div className="exp-panel-title">
                        <Table2 size={15} />
                        <h2>{system?.name || 'Coordinates'}</h2>
                      </div>
                      <span className="exp-count-pill">{result.values.length} pts</span>
                    </div>
                    {controls}
                    <div className="exp-table-scroll">
                      <table className="exp-table">
                        <thead>
                          <tr>
                            <th>#</th>
                            <th>{axes[0]}</th>
                            <th>{axes[1]}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {result.labels.slice(offset, offset + 150).map((pair, j) => {
                            const i = offset + j, source = result.indices[i]
                            const choose = () => setSelection({ source })
                            return (
                              <tr
                                key={source}
                                ref={selected === i ? rowRef : null}
                                aria-selected={selected === i}
                                className={selected === i ? 'is-selected' : ''}
                                onClick={choose}
                                onFocus={choose}
                              >
                                <td>
                                  <button
                                    type="button"
                                    className="exp-row-num"
                                    aria-label={'Select point ' + (source + 1)}
                                    aria-pressed={selected === i}
                                  >
                                    {source + 1}
                                  </button>
                                </td>
                                {pair.map((v, axis) => (
                                  <td key={axis}>
                                    <Field
                                      display={v}
                                      value={['date', 'dms'].includes(axis ? system.sy : system.sx) ? v : String(result.values[i][axis])}
                                      aria-label={axes[axis] + ' row ' + (i + 1)}
                                      disabled={busy || options.duplicates === 'mean'}
                                      commit={value => run('edit', { selected: [result.indices[i]], axis, value })}
                                    />
                                  </td>
                                ))}
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                    {options.duplicates === 'mean' && (
                      <small className="exp-footnote">Mean rows are read-only. Each number identifies the first point at that X.</small>
                    )}
                  </section>

                  {/* Center: Interactive Reconstructed Plot */}
                  <Chart
                    key={curve.id}
                    result={result}
                    curve={curve}
                    axes={axes}
                    system={system}
                    selected={selected}
                    selectPoint={i => setSelection({ source: result.indices[i] })}
                    mean={options.duplicates === 'mean'}
                    lines={connections[curve.id] ?? curve.lines}
                    setLines={lines => setConnections(old => ({ ...old, [curve.id]: lines }))}
                  />

                  {/* Right: 4-Tone KPI Cards + Full Statistics */}
                  <section className="exp-panel exp-stats-panel">
                    <div className="exp-panel-head">
                      <div className="exp-panel-title">
                        <BarChart3 size={15} />
                        <h2>Statistics</h2>
                      </div>
                    </div>

                    {kpiCards.length > 0 && (
                      <div className="exp-kpi-grid">
                        {kpiCards.map(([k, v]) => (
                          <div key={k} className="exp-kpi-card">
                            <span>{k}</span>
                            <strong>{v}</strong>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="exp-stats-scroll">
                      {(() => {
                        const groups = [
                          { id: 'overview', title: 'Summary', tone: '#f59e0b', items: [] },
                          { id: 'x', title: `${axes[0]} Axis`, tone: '#0284c7', items: [] },
                          { id: 'y', title: `${axes[1]} Axis`, tone: '#10b981', items: [] },
                          { id: 'calc', title: 'Geometry & Calculus', tone: '#6366f1', items: [] },
                        ]
                        for (const [k, v] of statEntries) {
                          const low = k.toLowerCase()
                          if (low.startsWith('x ') || low.startsWith('radius ')) groups[1].items.push([k, v])
                          else if (low.startsWith('y ') || low.startsWith('angle ')) groups[2].items.push([k, v])
                          else if (/length|slope|area|integral|arc|span|peak|angle/.test(low)) groups[3].items.push([k, v])
                          else groups[0].items.push([k, v])
                        }
                        return groups.filter(g => g.items.length > 0).map(g => (
                          <div key={g.id} className="exp-stat-group" style={{ '--g-tone': g.tone }}>
                            <div className="exp-stat-group-head">
                              <i aria-hidden="true" />
                              <span>{g.title}</span>
                              {result.derivedStats && <em>Original / Derived</em>}
                            </div>
                            <table className="exp-table exp-table-grouped">
                              <tbody>
                                {g.items.map(([key, v]) => (
                                  <tr key={key}>
                                    <td>{key}</td>
                                    <td className="exp-num">{v}</td>
                                    {result.derivedStats && <td className="exp-num exp-derived">{result.derivedStats[key] ?? '—'}</td>}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        ))
                      })()}
                    </div>

                    <small className="exp-footnote">Population standard deviation. Dates use UTC seconds, DMS uses degrees.</small>

                    {!!Object.keys(result.measures || {}).length && (
                      <details className="exp-measures-details">
                        <summary>Path measurements</summary>
                        <small className="exp-footnote">Use matching X and Y units. Three points give the angle at the middle point.</small>
                        <div className="exp-path-list">
                          {Object.entries(result.measures).map(([key, value]) => (
                            <div key={key} className="exp-path-row">
                              <span>{key}</span>
                              <strong>{value}</strong>
                            </div>
                          ))}
                        </div>
                      </details>
                    )}
                  </section>
                </div>
              )}
            </>
          )}
        </>
      )}
    </main>
  )
}
