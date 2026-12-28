import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Link, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import Projects, { previewFile, request, restorePage, useDocument, useProject } from './pages/Projects'
import Preferences from './pages/Preferences'
import { emptyPage } from './pages/Calibration'
import { FolderOpen, ScanLine, ChartSpline, Wand, FileChartColumn, Settings2, Download, Upload, Sparkles, ChevronDown, ChevronRight, RotateCcw, QrCode, ShieldAlert } from 'lucide-react'
import ReturnToDashboard from './components/ReturnToDashboard'
import TopNav from './components/TopNav'
import MobileNav from './components/MobileNav'
import QrModal from './components/QrModal'
import { pushSyncPatch, startRealtimeSync } from './syncClient'

const Studio = lazy(() => import('./pages/Studio'))
const Explorer = lazy(() => import('./pages/Explorer'))
const Smart = lazy(() => import('./pages/Smart'))
const Reports = lazy(() => import('./pages/Reports'))
const DownloadPage = lazy(() => import('./pages/Download'))
const AiCopilot = lazy(() => import('./components/AiCopilot'))

const sections = [
  ['Digitization Studio','/studio','#ffe3d2', ScanLine, 'Calibrate axes & extract curves'],
  ['Smart Method Selection','/smart','#ffdfeb', Wand, 'Auto-recommend extraction engine'],
  ['Data Explorer','/data','#dcecff', ChartSpline, 'Tables, peaks, curve fits & exports'],
  ['Report Generator','/reports','#fff0c7', FileChartColumn, 'A4 PDF & LaTeX publication reports'],
  ['Project Library','/projects','#d4f1e7', FolderOpen, 'Saved .fgp, .dig & PDF batches'],
  ['Settings','/settings','#e3e6f4', Settings2, 'Themes, studio defaults & shortcuts'],
]

const fallbackDemos = [
  { id: 'complete-demo', title: 'Complete Demo', summary: 'Linear, quadratic & sinusoidal curves' },
  { id: 'complex-graph', title: 'Complex Graph', summary: 'Overlapping exponential & log traces' },
  { id: 'noisy-graph', title: 'Noisy Scan', summary: 'Noisy plot with Auto Clean & sinusoid' },
]

const FLUID_SHAPES = [
  // Top-left corner
  {
    fill: '#c4bcf4', opacity: 0.46, close: 'L0 0Z', speed: 0.85, amp: 20, phase: 0.2,
    pts: [[0, 360], [155, 312], [295, 165], [475, 118], [645, 76], [797, 0]],
  },
  {
    fill: '#a8d9ee', opacity: 0.48, close: 'L0 0Z', speed: 1.05, amp: 16, phase: 1.7,
    pts: [[0, 227], [125, 205], [225, 128], [335, 58], [455, 0]],
  },
  // Top-right corner
  {
    fill: '#f7cbdc', opacity: 0.54, close: 'L1400 0Z', speed: 0.9, amp: 20, phase: 2.9,
    pts: [[910, 0], [1035, 52], [1120, 148], [1255, 224], [1400, 239]],
  },
  {
    fill: '#ffe5bd', opacity: 0.63, close: 'L1400 0Z', speed: 1.15, amp: 15, phase: 4.1,
    pts: [[1130, 0], [1195, 86], [1295, 145], [1400, 175]],
  },
  // Bottom-right corner
  {
    fill: '#b2e7dd', opacity: 0.63, close: 'L1400 800Z', speed: 0.82, amp: 22, phase: 1.1,
    pts: [[1400, 470], [1235, 515], [1135, 650], [955, 738], [765, 756], [614, 800]],
  },
  {
    fill: '#acd3f7', opacity: 0.55, close: 'L1400 800Z', speed: 1.08, amp: 16, phase: 3.4,
    pts: [[1400, 658], [1275, 668], [1165, 752], [957, 800]],
  },
  // Bottom-left corner
  {
    fill: '#f5c5d7', opacity: 0.48, close: 'L0 800Z', speed: 0.92, amp: 20, phase: 5.0,
    pts: [[0, 533], [148, 566], [265, 675], [445, 748], [575, 758], [680, 800]],
  },
  {
    fill: '#ffdfc6', opacity: 0.7, close: 'L0 800Z', speed: 1.18, amp: 15, phase: 0.8,
    pts: [[0, 670], [112, 682], [202, 742], [287, 800]],
  },
  // Thin white flowing accent curves
  {
    stroke: '#ffffff', opacity: 0.82, speed: 0.95, amp: 18, phase: 0.6,
    pts: [[0, 300], [160, 232], [285, 122], [445, 98], [610, 64], [740, 0]],
  },
  {
    stroke: '#ffffff', opacity: 0.82, speed: 1.0, amp: 16, phase: 2.3,
    pts: [[1010, 0], [1125, 76], [1215, 160], [1400, 210]],
  },
  {
    stroke: '#ffffff', opacity: 0.82, speed: 0.98, amp: 16, phase: 4.6,
    pts: [[0, 584], [145, 600], [265, 718], [430, 800]],
  },
  {
    stroke: '#ffffff', opacity: 0.82, speed: 0.88, amp: 18, phase: 1.9,
    pts: [[1400, 540], [1235, 578], [1120, 705], [835, 800]],
  },
]

function buildSmoothPath(points, close) {
  let d = `M${points[0][0].toFixed(1)} ${points[0][1].toFixed(1)}`
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)]
    const p1 = points[i]
    const p2 = points[i + 1]
    const p3 = points[Math.min(points.length - 1, i + 2)]
    const c1x = p1[0] + (p2[0] - p0[0]) / 6
    const c1y = p1[1] + (p2[1] - p0[1]) / 6
    const c2x = p2[0] - (p3[0] - p1[0]) / 6
    const c2y = p2[1] - (p3[1] - p1[1]) / 6
    d += `C${c1x.toFixed(1)} ${c1y.toFixed(1)},${c2x.toFixed(1)} ${c2y.toFixed(1)},${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`
  }
  return close ? d + close : d
}

const CARD_TINTS_KEY = 'fg-card-tints-v1'
const BRAND_ACCENT_KEY = 'fg-brand-accent-v1'

function loadCardTints() {
  try {
    const raw = localStorage.getItem(CARD_TINTS_KEY)
    return raw ? JSON.parse(raw) : {}
  } catch {
    return {}
  }
}

function loadBrandAccent() {
  try {
    return localStorage.getItem(BRAND_ACCENT_KEY) || '#70579d'
  } catch {
    return '#70579d'
  }
}

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

function rgbToHex(r, g, b) {
  const clamp = v => Math.max(0, Math.min(255, Math.round(v)))
  return `#${((1 << 24) | (clamp(r) << 16) | (clamp(g) << 8) | clamp(b)).toString(16).slice(1)}`
}

function pastelizeForCard(hex) {
  const [r, g, b] = hexToRgb(hex)
  return rgbToHex(r * 0.56 + 255 * 0.44, g * 0.56 + 255 * 0.44, b * 0.56 + 255 * 0.44)
}

function darkenForBrandInk(hex) {
  // Keep strong WCAG AA contrast on light pastel backgrounds
  const [r, g, b] = hexToRgb(hex)
  return rgbToHex(r * 0.48 + 18, g * 0.44 + 14, b * 0.5 + 24)
}

function FlowingBackdrop({ onPaintCard }) {
  const svgRef = useRef(null)
  const maskGroupRef = useRef(null)
  const canvasRef = useRef(null)
  const pathRefs = useRef([])
  const paintRef = useRef(onPaintCard)
  paintRef.current = onPaintCard

  useEffect(() => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ||
      document.documentElement.getAttribute('data-reduce-motion') === 'true'
    if (reduced) return

    let raf = 0
    let lastTime = performance.now()
    const pointer = { active: false, x: -999, y: -999, vx: 0, vy: 0 }
    const energy = FLUID_SHAPES.map(s => s.pts.map(() => ({ level: 0, px: 0, py: 0 })))
    // Healing voids cut out of corner waves
    const dents = []
    // Carried pastel piece + calm fading trail particles
    let carried = null
    let hoveredTarget = null
    const particles = []

    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')

    function resizeCanvas() {
      if (!canvas || !ctx) return
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.floor(window.innerWidth * dpr)
      canvas.height = Math.floor(window.innerHeight * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    resizeCanvas()

    function clearHovered() {
      if (hoveredTarget) {
        hoveredTarget.classList.remove('is-drop-target')
        hoveredTarget = null
      }
    }

    function cornerAnchor(shape) {
      if (shape.close === 'L0 0Z') return [0, 0]
      if (shape.close === 'L1400 0Z') return [1400, 0]
      if (shape.close === 'L1400 800Z') return [1400, 800]
      return [0, 800]
    }

    function spawnParticles(x, y, color, opacity, count, speedScale = 1) {
      for (let i = 0; i < count; i++) {
        const a = Math.random() * Math.PI * 2
        const sp = (0.12 + Math.random() * 0.42) * speedScale
        particles.push({
          x: x + (Math.random() - 0.5) * 8,
          y: y + (Math.random() - 0.5) * 8,
          vx: Math.cos(a) * sp,
          vy: Math.sin(a) * sp,
          r: 3 + Math.random() * 4.5,
          alpha: Math.min(0.7, opacity),
          decay: 0.011 + Math.random() * 0.009,
          color,
        })
      }
    }

    function clientToSvgPoint(clientX, clientY) {
      const svg = svgRef.current
      if (!svg) return new DOMPoint(0, 0)
      const ctm = svg.getScreenCTM()
      if (ctm) {
        return new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse())
      }
      return new DOMPoint(
        (clientX / Math.max(1, window.innerWidth)) * 1400,
        (clientY / Math.max(1, window.innerHeight)) * 800,
      )
    }

    function hitWaveAt(clientX, clientY) {
      const pt = clientToSvgPoint(clientX, clientY)
      for (let i = 7; i >= 0; i--) {
        const el = pathRefs.current[i]
        if (el && typeof el.isPointInFill === 'function' && el.isPointInFill(pt)) {
          return { index: i, pt }
        }
      }
      return { index: -1, pt }
    }

    function onPointerDown(e) {
      if (e.button !== 0) return
      if (e.target instanceof Element && e.target.closest('a, button, .demo-menu, .fg-copilot-root')) return
      const { index: hitIndex, pt } = hitWaveAt(e.clientX, e.clientY)
      if (hitIndex === -1) return

      e.preventDefault()
      const shape = FLUID_SHAPES[hitIndex]
      const [ax, ay] = cornerAnchor(shape)
      dents.push({
        shapeIndex: hitIndex,
        x: pt.x,
        y: pt.y,
        ax,
        ay,
        strength: 1,
        seed: Math.random() * Math.PI * 2,
      })

      carried = {
        color: shape.fill,
        opacity: shape.opacity,
        x: e.clientX,
        y: e.clientY,
        tx: e.clientX,
        ty: e.clientY,
        vx: 0,
        vy: 0,
        r: 28,
        lastSpawnX: e.clientX,
        lastSpawnY: e.clientY,
        lobes: Array.from({ length: 8 }, (_, idx) => ({
          angle: (idx / 8) * Math.PI * 2 + (Math.random() - 0.5) * 0.25,
          phase: Math.random() * Math.PI * 2,
          speed: 0.9 + Math.random() * 0.75,
          amp: 4.5 + Math.random() * 4.5,
          base: 0.86 + Math.random() * 0.28,
        })),
      }
      spawnParticles(e.clientX, e.clientY, shape.fill, shape.opacity, 4, 0.8)
    }

    function onMove(e) {
      const svgPt = clientToSvgPoint(e.clientX, e.clientY)
      const nx = svgPt.x
      const ny = svgPt.y
      if (pointer.active) {
        pointer.vx = Math.max(-40, Math.min(40, (nx - pointer.x) * 0.7))
        pointer.vy = Math.max(-40, Math.min(40, (ny - pointer.y) * 0.7))
      }
      pointer.x = nx
      pointer.y = ny
      pointer.active = true

      if (carried) {
        carried.tx = e.clientX
        carried.ty = e.clientY
        const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest('.card, .smart-link, .demo-trigger') || null
        if (hit !== hoveredTarget) {
          clearHovered()
          if (hit) {
            hit.classList.add('is-drop-target')
            hoveredTarget = hit
          }
        }
      }
    }

    function onPointerUp(e) {
      if (!carried) return
      const dropColor = carried.color
      const dropOpacity = carried.opacity
      const target = document.elementFromPoint(e.clientX, e.clientY)?.closest('.card, .smart-link, .demo-trigger') || null
      clearHovered()
      carried = null

      if (target) {
        spawnParticles(e.clientX, e.clientY, dropColor, dropOpacity, 8, 1.3)
        const cardPath = target.getAttribute('data-card-path')
        if (cardPath && paintRef.current) {
          paintRef.current(cardPath, pastelizeForCard(dropColor), darkenForBrandInk(dropColor), target)
          return
        }
        target.click()
      } else {
        spawnParticles(e.clientX, e.clientY, dropColor, dropOpacity, 6, 0.9)
      }
    }

    function onLeave() {
      pointer.active = false
      pointer.vx = 0
      pointer.vy = 0
      if (carried) {
        clearHovered()
        spawnParticles(carried.x, carried.y, carried.color, carried.opacity, 5, 0.8)
        carried = null
      }
    }

    function drawPastelPiece(context, piece, t) {
      const pts = piece.lobes.map(lobe => {
        const wave =
          Math.sin(t * lobe.speed + lobe.phase) * lobe.amp +
          Math.cos(t * lobe.speed * 0.62 + lobe.phase * 1.4) * (lobe.amp * 0.45)
        const r = piece.r * lobe.base + wave
        return [
          piece.x + Math.cos(lobe.angle) * r,
          piece.y + Math.sin(lobe.angle) * r,
        ]
      })

      const n = pts.length
      context.save()
      context.beginPath()
      context.moveTo(pts[0][0], pts[0][1])
      for (let i = 0; i < n; i++) {
        const p0 = pts[(i - 1 + n) % n]
        const p1 = pts[i]
        const p2 = pts[(i + 1) % n]
        const p3 = pts[(i + 2) % n]
        const c1x = p1[0] + (p2[0] - p0[0]) / 6
        const c1y = p1[1] + (p2[1] - p0[1]) / 6
        const c2x = p2[0] - (p3[0] - p1[0]) / 6
        const c2y = p2[1] - (p3[1] - p1[1]) / 6
        context.bezierCurveTo(c1x, c1y, c2x, c2y, p2[0], p2[1])
      }
      context.closePath()
      context.fillStyle = piece.color
      context.globalAlpha = Math.min(0.72, piece.opacity + 0.12)
      context.fill()
      context.restore()
    }

    function tick(now) {
      const dt = Math.min(0.05, (now - lastTime) * 0.001)
      lastTime = now
      const t = now * 0.001
      pointer.vx *= 0.88
      pointer.vy *= 0.88

      // Smoothly heal pinched voids over ~4 seconds
      for (let i = dents.length - 1; i >= 0; i--) {
        dents[i].strength *= Math.exp(-dt * 0.65)
        if (dents[i].strength < 0.02) dents.splice(i, 1)
      }

      // Sync SVG cutout mask holes so the pinched void is unmistakably visible
      const maskGroup = maskGroupRef.current
      if (maskGroup) {
        while (maskGroup.children.length > dents.length) {
          maskGroup.removeChild(maskGroup.lastChild)
        }
        while (maskGroup.children.length < dents.length) {
          const el = document.createElementNS('http://www.w3.org/2000/svg', 'ellipse')
          el.setAttribute('fill', 'black')
          maskGroup.appendChild(el)
        }
        for (let i = 0; i < dents.length; i++) {
          const dent = dents[i]
          const el = maskGroup.children[i]
          const rx = (56 + Math.sin(t * 2 + dent.seed) * 4) * dent.strength
          const ry = (46 + Math.cos(t * 1.7 + dent.seed) * 4) * dent.strength
          el.setAttribute('cx', dent.x.toFixed(1))
          el.setAttribute('cy', dent.y.toFixed(1))
          el.setAttribute('rx', rx.toFixed(1))
          el.setAttribute('ry', ry.toFixed(1))
        }
      }

      for (let s = 0; s < FLUID_SHAPES.length; s++) {
        const shape = FLUID_SHAPES[s]
        const el = pathRefs.current[s]
        if (!el) continue

        const animated = shape.pts.map(([bx, by], i) => {
          const isEdgeX = bx === 0 || bx === 1400
          const isEdgeY = by === 0 || by === 800
          const w1 = Math.sin(t * shape.speed + shape.phase + i * 1.15)
          const w2 = Math.cos(t * shape.speed * 0.63 + shape.phase * 1.7 + i * 0.8)

          let ox = isEdgeX ? 0 : (w1 * shape.amp + w2 * shape.amp * 0.45)
          let oy = isEdgeY ? 0 : (w2 * shape.amp + w1 * shape.amp * 0.4)

          const state = energy[s][i]
          let targetLevel = 0
          if (pointer.active && !carried) {
            const dx = bx - pointer.x
            const dy = by - pointer.y
            const dist = Math.hypot(dx, dy)
            const radius = 330
            if (dist < radius) {
              const falloff = 1 - dist / radius
              targetLevel = falloff * falloff
              const inv = dist > 1 ? 1 / dist : 0
              state.px += ((dx * inv * 34 + pointer.vx * 1.1) * targetLevel - state.px) * 0.16
              state.py += ((dy * inv * 34 + pointer.vy * 1.1) * targetLevel - state.py) * 0.16
            }
          }
          state.level += (targetLevel - state.level) * (targetLevel > state.level ? 0.14 : 0.045)
          if (targetLevel === 0) {
            state.px *= 0.93
            state.py *= 0.93
          }

          if (state.level > 0.003) {
            const rippleA = Math.sin(t * 5.2 + i * 1.9 + shape.phase) * 28 * state.level
            const rippleB = Math.cos(t * 4.4 + i * 1.4 - shape.phase) * 26 * state.level
            if (!isEdgeX) ox += rippleA + state.px
            if (!isEdgeY) oy += rippleB + state.py
          }

          // Gentle inward pinch pull around the healing void
          for (let d = 0; d < dents.length; d++) {
            const dent = dents[d]
            const dist = Math.hypot(bx - dent.x, by - dent.y)
            const dentRadius = 300
            if (dist < dentRadius) {
              const influence = (1 - dist / dentRadius) ** 2 * dent.strength
              const toCornerX = dent.ax - bx
              const toCornerY = dent.ay - by
              const len = Math.hypot(toCornerX, toCornerY) || 1
              const pull = 85 * influence
              if (!isEdgeX) ox += (toCornerX / len) * pull
              if (!isEdgeY) oy += (toCornerY / len) * pull
            }
          }

          return [bx + ox, by + oy]
        })

        el.setAttribute('d', buildSmoothPath(animated, shape.close))
      }

      // Render calm carried pastel piece + gently fading trail droplets
      if (ctx && canvas) {
        ctx.clearRect(0, 0, window.innerWidth, window.innerHeight)

        for (let i = particles.length - 1; i >= 0; i--) {
          const p = particles[i]
          p.x += p.vx
          p.y += p.vy
          p.vx *= 0.95
          p.vy *= 0.95
          p.r *= 0.99
          p.alpha -= p.decay
          if (p.alpha <= 0.01 || p.r < 0.8) {
            particles.splice(i, 1)
            continue
          }
          ctx.save()
          ctx.globalAlpha = p.alpha
          ctx.fillStyle = p.color
          ctx.beginPath()
          ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2)
          ctx.fill()
          ctx.restore()
        }

        if (carried) {
          carried.vx = carried.vx * 0.65 + (carried.tx - carried.x) * 0.35
          carried.vy = carried.vy * 0.65 + (carried.ty - carried.y) * 0.35
          carried.x += carried.vx
          carried.y += carried.vy

          const moved = Math.hypot(carried.x - carried.lastSpawnX, carried.y - carried.lastSpawnY)
          if (moved > 18) {
            spawnParticles(carried.x - carried.vx * 0.35, carried.y - carried.vy * 0.35, carried.color, carried.opacity, 1, 0.5)
            carried.lastSpawnX = carried.x
            carried.lastSpawnY = carried.y
          }

          drawPastelPiece(ctx, carried, t)
        }
      }

      raf = requestAnimationFrame(tick)
    }

    raf = requestAnimationFrame(tick)
    window.addEventListener('resize', resizeCanvas)
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('pointermove', onMove, { passive: true })
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointerleave', onLeave)
    return () => {
      cancelAnimationFrame(raf)
      clearHovered()
      window.removeEventListener('resize', resizeCanvas)
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointerleave', onLeave)
    }
  }, [])

  return <>
    <div className="tides-backdrop" aria-hidden="true">
      <svg ref={svgRef} viewBox="0 0 1400 800" preserveAspectRatio="none">
        <defs>
          <filter id="fg-void-soft" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="8" />
          </filter>
          <mask id="fg-wave-mask">
            <rect width="1400" height="800" fill="white" />
            <g ref={maskGroupRef} filter="url(#fg-void-soft)" />
          </mask>
        </defs>
        <g mask="url(#fg-wave-mask)">
          {FLUID_SHAPES.map((shape, idx) => (
            <path
              key={idx}
              ref={el => { pathRefs.current[idx] = el }}
              d={buildSmoothPath(shape.pts, shape.close)}
              fill={shape.fill || 'none'}
              stroke={shape.stroke || 'none'}
              strokeWidth={shape.stroke ? 1.6 : undefined}
              opacity={shape.opacity}
            />
          ))}
        </g>
      </svg>
    </div>
    <canvas className="liquid-particle-canvas" ref={canvasRef} aria-hidden="true" />
  </>
}

function Dashboard({ image, setImage, project, onOpenCard, launching }) {
  const navigate = useNavigate()
  const dragDepth = useRef(0)
  const demoMenuRef = useRef(null)
  const exportMenuRef = useRef(null)
  const [dragging, setDragging] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [demoOpen, setDemoOpen] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [qrOpen, setQrOpen] = useState(false)
  const [exportProjects, setExportProjects] = useState([])
  const [exportTargetId, setExportTargetId] = useState('')
  const [demos, setDemos] = useState(fallbackDemos)
  const [cardTints, setCardTints] = useState(loadCardTints)
  const [brandAccent, setBrandAccent] = useState(loadBrandAccent)
  const busy = loading || project.busy
  const hasCustomColors = Object.keys(cardTints).length > 0

  function paintAndOpenCard(path, newTint, newBrandInk, element) {
    setCardTints(prev => {
      const next = { ...prev, [path]: newTint }
      try { localStorage.setItem(CARD_TINTS_KEY, JSON.stringify(next)) } catch {}
      return next
    })
    setBrandAccent(newBrandInk)
    try { localStorage.setItem(BRAND_ACCENT_KEY, newBrandInk) } catch {}
    onOpenCard(path, newTint, element)
  }

  function resetColors() {
    setCardTints({})
    setBrandAccent('#70579d')
    try {
      localStorage.removeItem(CARD_TINTS_KEY)
      localStorage.removeItem(BRAND_ACCENT_KEY)
    } catch {}
  }

  useEffect(() => {
    let cancelled = false
    request('examples')
      .then(res => res.json())
      .then(items => { if (!cancelled && Array.isArray(items) && items.length) setDemos(items) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    if (!demoOpen && !exportOpen) return
    function onOutside(e) {
      if (demoOpen && demoMenuRef.current && !demoMenuRef.current.contains(e.target)) setDemoOpen(false)
      if (exportOpen && exportMenuRef.current && !exportMenuRef.current.contains(e.target)) setExportOpen(false)
    }
    function onKey(e) {
      if (e.key === 'Escape') {
        setDemoOpen(false)
        setExportOpen(false)
      }
    }
    window.addEventListener('pointerdown', onOutside)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onOutside)
      window.removeEventListener('keydown', onKey)
    }
  }, [demoOpen, exportOpen])

  useEffect(() => {
    if (!exportOpen) return
    let cancelled = false
    request('projects')
      .then(res => res.json())
      .then(items => {
        if (cancelled || !Array.isArray(items)) return
        setExportProjects(items)
        setExportTargetId(prev => {
          if (prev && items.some(p => p.id === prev)) return prev
          if (project.record?.id && items.some(p => p.id === project.record.id)) return project.record.id
          const withPts = items.find(p => (p.points || 0) > 0)
          return withPts?.id || items[0]?.id || ''
        })
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [exportOpen, project.record?.id])

  function triggerDirectDownload(url) {
    if (!exportTargetId) return
    setExportOpen(false)
    const link = document.createElement('a')
    link.href = url
    link.download = ''
    document.body.appendChild(link)
    link.click()
    link.remove()
  }

  async function openTargetInRoute(targetRoute) {
    setExportOpen(false)
    if (exportTargetId && project.record?.id !== exportTargetId) {
      await project.open(exportTargetId, null, targetRoute)
      return
    }
    navigate(targetRoute)
  }

  function handleClick(e, path, color) {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return
    e.preventDefault()
    onOpenCard(path, color, e.currentTarget)
  }

  async function openDemo(demoId) {
    setDemoOpen(false)
    if (busy) return
    if (image && !project.discard()) return
    setError('')
    project.setError('')
    setLoading(true)
    try {
      const data = await (await request('examples/' + demoId)).json()
      const bytes = Uint8Array.from(atob(data.source), c => c.charCodeAt(0))
      const source = new File([bytes], data.filename)
      const pages = Object.fromEntries(Object.entries(data.pages).map(([number, page]) =>
        [number, restorePage(page)]))
      const restored = { ...await previewFile(source, data.number), pages }
      project.setRecord(null)
      setImage(restored)
      navigate('/studio')
    } catch (err) {
      setError(err instanceof TypeError ? 'Cannot reach the local API (127.0.0.1:8000).' : err.message)
    } finally {
      setLoading(false)
    }
  }

  async function handleIncomingFile(file) {
    if (!file || busy) return
    setError('')
    project.setError('')
    const lower = file.name.toLowerCase()
    if (lower.endsWith('.fgp') || lower.endsWith('.dig')) {
      await project.open(null, file)
      return
    }
    if (image && !project.discard()) return
    setLoading(true)
    try {
      const source = await previewFile(file, 1)
      project.setRecord(null)
      setImage({ ...source, pages: { 1: emptyPage() } })
      navigate('/studio')
    } catch (err) {
      setError(err instanceof TypeError ? 'Cannot reach the local API (127.0.0.1:8000).' : err.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    function hasFiles(e) {
      return Array.from(e.dataTransfer?.types || []).includes('Files')
    }
    function onDragEnter(e) {
      if (!hasFiles(e)) return
      e.preventDefault()
      dragDepth.current += 1
      setDragging(true)
    }
    function onDragOver(e) {
      if (!hasFiles(e)) return
      e.preventDefault()
    }
    function onDragLeave(e) {
      if (!hasFiles(e)) return
      dragDepth.current = Math.max(0, dragDepth.current - 1)
      if (dragDepth.current === 0) setDragging(false)
    }
    function onDrop(e) {
      if (!hasFiles(e)) return
      e.preventDefault()
      dragDepth.current = 0
      setDragging(false)
      const file = e.dataTransfer?.files?.[0]
      if (file) handleIncomingFile(file)
    }
    function onPaste(e) {
      if (e.target instanceof HTMLElement && e.target.matches('input,select,textarea,[contenteditable]')) return
      const file = e.clipboardData?.files?.[0]
      if (file) handleIncomingFile(file)
    }
    window.addEventListener('dragenter', onDragEnter)
    window.addEventListener('dragover', onDragOver)
    window.addEventListener('dragleave', onDragLeave)
    window.addEventListener('drop', onDrop)
    window.addEventListener('paste', onPaste)
    return () => {
      window.removeEventListener('dragenter', onDragEnter)
      window.removeEventListener('dragover', onDragOver)
      window.removeEventListener('dragleave', onDragLeave)
      window.removeEventListener('drop', onDrop)
      window.removeEventListener('paste', onPaste)
    }
  }, [image, busy, project.dirty])

  const activePage = image?.pages?.[image.number]
  const curves = activePage?.history?.current?.curves || []
  const pointCount = curves.reduce((sum, c) => sum + (c.points?.length || 0), 0)

  return <>
    <FlowingBackdrop onPaintCard={paintAndOpenCard} />
    <div className={`utilities${launching ? ' is-fading' : ''}`}>
      <button
        type="button"
        className="smart-link demo-trigger dash-reset-btn"
        disabled={!hasCustomColors}
        onClick={resetColors}
        title="Restore default card colors"
      >
        <RotateCcw size={14} aria-hidden="true" />
        <span>Reset colors</span>
      </button>
      <div className="demo-picker" ref={demoMenuRef}>
        <button
          type="button"
          className="smart-link demo-trigger"
          disabled={busy}
          aria-expanded={demoOpen}
          aria-haspopup="menu"
          onClick={() => { setDemoOpen(open => !open); setExportOpen(false) }}
        >
          <Sparkles size={15} aria-hidden="true" />
          <span>Try demo</span>
          <ChevronDown size={14} aria-hidden="true" className={demoOpen ? 'is-rotated' : undefined} />
        </button>
        {demoOpen && (
          <div className="demo-menu" role="menu" aria-label="Example projects">
            {demos.map(item => (
              <button
                key={item.id}
                type="button"
                role="menuitem"
                className="demo-item"
                onClick={() => openDemo(item.id)}
              >
                <strong>{item.title}</strong>
                <span>{item.summary}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="demo-picker" ref={exportMenuRef}>
        <button
          type="button"
          className="smart-link demo-trigger"
          disabled={busy}
          aria-expanded={exportOpen}
          aria-haspopup="menu"
          onClick={() => { setExportOpen(o => !o); setDemoOpen(false) }}
        >
          <Download size={15} aria-hidden="true" />
          <span>Export data</span>
          <ChevronDown size={14} aria-hidden="true" className={exportOpen ? 'is-rotated' : undefined} />
        </button>
        {exportOpen && (
          <div className="demo-menu export-hub-menu" role="menu" aria-label="Quick export options">
            {exportProjects.length > 0 ? (
              <>
                <div className="export-hub-picker">
                  <label>
                    <span>Source project</span>
                    <select value={exportTargetId} onChange={e => setExportTargetId(e.target.value)}>
                      {exportProjects.map(p => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.points || 0} pts)
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <button
                  type="button"
                  role="menuitem"
                  className="demo-item"
                  onClick={() => triggerDirectDownload(`/api/projects/${exportTargetId}/quick-export?fmt=csv`)}
                >
                  <strong>CSV Spreadsheet (.csv)</strong>
                  <span>Calibrated X, Y columns ready for Excel &amp; Origin</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="demo-item"
                  onClick={() => triggerDirectDownload(`/api/projects/${exportTargetId}/quick-export?fmt=json`)}
                >
                  <strong>JSON Dataset (.json)</strong>
                  <span>Structured curves, colors &amp; calibration flags</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="demo-item"
                  onClick={() => triggerDirectDownload(`/api/projects/${exportTargetId}/dig`)}
                >
                  <strong>Engauge Digitizer (.dig)</strong>
                  <span>Compatible XML project archive</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="demo-item"
                  onClick={() => triggerDirectDownload(`/api/projects/${exportTargetId}?download=true`)}
                >
                  <strong>Flowing Graphia Backup (.fgp)</strong>
                  <span>Full lossless project with image &amp; curves</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="demo-item"
                  onClick={() => triggerDirectDownload(`/api/projects/${exportTargetId}/export-xlsx`)}
                >
                  <strong>Excel Workbook (.xlsx)</strong>
                  <span>Unit-labeled sheet + embedded live XY chart</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="demo-item"
                  onClick={() => triggerDirectDownload(`/api/projects/${exportTargetId}/research-bundle`)}
                >
                  <strong>Research Bundle (.zip)</strong>
                  <span>Jupyter Notebook (.ipynb) + CSV + BibTeX (.bib)</span>
                </button>
                <div className="export-hub-sep" />
                <button
                  type="button"
                  role="menuitem"
                  className="demo-item"
                  onClick={() => openTargetInRoute('/exports')}
                >
                  <strong>Advanced Export Studio →</strong>
                  <span>TSV, TXT, Gnuplot, grid &amp; spline resampling</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="demo-item"
                  onClick={() => openTargetInRoute('/reports')}
                >
                  <strong>A4 PDF &amp; LaTeX Report →</strong>
                  <span>Editorial, Academic Monochrome &amp; Technical PDF</span>
                </button>
              </>
            ) : (
              <div className="export-hub-empty">
                <strong>No saved projects yet</strong>
                <span>Load a demo or import a graph to export data.</span>
                <button type="button" className="demo-item" onClick={() => { setExportOpen(false); openDemo('complete-demo') }}>
                  <strong>Load Complete Demo →</strong>
                  <span>Start with ready-to-export sample curves</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>
      <Link to="/download" className="smart-link demo-trigger" title="Download Flowing Graphia for Windows, macOS, Linux & Mobile">
        <Download size={15} aria-hidden="true" />
        <span>Download App</span>
      </Link>
      <button
        type="button"
        className="smart-link demo-trigger"
        title="Canlı 5 sn yenilenen QR Kod (Ekran görüntüsü korumalı)"
        onClick={() => { setQrOpen(true); setDemoOpen(false); setExportOpen(false) }}
      >
        <QrCode size={15} aria-hidden="true" />
        <span>Live QR</span>
      </button>
    </div>
    <QrModal open={qrOpen} onClose={() => setQrOpen(false)} />
    <div className={`welcome${launching ? ' is-fading' : ''}`}>
      <h1>Flowing <em style={{ color: brandAccent }}>Graphia</em></h1>
      <p>From curves to clarity.</p>
    </div>
    <nav className={launching ? 'is-launching' : undefined} aria-label="Workspace">
      {sections.map(([title,path,color,Icon,subtitle]) => {
        const tint = cardTints[path] || color
        return (
        <Link
          className={`card${launching === path ? ' is-selected' : ''}`}
          key={path}
          to={path}
          data-card-path={path}
          onClick={e => handleClick(e, path, tint)}
          style={{ '--tint': tint }}
        >
          {path === '/studio' && image && (
            <span className="card-status" title={project.record?.name || image.filename}>
              <span className={`status-dot${project.dirty ? ' is-dirty' : ''}`} aria-hidden="true" />
              {pointCount > 0 ? `Active · ${pointCount} pts` : 'Active'}
            </span>
          )}
          <span className="card-content">
            <span className="mob-card-ico"><Icon className="symbol" aria-hidden="true"/></span>
            <span className="mob-card-text">
              <span>{title}</span>
              <small className="mob-card-sub">{subtitle}</small>
            </span>
            <ChevronRight className="mob-card-chevron" size={16} aria-hidden="true" />
          </span>
        </Link>
        )
      })}
    </nav>
    <p className={`drop-hint${launching ? ' is-fading' : ''}`}>
      Drop a graph image or <code>.fgp</code> / <code>.dig</code> file anywhere, or press <kbd>Ctrl</kbd>+<kbd>V</kbd> to open in Studio.
    </p>
    {error && (
      <p className="drop-alert" role="alert" onClick={() => setError('')} title="Click to dismiss" style={{ cursor: 'pointer' }}>
        {error}
      </p>
    )}
    {(dragging || busy) && (
      <div className="drop-overlay" role="status" aria-live="polite">
        <div className="drop-overlay-box">
          <Upload size={34} aria-hidden="true" />
          <strong>{busy ? 'Opening in Digitization Studio…' : 'Drop to open in Digitization Studio'}</strong>
          <span>PNG · JPEG · BMP · TIFF · PDF · .fgp · .dig</span>
        </div>
      </div>
    )}
  </>
}

export default function App() {
  const [image, setImage, travel] = useDocument()
  const project = useProject(image, setImage)
  project.travel = direction => travel(direction).catch(e=>project.setError(e.message))
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const [transition, setTransition] = useState(null)
  const [syncStatus, setSyncStatus] = useState('synced')
  const [qrBlockedMsg, setQrBlockedMsg] = useState('')
  const timers = useRef([])
  const syncedProjRef = useRef(null)

  // Anti-Screenshot Dynamic 5s QR Gate: verify ?qr=<token> on arrival
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const token = params.get('qr')
    if (!token) return
    fetch('/api/qr/verify?token=' + encodeURIComponent(token), { cache: 'no-store' })
      .then(r => r.json())
      .then(data => {
        if (data?.valid) {
          params.delete('qr')
          const clean = window.location.pathname + (params.toString() ? '?' + params.toString() : '')
          window.history.replaceState({}, '', clean)
        } else {
          setQrBlockedMsg(data?.message || 'Bu QR kodun süresi doldu! Lütfen ekrandaki canlı QR kodu okutun.')
        }
      })
      .catch(() => {})
  }, [])

  function clearTimers() {
    timers.current.forEach(clearTimeout)
    timers.current = []
  }

  useEffect(() => {
    try {
      const saved = localStorage.getItem('flowing.settings.theme') || 'light'
      document.documentElement.setAttribute('data-theme', saved === 'dark' ? 'obsidian' : saved)
      const prefs = JSON.parse(localStorage.getItem('flowing.preferences') || '{}')
      document.documentElement.setAttribute('data-density', prefs.uiDensity || 'default')
      document.documentElement.setAttribute('data-reduce-motion', prefs.reduceMotion ? 'true' : 'false')
    } catch {}
  }, [])

  // Real-time Desktop <-> Mobile bidirectional sync (theme, preferences, library CRUD, active Studio project)
  useEffect(() => {
    return startRealtimeSync({
      onSyncStatus: setSyncStatus,
      onProjectSync: remoteId => {
        if (remoteId === null) {
          if (image && !project.dirty) {
            syncedProjRef.current = null
            project.clear(true)
          }
          return
        }
        if (!remoteId || remoteId === syncedProjRef.current || remoteId === project.record?.id) return
        if (project.dirty || project.busy) return
        syncedProjRef.current = remoteId
        project.open(remoteId, null, null, true)
      },
      onProjectEvent: ev => {
        if (!ev) return
        const pid = ev.project_id
        if (ev.type === 'deleted') {
          if (pid && project.record?.id === pid) {
            syncedProjRef.current = null
            project.clear(true)
          }
          return
        }
        if (ev.type === 'cleared') {
          if (!project.dirty) {
            syncedProjRef.current = null
            project.clear(true)
          }
          return
        }
        if (ev.type === 'renamed') {
          if (pid && project.record?.id === pid && ev.name) {
            project.setRecord({ id: pid, name: ev.name })
          }
          return
        }
        if ((ev.type === 'saved' || ev.type === 'opened') && pid && !project.dirty && !project.busy) {
          syncedProjRef.current = pid
          project.open(pid, null, null, true)
        }
      },
    })
  }, [image, project.record?.id, project.dirty, project.busy])

  // Broadcast active project changes to Python /api/sync/state
  useEffect(() => {
    const id = project.record?.id
    if (!id || id === syncedProjRef.current) return
    syncedProjRef.current = id
    pushSyncPatch({ active_project_id: id })
  }, [project.record?.id])

  // Zero-loss Auto-Save for saved projects (persists edits to Python backend after 3.5s idle)
  useEffect(() => {
    if (!image || !project.record?.id || !project.dirty || project.busy) return
    const t = setTimeout(() => {
      project.save(false)
    }, 3500)
    return () => clearTimeout(t)
  }, [image, project.record?.id, project.dirty, project.busy])

  useEffect(() => {
    project.setError('')
  }, [pathname])

  useEffect(() => clearTimers, [])

  function openWithAnimation(targetPath, color, element) {
    if (transition) return
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ||
      document.documentElement.getAttribute('data-reduce-motion') === 'true'
    if (reduced || !element) {
      navigate(targetPath)
      return
    }
    const rect = element.getBoundingClientRect()
    const radius = getComputedStyle(element).borderRadius || '24px'
    setTransition({
      path: targetPath,
      color,
      phase: 'start',
      rect: { top: rect.top, left: rect.left, width: rect.width, height: rect.height, radius },
    })
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        setTransition(prev => prev ? { ...prev, phase: 'expand' } : null)
      })
    })
    timers.current.push(
      setTimeout(() => {
        navigate(targetPath)
        setTransition(prev => prev ? { ...prev, phase: 'fade' } : null)
      }, 240),
      setTimeout(() => {
        setTransition(null)
      }, 520),
    )
  }

  useEffect(() => {
    function shortcut(e) {
      if (!(e.ctrlKey || e.metaKey) || e.target.matches('input,select,textarea,[contenteditable]')) return
      const cur = pathname.toLowerCase().replace(/\/$/, '')
      if (!['/studio', '/smart', '/data', '/exports'].includes(cur)) return
      if (['z', 'y'].includes(e.key.toLowerCase())) {
        e.preventDefault()
        project.travel(e.shiftKey || e.key.toLowerCase() === 'y' ? 'redo' : 'undo')
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [pathname, project])
  const url = image?.url
  useEffect(() => () => {
    if (url) URL.revokeObjectURL(url)
  }, [url])
  const route = pathname.toLowerCase().replace(/\/$/, '')

  let page
  if (route === '/reports') page = <Reports image={image} setImage={setImage} project={project} />
  else if (route === '/download') page = <DownloadPage />
  else if (route === '/smart') page = <Smart image={image} setImage={setImage} project={project} />
  else if (['/settings','/templates','/palettes'].includes(route)) page = <Preferences focus={route.slice(1)} />
  else if (['/studio','/diagrams','/new'].includes(route)) page = <Studio image={image} setImage={setImage} project={project} />
  else if (route === '/projects' || route === '/open') page = <Projects opening={route==='/open'} project={project} image={image} setImage={setImage} />
  else if (['/data','/charts','/exports'].includes(route)) page = <Explorer key={route} image={image}
    setImage={setImage} project={project} exporting={route === '/exports'} />
  else {
    page = (
      <main className="dashboard">
        <Routes>
          <Route path="/" element={<Dashboard image={image} setImage={setImage} project={project} onOpenCard={openWithAnimation} launching={transition?.path || null} />} />
          <Route path="/dashboard" element={<Dashboard image={image} setImage={setImage} project={project} onOpenCard={openWithAnimation} launching={transition?.path || null} />} />
          <Route path="*" element={<ReturnToDashboard/>} />
        </Routes>
      </main>
    )
  }

  if (qrBlockedMsg) {
    return (
      <div className="fg-qr-blocked" role="alert">
        <div className="fg-qr-blocked-card">
          <div className="fg-qr-blocked-ico"><ShieldAlert size={34} /></div>
          <h1>QR Kodun Süresi Doldu</h1>
          <p>{qrBlockedMsg}</p>
          <span className="fg-qr-blocked-note">Ekran görüntüsü veya eski QR linkleri güvenlik gereği engellenir.</span>
        </div>
      </div>
    )
  }

  const isSubpage = route !== '' && route !== '/dashboard'

  return <>
    {isSubpage && <TopNav image={image} project={project} />}
    <MobileNav image={image} setImage={setImage} project={project} syncStatus={syncStatus} />
    <div key={isSubpage ? route : 'home'} className={isSubpage ? 'page-enter app-with-topnav' : undefined}>
      <Suspense fallback={null}>{page}</Suspense>
    </div>
    <Suspense fallback={null}>
      <AiCopilot image={image} setImage={setImage} project={project} />
    </Suspense>
    {transition && (
      <div
        aria-hidden="true"
        className={`card-veil phase-${transition.phase}`}
        style={{
          '--veil-tint': transition.color,
          '--veil-top': `${transition.rect.top}px`,
          '--veil-left': `${transition.rect.left}px`,
          '--veil-width': `${transition.rect.width}px`,
          '--veil-height': `${transition.rect.height}px`,
          '--veil-radius': transition.rect.radius,
        }}
      />
    )}
  </>
}
