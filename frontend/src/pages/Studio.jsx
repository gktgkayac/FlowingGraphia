import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  BarChart3, Check, ChevronDown, Columns2, Crosshair, Download, Eye, EyeOff,
  FolderOpen, Hand, ImagePlus, Layers, Maximize2, Minimize2, Minus,
  PenTool, Pipette, Plus, Ruler, Scan, Search, ShieldCheck, SlidersHorizontal,
  Sparkles, Trash2, Wand2,
} from 'lucide-react'
import { Link, useLocation } from 'react-router-dom'
import './studio.css'
import Calibration, { emptyPage, pointLimit, useCalibration } from './Calibration'
import Manual, { Overlay, useManual } from './Manual'
import Automatic, { ExtractionOverlay, useAutomatic } from './Automatic'
import { ProjectBar, previewFile, changePage, WorkspaceHistory, pageData, restorePage, post, request } from './Projects'
import { useWorkspace, WorkspaceLayer, WorkspaceTools } from './Workspace'
import { preferences } from './Preferences'

const OPACITY_STEPS = [1, 0.55, 0.2, 0]
const LOUPE_ZOOMS = [4, 6, 8]

function formatBytes(bytes) {
  if (!bytes && bytes !== 0) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function toHex(r, g, b) {
  return '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase()
}

function fmtNum(v) {
  if (!Number.isFinite(v)) return '—'
  const a = Math.abs(v)
  if (a === 0) return '0'
  if (a >= 10000 || a < 0.001) return v.toExponential(2)
  return Number(v.toPrecision(4)).toString()
}

// Fast 60fps affine pixel->data mapper for linear Cartesian calibration (used by Alt+Drag Laser Ruler)
function buildAffineMapper(system) {
  if (!system || system.mode !== 'cartesian' || system.sx !== 'linear' || system.sy !== 'linear') return null
  if (!system.points || system.points.length < 3) return null
  const pts = system.points.slice(0, 3).map(p => ({
    px: Number(p.x), py: Number(p.y), dx: Number(p.a), dy: Number(p.b),
  }))
  if (pts.some(p => !Number.isFinite(p.px) || !Number.isFinite(p.py) || !Number.isFinite(p.dx) || !Number.isFinite(p.dy))) {
    return null
  }
  const [p0, p1, p2] = pts
  const u1 = p1.px - p0.px, v1 = p1.py - p0.py
  const u2 = p2.px - p0.px, v2 = p2.py - p0.py
  const det = u1 * v2 - u2 * v1
  if (Math.abs(det) < 1e-9) return null
  return (px, py) => {
    const du = px - p0.px
    const dv = py - p0.py
    const w1 = (du * v2 - dv * u2) / det
    const w2 = (u1 * dv - v1 * du) / det
    return {
      x: p0.dx + w1 * (p1.dx - p0.dx) + w2 * (p2.dx - p0.dx),
      y: p0.dy + w1 * (p1.dy - p0.dy) + w2 * (p2.dy - p0.dy),
    }
  }
}

function CurveSparkline({ points, color }) {
  const path = useMemo(() => {
    if (!points || points.length < 2) return ''
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
    for (const p of points) {
      const x = Array.isArray(p) ? p[0] : p.x
      const y = Array.isArray(p) ? p[1] : p.y
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
    const dx = maxX - minX || 1
    const dy = maxY - minY || 1
    const step = Math.max(1, Math.floor(points.length / 28))
    const coords = []
    for (let i = 0; i < points.length; i += step) {
      const p = points[i]
      const x = Array.isArray(p) ? p[0] : p.x
      const y = Array.isArray(p) ? p[1] : p.y
      const sx = 2 + ((x - minX) / dx) * 44
      const sy = 2 + ((y - minY) / dy) * 16
      coords.push(`${sx.toFixed(1)},${sy.toFixed(1)}`)
    }
    return 'M' + coords.join(' L')
  }, [points])

  if (!path) return <span className="stu-spark-empty">—</span>
  return (
    <svg className="stu-spark" viewBox="0 0 48 20" aria-hidden="true">
      <path d={path} fill="none" stroke={color || 'var(--stu-accent)'} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function Viewport({
  image, choose, loading, page, save, calibrating, digitizing, automatic,
  setTool, recentProjects, onOpenProject, zen, onToggleZen,
  onSelectCurve, onQuickColorCopy, onApplyDewarpFile,
}) {
  const auto = useAutomatic(image, automatic, page, save)
  function sourcePosition(e) {
    const rect = area.current.getBoundingClientRect()
    return [(e.clientX - rect.left - view.x) / view.scale, (e.clientY - rect.top - view.y) / view.scale]
  }
  const manual = useManual(page, image, digitizing, save)
  const system = digitizing && manual.curve ? manual.system : page?.systems[page.active]
  const workspace = useWorkspace(image, page, system, save, auto.settings)
  const [moving, setMoving] = useState(null)
  const [loupe, setLoupe] = useState(false)
  const [loupeZoomIdx, setLoupeZoomIdx] = useState(0)
  const [crosshair, setCrosshair] = useState(false)
  const [opacityIdx, setOpacityIdx] = useState(0)
  const [ruler, setRuler] = useState(null) // { x1, y1, x2, y2, active }
  const [copiedHex, setCopiedHex] = useState('')
  const [lastColor, setLastColor] = useState(null)
  const [checkMode, setCheckMode] = useState(false)
  const [checkPoint, setCheckPoint] = useState(null)
  const [splitMode, setSplitMode] = useState(false)
  const [splitPct, setSplitPct] = useState(50)
  const splitDrag = useRef(false)
  const [verifyData, setVerifyData] = useState(null)
  const [verifyBusy, setVerifyBusy] = useState(false)
  const [dewarpMode, setDewarpMode] = useState(false)
  const [dewarpPts, setDewarpPts] = useState([])
  const [dewarpBusy, setDewarpBusy] = useState(false)
  const [, setPrefTick] = useState(0)
  const pixelBuf = useRef(null)

  useEffect(() => {
    setVerifyData(null)
    setDewarpMode(false)
    setDewarpPts([])
  }, [image?.url])

  async function toggleVisualVerify() {
    if (verifyData) {
      setVerifyData(null)
      return
    }
    const activePts = page?.history?.current?.curves?.flatMap(c => c.points || []) || []
    if (!image?.url || !activePts.length) return
    setVerifyBusy(true)
    try {
      const blob = await (await fetch(image.url)).blob()
      const res = await fetch('/api/visual-confidence?points=' + encodeURIComponent(JSON.stringify(activePts)), {
        method: 'POST',
        body: blob,
        headers: { 'Content-Type': 'image/png' },
      })
      if (res.ok) setVerifyData(await res.json())
    } catch {}
    finally { setVerifyBusy(false) }
  }

  async function applyPerspectiveDewarp() {
    if (!image?.url || dewarpPts.length !== 4 || !onApplyDewarpFile) return
    setDewarpBusy(true)
    try {
      const blob = await (await fetch(image.url)).blob()
      const res = await fetch('/api/perspective-dewarp?corners=' + encodeURIComponent(JSON.stringify(dewarpPts)), {
        method: 'POST',
        body: blob,
        headers: { 'Content-Type': 'image/png' },
      })
      if (res.ok) {
        const png = await res.blob()
        const stem = (image.filename || 'plot').replace(/\.[^.]+$/, '')
        const file = new File([png], `${stem}_dewarped.png`, { type: 'image/png' })
        setDewarpMode(false)
        setDewarpPts([])
        await onApplyDewarpFile(file)
      }
    } catch {}
    finally { setDewarpBusy(false) }
  }

  // Live-react to Settings changes (canvasSurface, zoomStep, checkerColor, snapTolerance, etc.)
  useEffect(() => {
    const bump = () => setPrefTick(t => t + 1)
    window.addEventListener('fg-prefs-changed', bump)
    window.addEventListener('fg-preferences-changed', bump)
    return () => {
      window.removeEventListener('fg-prefs-changed', bump)
      window.removeEventListener('fg-preferences-changed', bump)
    }
  }, [])

  function edit(changes) {
    save({ systems: page.systems.map((s, i) => i === page.active ? { ...s, ...changes } : s) }, moving?.group)
  }
  const area = useRef(null)
  const drag = useRef(null)
  const touchPts = useRef(new Map())
  const pinchDist = useRef(null)
  const [view, setView] = useState({ x: 0, y: 0, scale: 1 })
  const [cursor, setCursor] = useState(null)

  const affineMapper = useMemo(() => buildAffineMapper(system), [system])

  // Load offscreen pixel buffer once per displayURL for 60fps Live RGB/HEX Eyedropper
  useEffect(() => {
    pixelBuf.current = null
    if (!image || !auto.displayURL) return
    let cancelled = false
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      if (cancelled) return
      try {
        const c = document.createElement('canvas')
        c.width = img.naturalWidth || image.width
        c.height = img.naturalHeight || image.height
        const ctx = c.getContext('2d', { willReadFrequently: true })
        ctx.drawImage(img, 0, 0)
        const data = ctx.getImageData(0, 0, c.width, c.height).data
        pixelBuf.current = { width: c.width, height: c.height, data }
      } catch {
        pixelBuf.current = null
      }
    }
    img.src = auto.displayURL
    return () => { cancelled = true }
  }, [image?.url, auto.displayURL])

  function center(fit) {
    if (!area.current || !image) return
    const { clientWidth: w, clientHeight: h } = area.current
    const scale = fit ? Math.min((w - 40) / image.width, (h - 68) / image.height) : 1
    setView({ x: (w - image.width * scale) / 2, y: (h - image.height * scale) / 2 + 12, scale })
    setCursor(null)
  }

  useLayoutEffect(() => {
    if (!image || !area.current) return
    const observer = new ResizeObserver(() => center(true))
    observer.observe(area.current)
    return () => observer.disconnect()
  }, [image?.url])

  function zoom(factor, x, y) {
    setView(old => {
      const scale = Math.max(0.001, Math.min(64, old.scale * factor))
      const ratio = scale / old.scale
      return { scale, x: x + (old.x - x) * ratio, y: y + (old.y - y) * ratio }
    })
  }

  useEffect(() => {
    const node = area.current
    if (!node) return
    function wheel(event) {
      if (!image) return
      event.preventDefault()
      if (manual.gesture.current || auto.drag.current || workspace.drag.current) return
      const rect = node.getBoundingClientRect()
      const cx = event.clientX - rect.left
      const cy = event.clientY - rect.top
      // Touchpad two-finger pinch-to-zoom (ctrlKey === true)
      if (event.ctrlKey) {
        const smoothFactor = Math.exp(-event.deltaY * 0.01)
        zoom(smoothFactor, cx, cy)
        return
      }
      // Touchpad two-finger pan (horizontal delta or smooth sub-wheel pixel deltas on mobile/touchpad)
      const isTouchpadPan =
        Math.abs(event.deltaX) > 0 ||
        (event.deltaMode === 0 && Math.abs(event.deltaY) < 48 && window.innerWidth <= 860)
      if (isTouchpadPan) {
        setView(old => ({ ...old, x: old.x - event.deltaX, y: old.y - event.deltaY }))
        return
      }
      // Standard mouse wheel zoom
      const factor = preferences().zoomStep || 1.2
      zoom(event.deltaY < 0 ? factor : 1 / factor, cx, cy)
    }
    node.addEventListener('wheel', wheel, { passive: false })
    return () => node.removeEventListener('wheel', wheel)
  }, [image?.url])

  function move(event) {
    if (!image) return
    // Two-finger touch Pinch-to-Zoom for mobile
    if (event.pointerType === 'touch' && touchPts.current.has(event.pointerId)) {
      touchPts.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
      if (touchPts.current.size === 2) {
        const [a, b] = Array.from(touchPts.current.values())
        const dist = Math.hypot(b.x - a.x, b.y - a.y)
        if (pinchDist.current && dist > 8) {
          const rect = area.current.getBoundingClientRect()
          const midX = (a.x + b.x) / 2 - rect.left
          const midY = (a.y + b.y) / 2 - rect.top
          zoom(dist / pinchDist.current, midX, midY)
        }
        pinchDist.current = dist
        return
      }
    }
    if (ruler?.active) {
      const [sx, sy] = sourcePosition(event)
      setRuler(r => r ? { ...r, x2: sx, y2: sy } : null)
      const rect = area.current.getBoundingClientRect()
      setCursor({ x: event.clientX - rect.left, y: event.clientY - rect.top })
      return
    }
    if (workspace.drag.current) return workspace.move(sourcePosition(event))
    if (auto.drag.current) {
      auto.move(...sourcePosition(event))
      return
    }
    if (manual.gesture.current) {
      manual.slide(event, view.scale)
      return
    }
    const rect = area.current.getBoundingClientRect()
    const x = event.clientX - rect.left
    const y = event.clientY - rect.top
    if (drag.current) {
      const dx = event.clientX - drag.current.x
      const dy = event.clientY - drag.current.y
      setView(old => ({ ...old, x: old.x + dx, y: old.y + dy }))
      drag.current = { x: event.clientX, y: event.clientY }
    }
    if (moving !== null) place(x - moving.dx, y - moving.dy, moving.index)
    setCursor({ x, y })
  }

  function place(x, y, index) {
    const point = { x: (x - view.x) / view.scale, y: (y - view.y) / view.scale }
    if (point.x < 0 || point.y < 0 || point.x >= image.width || point.y >= image.height) return
    const points = [...system.points]
    if (index === undefined) {
      if (points.length >= pointLimit(system)) return
      const slot = [0, 1, 2, 3].find(n => !points.some(p => p.slot === n))
      points.push({ ...point, slot, a: '', b: '' })
      points.sort((a, b) => a.slot - b.slot)
    } else points[index] = { ...points[index], ...point }
    edit({ points })
  }

  // Invert the same translation and uniform scale used by the image.
  const px = cursor ? Math.floor((cursor.x - view.x) / view.scale) : null
  const py = cursor ? Math.floor((cursor.y - view.y) / view.scale) : null
  const inside = Boolean(cursor && image && px >= 0 && py >= 0 && px < image.width && py < image.height)
  const status = useCalibration(
    system,
    image,
    inside ? (cursor.x - view.x) / view.scale : null,
    inside ? (cursor.y - view.y) / view.scale : null,
  )

  // Live RGB/HEX sample at cursor (cached in lastColor so clicking the telemetry pill works smoothly)
  const sampledColor = useMemo(() => {
    if (!inside || !pixelBuf.current) return null
    const { width, height, data } = pixelBuf.current
    const sx = Math.min(width - 1, Math.max(0, Math.round((px / image.width) * width)))
    const sy = Math.min(height - 1, Math.max(0, Math.round((py / image.height) * height)))
    const idx = (sy * width + sx) * 4
    const r = data[idx], g = data[idx + 1], b = data[idx + 2]
    return { r, g, b, hex: toHex(r, g, b) }
  }, [inside, px, py, image?.width, image?.height])

  useEffect(() => {
    if (sampledColor) setLastColor(sampledColor)
  }, [sampledColor])

  useEffect(() => {
    setLastColor(null)
    setRuler(null)
    setCheckMode(false)
    setCheckPoint(null)
  }, [image?.url])

  useEffect(() => {
    if (!calibrating) { setCheckMode(false); setCheckPoint(null) }
  }, [calibrating])

  const activeColor = sampledColor || lastColor

  function copySampledHex() {
    if (!activeColor) return
    navigator.clipboard?.writeText(activeColor.hex).catch(() => {})
    setCopiedHex(activeColor.hex)
    onQuickColorCopy?.(activeColor.hex)
    setTimeout(() => setCopiedHex(''), 1600)
  }

  function step(factor) {
    zoom(factor, area.current.clientWidth / 2, area.current.clientHeight / 2)
  }

  // CAD-style keyboard hotkeys (1-5 tools, M loupe, G crosshair, C copy color, F fit, 0 1:1, Tab zen, Esc clear ruler)
  useEffect(() => {
    function onKey(e) {
      if (e.ctrlKey || e.metaKey || e.altKey) return
      const tag = e.target?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return
      const k = e.key.toLowerCase()
      if (k === '1') setTool('pan')
      else if (k === '2' && image) setTool('calibration')
      else if (k === '3' && image) setTool('manual')
      else if (k === '4' && image) setTool('processing')
      else if (k === '5' && image) setTool('auto')
      else if (k === 'm' && image) setLoupe(v => !v)
      else if (k === 'g' && image) setCrosshair(v => !v)
      else if (k === 'c' && image && activeColor) copySampledHex()
      else if (k === 'f' && image) center(true)
      else if (k === '0' && image) center(false)
      else if (k === 'tab' && image) { e.preventDefault(); onToggleZen?.() }
      else if (k === 'escape' && ruler) setRuler(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [image, activeColor, ruler])

  // Listen to live canvas commands dispatched by Graphia Flux
  useEffect(() => {
    function onStudioCmd(e) {
      const cmd = e.detail
      if (!cmd) return
      if (cmd.type === 'loupe') setLoupe(v => (typeof cmd.value === 'boolean' ? cmd.value : !v))
      else if (cmd.type === 'crosshair') setCrosshair(v => (typeof cmd.value === 'boolean' ? cmd.value : !v))
      else if (cmd.type === 'fit' && image) center(true)
      else if (cmd.type === 'actual' && image) center(false)
      else if (cmd.type === 'zoomIn' && image) step(1.25)
      else if (cmd.type === 'zoomOut' && image) step(0.8)
      else if (cmd.type === 'opacity') setOpacityIdx(i => (typeof cmd.value === 'number' ? cmd.value : (i + 1) % OPACITY_STEPS.length))
      else if (cmd.type === 'zen') onToggleZen?.(cmd.value)
    }
    window.addEventListener('fg-studio-cmd', onStudioCmd)
    return () => window.removeEventListener('fg-studio-cmd', onStudioCmd)
  }, [image])

  const loupeZoom = LOUPE_ZOOMS[loupeZoomIdx]
  const loupeSize = 152
  const surfaceW = area.current?.clientWidth || 800
  const surfaceH = area.current?.clientHeight || 600
  const loupeLeft = cursor ? (cursor.x + 28 + loupeSize > surfaceW ? cursor.x - loupeSize - 24 : cursor.x + 24) : 0
  const loupeTop = cursor ? Math.min(surfaceH - loupeSize - 12, Math.max(54, cursor.y - loupeSize / 2)) : 0
  const srcX = cursor ? (cursor.x - view.x) / view.scale : 0
  const srcY = cursor ? (cursor.y - view.y) / view.scale : 0
  const bgOpacity = OPACITY_STEPS[opacityIdx]

  // Compute Laser Ruler telemetry
  const rulerStats = useMemo(() => {
    if (!ruler) return null
    const dpx = ruler.x2 - ruler.x1
    const dpy = ruler.y2 - ruler.y1
    const distPx = Math.hypot(dpx, dpy)
    if (distPx < 2) return null
    const sx1 = view.x + ruler.x1 * view.scale
    const sy1 = view.y + ruler.y1 * view.scale
    const sx2 = view.x + ruler.x2 * view.scale
    const sy2 = view.y + ruler.y2 * view.scale
    let dataDelta = null
    if (affineMapper) {
      const a = affineMapper(ruler.x1, ruler.y1)
      const b = affineMapper(ruler.x2, ruler.y2)
      const dx = b.x - a.x
      const dy = b.y - a.y
      const slope = Math.abs(dx) > 1e-12 ? dy / dx : null
      dataDelta = { dx, dy, dist: Math.hypot(dx, dy), slope }
    }
    return { sx1, sy1, sx2, sy2, dpx, dpy, distPx, dataDelta }
  }, [ruler, view, affineMapper])

  return (
    <>
      <div className="viewer">
        {/* Floating Glass Canvas HUD */}
        <fieldset className="studio-hud" disabled={!image}>
          <div className="stu-hud-group">
            <button aria-label="Zoom out" onClick={() => step(0.8)} title="Zoom out"><Minus /></button>
            <span className="stu-hud-zoom">{image ? `${Math.round(view.scale * 100)}%` : '—'}</span>
            <button aria-label="Zoom in" onClick={() => step(1.25)} title="Zoom in"><Plus /></button>
            <button onClick={() => center(true)} title="Fit image (F)"><Scan /><span>Fit</span></button>
            <button onClick={() => center(false)} title="Actual pixels (0)"><span>1:1</span></button>
          </div>

          <span className="stu-hud-sep" aria-hidden="true" />

          <div className="stu-hud-group">
            <button
              type="button"
              className={loupe ? 'is-hud-on' : ''}
              onClick={() => setLoupe(v => !v)}
              title="Magnifier Loupe (M)"
            >
              <Search /><span>Loupe</span>
            </button>
            {loupe && (
              <button
                type="button"
                className="stu-hud-chip"
                onClick={() => setLoupeZoomIdx(i => (i + 1) % LOUPE_ZOOMS.length)}
                title="Cycle loupe magnification (4× / 6× / 8×)"
              >
                {loupeZoom}×
              </button>
            )}
            <button
              type="button"
              className={crosshair ? 'is-hud-on' : ''}
              onClick={() => setCrosshair(v => !v)}
              title="Full-Canvas Laser Crosshair (G)"
            >
              <Crosshair /><span>Guides</span>
            </button>
            <button
              type="button"
              className={opacityIdx > 0 ? 'is-hud-on' : ''}
              onClick={() => setOpacityIdx(i => (i + 1) % OPACITY_STEPS.length)}
              title="Dim source plot to verify vector points (100% / 55% / 20% / 0%)"
            >
              {bgOpacity === 0 ? <EyeOff /> : <Eye />}
              <span>{Math.round(bgOpacity * 100)}%</span>
            </button>
            <button
              type="button"
              className={splitMode ? 'is-hud-on' : ''}
              onClick={() => setSplitMode(v => !v)}
              title="Before / After split curtain (Raw plot vs Digitized overlay)"
            >
              <Columns2 size={14} /><span>Split</span>
            </button>
            <button
              type="button"
              className={verifyData ? 'is-hud-on' : ''}
              disabled={verifyBusy || !(page?.history?.current?.curves?.some(c => c.points?.length > 0))}
              onClick={toggleVisualVerify}
              title="Visual Overlay Validation & Match Confidence Score"
            >
              <ShieldCheck size={14} /><span>{verifyBusy ? '…' : (verifyData ? `${verifyData.confidence_pct}%` : 'Verify')}</span>
            </button>
            <button
              type="button"
              className={dewarpMode ? 'is-hud-on' : ''}
              onClick={() => { setDewarpMode(v => !v); setDewarpPts([]) }}
              title="4-Corner OpenCV Perspective Dewarp (straighten tilted camera photos)"
            >
              <Scan size={14} /><span>Dewarp</span>
            </button>
          </div>

          {image && (
            <>
              <span className="stu-hud-sep" aria-hidden="true" />
              <details className="layers">
                <summary><Layers size={14} /><span>Layers</span></summary>
                <WorkspaceTools workspace={workspace} image={image} />
              </details>
            </>
          )}

          {workspace.capture && (
            <div className="stu-hud-group stu-hud-alert">
              <small>{workspace.capture.kind} · {workspace.capture.points.length} pts</small>
              {workspace.capture.kind === 'area' && (
                <button disabled={workspace.capture.points.length < 3} onClick={() => workspace.commit(workspace.capture.points)}>
                  Finish
                </button>
              )}
              <button onClick={() => workspace.measure(null)}>Cancel</button>
            </div>
          )}
          {workspace.message && (
            <button className="stu-hud-alert" onClick={() => workspace.setMessage('')}>{workspace.message}</button>
          )}
          {workspace.tool && (
            <button className="stu-hud-alert" onClick={() => workspace.arm('')}>Cancel guide</button>
          )}
        </fieldset>

        {/* Main Spatial Canvas Surface */}
        <div
          className={`surface surface-${preferences().canvasSurface || 'grid'}${calibrating || digitizing || auto.action || workspace.capture || workspace.tool ? ' placing' : ''}`}
          ref={area}
          onPointerDown={e => {
            if (!image || loading) return
            if (e.pointerType === 'touch') {
              touchPts.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
              if (touchPts.current.size === 2) {
                const [a, b] = Array.from(touchPts.current.values())
                pinchDist.current = Math.hypot(b.x - a.x, b.y - a.y)
                drag.current = null
                return
              }
            }
            if (e.button !== 0 || !e.isPrimary) return
            // 4-Corner Perspective Dewarp click capture
            if (dewarpMode) {
              const [sx, sy] = sourcePosition(e)
              if (sx >= 0 && sy >= 0 && sx < image.width && sy < image.height) {
                setDewarpPts(prev => prev.length >= 4 ? [[sx, sy]] : [...prev, [sx, sy]])
              }
              return
            }
            e.currentTarget.setPointerCapture(e.pointerId)
            // Alt + Drag = Instant Laser Measure Ruler
            if (e.altKey) {
              const [sx, sy] = sourcePosition(e)
              setRuler({ x1: sx, y1: sy, x2: sx, y2: sy, active: true })
              return
            }
            if (ruler && !ruler.active) setRuler(null)
            if (workspace.capture && !e.shiftKey) {
              const [x, y] = sourcePosition(e)
              if (x >= 0 && y >= 0 && x < image.width && y < image.height) workspace.vertex([x, y], view.scale)
              return
            }
            if (!e.shiftKey && workspace.start(e, sourcePosition(e))) return
            if (automatic && auto.action && !e.shiftKey) {
              auto.start(...sourcePosition(e))
              return
            }
            if (digitizing && !e.shiftKey) {
              const [x, y] = sourcePosition(e)
              manual.start(e, x >= 0 && y >= 0 && x < image.width && y < image.height ? [x, y] : null)
              return
            }
            if (calibrating && !e.shiftKey) {
              const rect = area.current.getBoundingClientRect()
              const x = e.clientX - rect.left
              const y = e.clientY - rect.top
              // Feature #7: Calibration Residual Check (4th-point accuracy probe)
              if (checkMode) {
                const [sx, sy] = sourcePosition(e)
                if (sx >= 0 && sy >= 0 && sx < image.width && sy < image.height) {
                  setCheckPoint({ x: sx, y: sy, loading: true, values: null, labels: null })
                  fetch('/api/calibration', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      system: { ...system, width: image.width, height: image.height },
                      pixel: [sx, sy],
                    }),
                  })
                    .then(r => r.json())
                    .then(data => {
                      setCheckPoint({ x: sx, y: sy, loading: false, values: data.values || null, labels: data.labels || null, error: data.error || '' })
                    })
                    .catch(() => setCheckPoint({ x: sx, y: sy, loading: false, error: 'Calibration API unavailable.' }))
                }
                return
              }
              const marker = e.target.dataset.marker
              if (marker !== undefined) {
                const point = system.points[marker]
                setMoving({
                  group: crypto.randomUUID(),
                  index: Number(marker),
                  dx: x - view.x - point.x * view.scale,
                  dy: y - view.y - point.y * view.scale,
                })
              } else if (workspace.grid.snap) {
                workspace.snap(sourcePosition(e), view.scale)
                  .then(([a, b]) => place(view.x + a * view.scale, view.y + b * view.scale))
                  .catch(err => workspace.setMessage(err.message))
              } else place(x, y)
              return
            }
            drag.current = { x: e.clientX, y: e.clientY }
          }}
          onPointerUp={e => {
            touchPts.current.delete(e.pointerId)
            if (touchPts.current.size < 2) pinchDist.current = null
            if (ruler?.active) {
              setRuler(r => r ? { ...r, active: false } : null)
              return
            }
            workspace.drag.current
              ? workspace.move(sourcePosition(e), true)
              : auto.drag.current
                ? auto.move(...sourcePosition(e), true)
                : manual.finish(e, view.scale, workspace.snap)
          }}
          onLostPointerCapture={() => {
            drag.current = null
            setMoving(null)
            setRuler(r => (r?.active ? { ...r, active: false } : r))
            manual.cancel()
            auto.stop()
            workspace.cancel()
          }}
          onPointerMove={move}
          onPointerLeave={() => setCursor(null)}
        >
          {image ? (
            <img
              hidden={!auto.draft && workspace.background === 'hidden'}
              src={auto.displayURL}
              alt={image.filename}
              draggable={false}
              width={image.width}
              height={image.height}
              style={{
                transform: `translate(${view.x}px,${view.y}px) scale(${view.scale})`,
                opacity: bgOpacity,
              }}
            />
          ) : (
            <div className="studio-empty-stage">
              <button className="drop" disabled={loading} onClick={choose}>
                <ImagePlus />
                <strong>Drop a scientific plot here</strong>
                <small>Choose a file or paste directly with Ctrl+V</small>
                <span className="stu-drop-formats">PNG · JPEG · BMP · TIFF · PDF</span>
              </button>
              {recentProjects?.length > 0 && (
                <div className="studio-recent-strip">
                  <span>Or resume a saved project</span>
                  <div className="studio-recent-pills">
                    {recentProjects.map(p => (
                      <button key={p.id} type="button" className="studio-recent-pill" onClick={() => onOpenProject(p.id)}>
                        <FolderOpen size={13} />
                        <span>{p.name}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Full-Canvas Precision Laser Crosshair (G) */}
          {image && crosshair && cursor && (
            <div className="studio-crosshair" aria-hidden="true">
              <div className="studio-cross-h" style={{ top: cursor.y }} />
              <div className="studio-cross-v" style={{ left: cursor.x }} />
            </div>
          )}

          {/* Alt + Drag Instant Laser Measure Ruler */}
          {image && rulerStats && (
            <div className="studio-ruler-layer" aria-hidden="true">
              <svg>
                <line className="stu-ruler-proj" x1={rulerStats.sx1} y1={rulerStats.sy1} x2={rulerStats.sx2} y2={rulerStats.sy1} />
                <line className="stu-ruler-proj" x1={rulerStats.sx2} y1={rulerStats.sy1} x2={rulerStats.sx2} y2={rulerStats.sy2} />
                <line className="stu-ruler-main" x1={rulerStats.sx1} y1={rulerStats.sy1} x2={rulerStats.sx2} y2={rulerStats.sy2} />
                <circle className="stu-ruler-dot" cx={rulerStats.sx1} cy={rulerStats.sy1} r="4" />
                <circle className="stu-ruler-dot" cx={rulerStats.sx2} cy={rulerStats.sy2} r="4" />
              </svg>
              <div
                className="studio-ruler-card"
                style={{
                  left: Math.min(surfaceW - 190, Math.max(14, (rulerStats.sx1 + rulerStats.sx2) / 2 + 12)),
                  top: Math.max(58, (rulerStats.sy1 + rulerStats.sy2) / 2 - 28),
                }}
              >
                {rulerStats.dataDelta ? (
                  <>
                    <div><span>ΔX</span><strong>{fmtNum(rulerStats.dataDelta.dx)}</strong></div>
                    <div><span>ΔY</span><strong>{fmtNum(rulerStats.dataDelta.dy)}</strong></div>
                    {rulerStats.dataDelta.slope !== null && (
                      <div><span>Slope</span><strong>{fmtNum(rulerStats.dataDelta.slope)}</strong></div>
                    )}
                  </>
                ) : (
                  <>
                    <div><span>Δpx</span><strong>{Math.round(rulerStats.dpx)}, {Math.round(rulerStats.dpy)}</strong></div>
                    <div><span>Dist</span><strong>{rulerStats.distPx.toFixed(1)} px</strong></div>
                  </>
                )}
              </div>
            </div>
          )}

          {/* Upgraded 4×/6×/8× Precision Loupe with Calibrated Readout + Live Color */}
          {image && loupe && inside && (
            <div
              className="studio-loupe"
              style={{ left: loupeLeft, top: loupeTop, width: loupeSize, height: loupeSize }}
              aria-hidden="true"
            >
              <img
                src={auto.displayURL}
                alt=""
                width={image.width}
                height={image.height}
                style={{
                  transform: `translate(${loupeSize / 2 - srcX * loupeZoom}px, ${loupeSize / 2 - srcY * loupeZoom}px) scale(${loupeZoom})`,
                }}
              />
              <div className="studio-loupe-cross" />
              <span className="studio-loupe-zoom-badge">{loupeZoom}×</span>
              <span className="studio-loupe-tag">
                {sampledColor && <i className="stu-loupe-swatch" style={{ background: sampledColor.hex }} />}
                {status.labels ? status.labels.join(' · ') : `${px}, ${py}`}
              </span>
            </div>
          )}

          {image && (
            <WorkspaceLayer
              workspace={auto.draft ? { ...workspace, mask: null } : workspace}
              view={view}
              image={image}
              editable={!automatic && !digitizing && !calibrating}
            />
          )}
          {!automatic && system?.points.map((p, i) => (
            <span
              key={p.slot}
              className="marker"
              data-marker={i}
              style={{ left: view.x + p.x * view.scale, top: view.y + p.y * view.scale }}
            >
              {p.slot + 1}
            </span>
          ))}
          {calibrating && checkPoint && (
            <span
              className="marker marker-check"
              title="Calibration accuracy check point"
              style={{ left: view.x + checkPoint.x * view.scale, top: view.y + checkPoint.y * view.scale }}
            >
              ✓
            </span>
          )}
          {automatic ? <ExtractionOverlay auto={auto} view={view} /> : <Overlay manual={manual} view={view} />}

          {/* Before / After Split Curtain (Raw original left vs Digitized overlay right) */}
          {image && splitMode && (
            <>
              <div className="stu-split-raw" style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }} aria-hidden="true">
                <img
                  src={image.url}
                  alt=""
                  draggable={false}
                  width={image.width}
                  height={image.height}
                  style={{ transform: `translate(${view.x}px,${view.y}px) scale(${view.scale})` }}
                />
                <span className="stu-split-tag is-left">BEFORE · Raw</span>
              </div>
              <span className="stu-split-tag is-right">AFTER · Digitized</span>
              <div
                className="stu-split-divider"
                style={{ left: `${splitPct}%` }}
                onPointerDown={e => {
                  e.stopPropagation()
                  splitDrag.current = true
                  e.currentTarget.setPointerCapture(e.pointerId)
                }}
                onPointerMove={e => {
                  if (!splitDrag.current || !area.current) return
                  e.stopPropagation()
                  const rect = area.current.getBoundingClientRect()
                  const pct = ((e.clientX - rect.left) / rect.width) * 100
                  setSplitPct(Math.max(5, Math.min(95, pct)))
                }}
                onPointerUp={e => { splitDrag.current = false; e.stopPropagation() }}
              >
                <span className="stu-split-knob">⇆</span>
              </div>
            </>
          )}

          {/* Visual Overlay Validation Halos + Confidence Pill */}
          {image && verifyData && (
            <>
              <svg className="stu-verify-svg" aria-hidden="true">
                {verifyData.points.map((pt, idx) => (
                  <circle
                    key={idx}
                    cx={view.x + pt.x * view.scale}
                    cy={view.y + pt.y * view.scale}
                    r={pt.status === 'good' ? 4.5 : 6.5}
                    className={`stu-vdot is-${pt.status}`}
                  />
                ))}
              </svg>
              <div className="stu-verify-pill" role="status" onPointerDown={e => e.stopPropagation()}>
                <ShieldCheck size={14} />
                <strong>Match {verifyData.confidence_pct}%</strong>
                <span>{verifyData.mean_px_err} px avg · {verifyData.good} ok · {verifyData.warn} warn · {verifyData.bad} off</span>
                <button type="button" onClick={() => setVerifyData(null)}>×</button>
              </div>
            </>
          )}

          {/* 4-Corner Perspective Dewarp Overlay & Action Bar */}
          {image && dewarpMode && (
            <>
              <svg className="stu-verify-svg" aria-hidden="true">
                {dewarpPts.length >= 2 && (
                  <polygon
                    points={dewarpPts.map(([x, y]) => `${view.x + x * view.scale},${view.y + y * view.scale}`).join(' ')}
                    fill="rgba(2, 132, 199, 0.14)"
                    stroke="#0284c7"
                    strokeWidth="2"
                    strokeDasharray="6 4"
                  />
                )}
                {dewarpPts.map(([x, y], i) => (
                  <g key={i} transform={`translate(${view.x + x * view.scale} ${view.y + y * view.scale})`}>
                    <circle r="10" fill="#0284c7" stroke="#fff" strokeWidth="2" />
                    <text textAnchor="middle" dy="4" fill="#fff" fontSize="11" fontWeight="700">{i + 1}</text>
                  </g>
                ))}
              </svg>
              <div className="stu-dewarp-bar" role="status" onPointerDown={e => e.stopPropagation()}>
                <span>Click 4 plot corners ({dewarpPts.length}/4)</span>
                <button type="button" disabled={dewarpPts.length !== 4 || dewarpBusy} className="is-primary" onClick={applyPerspectiveDewarp}>
                  {dewarpBusy ? 'Dewarping…' : 'Apply Dewarp'}
                </button>
                <button type="button" onClick={() => setDewarpPts([])}>Reset</button>
                <button type="button" onClick={() => { setDewarpMode(false); setDewarpPts([]) }}>Cancel</button>
              </div>
            </>
          )}

          {workspace.grid.checker && !!workspace.geometry?.warnings.length && (
            <small className="axis-note">{workspace.geometry.warnings.join(' ')}</small>
          )}
          {loading && <strong className="stu-loading-pill" role="status">Loading image…</strong>}
        </div>

        {/* Dual-Unit Precision Telemetry Bar */}
        <footer className="studio-telemetry">
          <div className="stu-tel-left">
            {status.labels ? (
              <span className="stu-tel-cal">
                <i className="stu-tel-dot" />
                <strong>{system.mode === 'polar' ? 'R, θ' : 'X, Y'}</strong>
                <span>{status.labels.join('  /  ')}</span>
              </span>
            ) : (
              <span className="stu-tel-hint">
                {calibrating || digitizing
                  ? 'Click to place · Shift+drag to pan · Alt+drag ruler'
                  : 'Drag to pan · Scroll to zoom · Alt+drag ruler · G guides'}
              </span>
            )}
          </div>

          <div className="stu-tel-right">
            {image && activeColor && (
              <button
                type="button"
                className="stu-eyedropper-pill"
                onClick={copySampledHex}
                title="Click or press C to copy sampled pixel hex"
              >
                <i className="stu-eye-dot" style={{ background: activeColor.hex }} />
                <span>{copiedHex ? `Copied ${copiedHex}` : activeColor.hex}</span>
                {copiedHex ? <Check size={11} /> : <Pipette size={11} />}
              </button>
            )}
            {rulerStats && (
              <span className="stu-ruler-badge" title="Press Esc or click canvas to clear ruler">
                <Ruler size={11} />
                {rulerStats.dataDelta
                  ? `ΔX ${fmtNum(rulerStats.dataDelta.dx)} · ΔY ${fmtNum(rulerStats.dataDelta.dy)}`
                  : `${rulerStats.distPx.toFixed(1)} px`}
              </span>
            )}
            <output>{inside ? `X ${px}  Y ${py} px` : 'X —  Y — px'}</output>
          </div>
        </footer>
      </div>

      {/* Right Context Inspector (hidden in Zen mode) */}
      {!zen && calibrating && (
        <Calibration
          image={image}
          page={page}
          save={save}
          edit={edit}
          status={status}
          checkMode={checkMode}
          setCheckMode={setCheckMode}
          checkPoint={checkPoint}
          setCheckPoint={setCheckPoint}
        />
      )}
      {!zen && digitizing && <Manual manual={manual} page={page} />}
      {!zen && automatic && <Automatic auto={auto} mode={automatic} setTool={setTool} page={page} manual={manual} />}
    </>
  )
}

export default function Studio({ image, setImage, project }) {
  const { state } = useLocation()
  const [tool, setTool] = useState(state?.tool || 'pan')
  useEffect(() => {
    if (state?.tool) setTool(state.tool)
  }, [state?.tool])
  const [zen, setZen] = useState(() => typeof window !== 'undefined' && window.innerWidth <= 860)
  const selectTool = nextTool => {
    setTool(nextTool)
    if (typeof window !== 'undefined' && window.innerWidth <= 860 && nextTool !== 'pan') {
      setZen(false)
    }
  }
  const [preserve, setPreserve] = useState(false)
  const [allProjects, setAllProjects] = useState([])
  const [copiedNote, setCopiedNote] = useState('')
  const input = useRef(null)
  const pending = useRef(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const choose = () => input.current.click()

  const calibrating = !!image && tool === 'calibration'
  const digitizing = !!image && tool === 'manual'
  const automatic = image && ['auto', 'processing'].includes(tool) ? tool : null

  const page = image?.pages[image.number]
  const activeSystem = page?.systems?.[page.active]
  const calNeeded = activeSystem ? pointLimit(activeSystem) : 3
  const calPlaced = activeSystem?.points?.length || 0
  const calReady = calPlaced >= calNeeded && (activeSystem?.points || []).every(p => {
    if (activeSystem.mode === 'cartesian') return p.a !== '' && p.b !== ''
    if (activeSystem.mode === 'floating') return p.a !== ''
    if (activeSystem.mode === 'polar') return p.slot === 0 || (p.a !== '' && p.b !== '')
    return p.slot === 0 || p.a !== ''
  })
  const curves = page?.history?.current?.curves || []
  const totalPoints = curves.reduce((sum, c) => sum + (c.points?.length || 0), 0)

  function save(nextPage, group) {
    if (nextPage.travel) return project.travel(nextPage.travel)
    setImage(old => old?.url !== image.url ? old : ({
      ...old,
      pages: { ...old.pages, [old.number]: changePage(old.pages[old.number], nextPage, group) },
    }))
  }

  useEffect(() => {
    const loadProjects = () => {
      request('projects')
        .then(r => r.json())
        .then(list => { if (Array.isArray(list)) setAllProjects(list) })
        .catch(() => {})
    }
    loadProjects()
    window.addEventListener('fg-library-changed', loadProjects)
    return () => window.removeEventListener('fg-library-changed', loadProjects)
  }, [image?.url, project.record?.id])

  async function open(file, number = 1, switching = false) {
    const keep = !switching && preserve && !!image
    if (!file || pending.current || (!switching && !keep && image && !project.discard())) return
    const controller = new AbortController()
    pending.current = controller
    setError('')
    setLoading(true)
    try {
      const source = await previewFile(file, keep ? image.number : number, controller.signal)
      if (keep) {
        try {
          if (image.count !== source.count) throw new Error('Page counts differ. Use a matching source or disable preservation.')
          if (!window.confirm('Confirm the same full-frame plot on every page, in the same order, with no crop, padding, shift or rotation. Scale all references and captured points to the new resolution?')) return
          const pages = {}
          for (const [key, pg] of Object.entries(image.pages)) {
            const current = Number(key) === image.number
            const active = Number(key) === source.number
            let oldPage, newPage
            try {
              oldPage = current ? image : await previewFile(image.file, Number(key), controller.signal)
              newPage = active ? source : await previewFile(file, Number(key), controller.signal)
              const response = await post('projects/remap/page', {
                before: [oldPage.width, oldPage.height], after: [newPage.width, newPage.height], page: pageData(pg),
              }, controller.signal)
              pages[key] = restorePage(await response.json())
            } finally {
              if (!current && oldPage) URL.revokeObjectURL(oldPage.url)
              if (!active && newPage) URL.revokeObjectURL(newPage.url)
            }
          }
          setImage({ ...source, pages, replacement: true })
          source.committed = true
        } finally {
          if (!source.committed) URL.revokeObjectURL(source.url)
        }
        setPreserve(false)
        return
      }
      if (!switching) project.setRecord(null)
      setImage(old => {
        const pages = switching ? old.pages : {}
        return { ...source, pages: { ...pages, [number]: pages[number] || emptyPage() } }
      })
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof TypeError ? 'Cannot reach the local API.' : err.message)
    } finally {
      pending.current = null
      if (!controller.signal.aborted) setLoading(false)
    }
  }

  useEffect(() => {
    function paste(event) {
      if (event.target instanceof HTMLInputElement && event.target.type === 'text') return
      const file = event.clipboardData.files[0]
      if (file) open(file)
      else setError('Copy an image before pasting.')
    }
    window.addEventListener('paste', paste)
    return () => {
      pending.current?.abort()
      window.removeEventListener('paste', paste)
    }
  }, [image, project.dirty, project.busy])

  function jumpToCurve(curveIdx) {
    if (!page?.history?.current) return
    save({ history: { current: { ...page.history.current, active: curveIdx } }, selection: true })
    setTool('manual')
  }

  const tools = [
    { id: 'pan', label: 'Pan & Inspect', key: '1', icon: Hand, tone: 'tool-pan', active: !calibrating && !digitizing && !automatic, disabled: false },
    { id: 'calibration', label: 'Calibration', key: '2', icon: Crosshair, tone: 'tool-cal', active: calibrating, disabled: !image },
    { id: 'manual', label: 'Manual Trace', key: '3', icon: PenTool, tone: 'tool-manual', active: digitizing, disabled: !image },
    { id: 'processing', label: 'Image Processing', key: '4', icon: SlidersHorizontal, tone: 'tool-proc', active: automatic === 'processing', disabled: !image },
    { id: 'auto', label: 'Auto Extraction', key: '5', icon: Sparkles, tone: 'tool-auto', active: automatic === 'auto', disabled: !image },
  ]

  const studioClasses = [
    'studio',
    calibrating ? 'calibrating' : digitizing || automatic ? 'digitizing' : '',
    zen ? 'is-zen' : '',
  ].filter(Boolean).join(' ')

  return (
    <main
      className={studioClasses}
      onDragOver={e => e.preventDefault()}
      onDrop={e => { e.preventDefault(); open(e.dataTransfer.files[0]) }}
    >
      {/* Frameless Compact 42px Studio Bar */}
      <header className="studio-bar">
        <div className="studio-bar-left">
          <div className="stu-proj-switcher">
            <FolderOpen size={14} className="stu-proj-icon" />
            <select
              aria-label="Switch project"
              value={project.record?.id || ''}
              onChange={e => { if (e.target.value) project.open(e.target.value, null, null) }}
            >
              <option value="">{project.record?.name || (image ? 'Untitled session' : 'Select project…')}</option>
              {allProjects.map(p => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
            <ChevronDown size={12} className="stu-proj-chev" />
            {project.dirty && <span className="stu-unsaved-dot" title="Unsaved changes" />}
          </div>

          {image && (
            <>
              <span className="stu-bar-sep" aria-hidden="true" />
              <button
                type="button"
                className={`stu-cal-pill ${calReady ? 'is-ok' : 'is-warn'}`}
                onClick={() => setTool('calibration')}
                title="Open Calibration (2)"
              >
                <i />
                <span>{calReady ? `Calibrated · ${calPlaced}/${calNeeded}` : `Calibration ${calPlaced}/${calNeeded}`}</span>
              </button>
              <span className="stu-bar-sep" aria-hidden="true" />
              <button type="button" className="stu-bar-ghost" disabled={loading} onClick={choose} title="Replace source image">
                <ImagePlus size={14} /><span>Replace</span>
              </button>
              {image.filename?.toLowerCase().endsWith('.pdf') && image.file && (
                <button
                  type="button"
                  className="stu-bar-ghost"
                  disabled={loading}
                  title="Extract native vector curves directly from PDF drawing commands (no pixel tracing)"
                  onClick={async () => {
                    setError('')
                    setLoading(true)
                    try {
                      const res = await request(`vector-pdf-extract?page=${image.number}`, {
                        method: 'POST',
                        body: image.file,
                        headers: { 'Content-Type': 'application/pdf' },
                      })
                      const data = await res.json()
                      if (!data.curves?.length) {
                        setError('This PDF page contains raster imagery (no vector curve paths found). Use Auto Extraction instead.')
                      } else {
                        const sysId = page.systems[page.active]?.id
                        for (const vc of data.curves) {
                          await manual.run('extract', { system: sysId, paths: [vc.points], color: vc.color })
                        }
                      }
                    } catch (err) {
                      setError(err.message)
                    } finally {
                      setLoading(false)
                    }
                  }}
                >
                  <Sparkles size={14} /><span>Vector PDF</span>
                </button>
              )}
              <label className="stu-keep-inline" title="Scale calibration & points to replacement image">
                <input type="checkbox" checked={preserve} onChange={e => setPreserve(e.target.checked)} />
                <span>Keep cal</span>
              </label>
              <button
                type="button"
                className="stu-bar-ghost stu-bar-danger"
                disabled={loading}
                onClick={() => { if (project.discard()) { project.clear(); setPreserve(false); setError('') } }}
                title="Clear canvas"
              >
                <Trash2 size={14} />
              </button>
            </>
          )}
          {!image && (
            <button type="button" className="stu-bar-import" disabled={loading} onClick={choose}>
              <ImagePlus size={14} /><span>Import image</span>
            </button>
          )}
          {copiedNote && <span className="stu-toast">{copiedNote}</span>}
          {error && <span className="stu-bar-error" role="alert">{error}</span>}
        </div>

        <div className="studio-bar-right">
          {image && <WorkspaceHistory image={image} save={save} disabled={loading} />}
          <ProjectBar project={project} image={image} compact={true} />
          {image && (
            <button
              type="button"
              className={`stu-bar-ghost ${zen ? 'is-zen-on' : ''}`}
              onClick={() => setZen(v => !v)}
              title="Toggle Zen Canvas Mode (Tab)"
            >
              {zen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              <span>{zen ? 'Inspector' : 'Zen'}</span>
            </button>
          )}
        </div>
      </header>

      <input
        hidden
        ref={input}
        type="file"
        accept=".png,.jpg,.jpeg,.bmp,.tif,.tiff,.pdf"
        onChange={e => { open(e.target.files[0]); e.target.value = '' }}
      />

      {/* Slim 64px Vertical CAD Tool Rail */}
      <aside className="studio-rail" aria-label="Studio tools">
        <div className="stu-rail-group">
          {tools.map(t => {
            const Icon = t.icon
            return (
              <button
                key={t.id}
                type="button"
                disabled={t.disabled}
                className={`stu-rail-btn ${t.tone}${t.active ? ' mode' : ''}`}
                onClick={() => selectTool(t.id)}
                aria-label={`${t.label} (${t.key})`}
                data-tip={`${t.label} (${t.key})`}
              >
                <Icon size={18} />
                <kbd>{t.key}</kbd>
              </button>
            )
          })}
        </div>

        <div className="stu-rail-divider" aria-hidden="true" />

        <div className="stu-rail-group stu-rail-bottom">
          <Link className="stu-rail-link stu-link-smart" to="/smart" data-tip="Smart Method">
            <Wand2 size={17} />
          </Link>
          <Link className="stu-rail-link stu-link-exp" to="/data" data-tip="Data Explorer">
            <BarChart3 size={17} />
          </Link>
          <Link className="stu-rail-link stu-link-dl" to="/exports" data-tip="Export Data">
            <Download size={17} />
          </Link>
        </div>
      </aside>

      {/* Center Spatial Canvas + Subpanel (Calibration / Manual / Automatic) */}
      <Viewport
        key={image?.url}
        image={image}
        choose={choose}
        loading={loading}
        page={page}
        save={save}
        calibrating={calibrating}
        digitizing={digitizing}
        automatic={automatic}
        setTool={setTool}
        recentProjects={allProjects.slice(0, 4)}
        onOpenProject={id => project.open(id, null, null)}
        zen={zen}
        onToggleZen={val => setZen(v => (typeof val === 'boolean' ? val : !v))}
        onSelectCurve={jumpToCurve}
        onQuickColorCopy={hex => { setCopiedNote(`Sampled ${hex}`); setTimeout(() => setCopiedNote(''), 1800) }}
        onApplyDewarpFile={file => open(file, 1, false)}
      />

      {/* Frameless Live Session & Curve Inspector (Pan & Inspect mode, hidden in Zen) */}
      {!zen && !calibrating && !digitizing && !automatic && (
        <aside className="studio-inspector">
          {image ? (
            <>
              {/* 1. Calibration Health */}
              <section className="stu-ins-sec">
                <div className="stu-ins-head">
                  <h2>Calibration</h2>
                  <button type="button" className="stu-ins-link" onClick={() => setTool('calibration')}>
                    Edit →
                  </button>
                </div>
                <div className="stu-ins-cal-row">
                  <span className={`stu-ins-badge ${calReady ? 'is-ok' : 'is-warn'}`}>
                    {calReady ? 'Active' : 'Incomplete'}
                  </span>
                  <span className="stu-ins-meta">
                    {activeSystem?.mode || 'cartesian'} · {activeSystem?.sx || 'linear'}/{activeSystem?.sy || 'linear'}
                  </span>
                </div>
                <div className="stu-ins-kv">
                  <span>Reference points</span>
                  <strong>{calPlaced} / {calNeeded}</strong>
                </div>
              </section>

              {/* 2. Live Curves & Sparklines */}
              <section className="stu-ins-sec">
                <div className="stu-ins-head">
                  <h2>Curves ({curves.length})</h2>
                  <span className="stu-ins-count">{totalPoints.toLocaleString()} pts</span>
                </div>
                {curves.length > 0 ? (
                  <ul className="stu-curve-list">
                    {curves.map((c, idx) => (
                      <li key={c.id || idx}>
                        <button
                          type="button"
                          className={`stu-curve-row${c.visible === false ? ' is-hidden' : ''}`}
                          onClick={() => jumpToCurve(idx)}
                          title="Click to trace or edit this curve"
                        >
                          <span className="stu-curve-dot" style={{ background: c.color || '#2563eb' }} />
                          <span className="stu-curve-name">{c.name || `Curve ${idx + 1}`}</span>
                          <CurveSparkline points={c.points} color={c.color} />
                          <span className="stu-curve-pts">{c.points?.length || 0}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="stu-ins-empty">
                    <p>No digitized curves yet.</p>
                    <div className="stu-ins-actions">
                      <button type="button" className="stu-ins-cta" onClick={() => setTool('auto')}>
                        <Sparkles size={13} /><span>Auto Extract</span>
                      </button>
                      <button type="button" className="stu-ins-sec-btn" onClick={() => setTool('manual')}>
                        <PenTool size={13} /><span>Manual</span>
                      </button>
                    </div>
                  </div>
                )}
              </section>

              {/* 3. Source Image Specs (Frameless Hairline Table — Zero Gray Boxes!) */}
              <section className="stu-ins-sec">
                <div className="stu-ins-head">
                  <h2>Source Plot</h2>
                  {image.count > 1 && <span className="stu-ins-count">{image.number}/{image.count}</span>}
                </div>
                <div className="stu-specs-table">
                  <div><span>File</span><strong title={image.filename}>{image.filename}</strong></div>
                  <div><span>Format</span><strong>{image.format}{image.format === 'PDF' ? ' · 144 dpi' : ''}</strong></div>
                  <div><span>Size</span><strong>{image.width} × {image.height} px</strong></div>
                  <div><span>Bytes</span><strong>{formatBytes(image.size)}</strong></div>
                </div>
                {image.count > 1 && (
                  <label className="stu-page-picker">
                    <span>{image.format === 'PDF' ? 'Page' : 'Frame'}</span>
                    <select disabled={loading} value={image.number} onChange={e => open(image.file, Number(e.target.value), true)}>
                      {Array.from({ length: image.count }, (_, i) => <option key={i} value={i + 1}>{i + 1} of {image.count}</option>)}
                    </select>
                  </label>
                )}
              </section>

              {/* 4. Subtle CAD Shortcut Legend */}
              <section className="stu-ins-sec stu-ins-keys">
                <h2>Instrument Shortcuts</h2>
                <div className="stu-key-grid">
                  <span><kbd>M</kbd> Loupe</span>
                  <span><kbd>G</kbd> Guides</span>
                  <span><kbd>C</kbd> Pick Hex</span>
                  <span><kbd>Tab</kbd> Zen</span>
                  <span><kbd>Alt</kbd> Ruler</span>
                  <span><kbd>F</kbd> Fit Plot</span>
                </div>
              </section>
            </>
          ) : (
            <section className="stu-ins-sec">
              <h2>Studio Ready</h2>
              <p className="stu-ins-intro">
                Import a plot image or resume a project from your Library to start calibrating axes and extracting curve coordinates.
              </p>
              <div className="stu-key-grid">
                <span><kbd>Ctrl+V</kbd> Paste</span>
                <span><kbd>1–5</kbd> Tools</span>
                <span><kbd>M</kbd> Loupe</span>
                <span><kbd>G</kbd> Guides</span>
              </div>
            </section>
          )}
        </aside>
      )}
    </main>
  )
}
