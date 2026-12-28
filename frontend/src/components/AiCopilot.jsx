import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  ArrowUp, Check, CheckCircle2, Copy, HelpCircle, Image as ImageIcon,
  Maximize2, Mic, MicOff, Minimize2, Paperclip, RotateCcw, Settings2, Trash2, Upload, Wand2, X,
} from 'lucide-react'
import { post, previewFile, request } from '../pages/Projects'
import { emptyPage } from '../pages/Calibration'
import './aicopilot.css'

const THEME_KEY = 'flowing.settings.theme'
const PREFS_KEY = 'flowing.preferences'
const LLM_KEY = 'flowing.copilot.llm.v1'

const THEMES = {
  light: { id: 'light', label: 'Porcelain (Light)' },
  sage: { id: 'sage', label: 'Paper Sage' },
  obsidian: { id: 'obsidian', label: 'Obsidian (Dark)' },
  forest: { id: 'forest', label: 'Midnight Forest' },
  espresso: { id: 'espresso', label: 'Warm Espresso' },
  amoled: { id: 'amoled', label: 'AMOLED Pitch' },
}

function FluxLogo({ size = 22 }) {
  return (
    <svg className="fg-flux-logo" width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="fgFluxGrad" x1="3" y1="26" x2="29" y2="6" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="currentColor" stopOpacity="0.45" />
          <stop offset="55%" stopColor="currentColor" stopOpacity="1" />
          <stop offset="100%" stopColor="var(--cp-accent)" stopOpacity="1" />
        </linearGradient>
      </defs>
      <path d="M4 24.5H28" stroke="currentColor" strokeOpacity="0.24" strokeWidth="1.3" strokeLinecap="round" />
      <path
        d="M4.5 22C9.5 22 10.5 14 15.5 14C20.5 14 21.5 19.5 27.5 11.5"
        stroke="currentColor"
        strokeOpacity="0.26"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <path
        className="fg-flux-curve"
        d="M4.5 23.5C9.2 23.5 10.2 8 15.8 8C20.4 8 21.2 19 27.5 7.5"
        stroke="url(#fgFluxGrad)"
        strokeWidth="2.7"
        strokeLinecap="round"
      />
      <circle cx="15.8" cy="8" r="2.6" fill="var(--cp-surface)" stroke="currentColor" strokeWidth="2" />
      <circle cx="27.5" cy="7.5" r="2.2" fill="var(--cp-accent)" />
    </svg>
  )
}

function loadLlmConfig() {
  try { return JSON.parse(localStorage.getItem(LLM_KEY) || '{}') } catch { return {} }
}
function saveLlmConfig(cfg) {
  try { localStorage.setItem(LLM_KEY, JSON.stringify(cfg)) } catch {}
}
function readPrefs() {
  try { return JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') } catch { return {} }
}
function patchPrefs(patch) {
  const prev = readPrefs()
  const next = { ...prev, ...patch }
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(next)) } catch {}
  if ('uiDensity' in patch) document.documentElement.setAttribute('data-density', next.uiDensity || 'default')
  if ('reduceMotion' in patch) document.documentElement.setAttribute('data-reduce-motion', next.reduceMotion ? 'true' : 'false')
  window.dispatchEvent(new CustomEvent('fg-prefs-changed', { detail: next }))
  return prev
}
function setAppTheme(id) {
  const prev = document.documentElement.getAttribute('data-theme') || 'light'
  document.documentElement.setAttribute('data-theme', id)
  try { localStorage.setItem(THEME_KEY, id) } catch {}
  window.dispatchEvent(new CustomEvent('fg-theme-changed', { detail: id }))
  return prev
}

// Comprehensive natural-language parser for ALL Flowing Graphia Settings (Turkish + English)
function tryApplySettingsCommands(text) {
  const low = text.toLowerCase()
  const applied = []
  const undoPatch = {}
  const prev = readPrefs()

  // Reset all settings
  if (/ayarları\s*sıfırla|reset\s*settings|varsayılan\s*ayarlar/.test(low)) {
    try { localStorage.removeItem(PREFS_KEY) } catch {}
    window.dispatchEvent(new CustomEvent('fg-prefs-changed', { detail: {} }))
    return { notes: ['Tüm ayarlar fabrika varsayılanlarına sıfırlandı.'], undo: () => patchPrefs(prev) }
  }

  const numRules = [
    { key: 'tolerance', label: 'Color Tolerance', min: 0, max: 442, int: true, re: /(?:color\s*tolerance|renk\s*tolerans\w*|tolerans\w*|tolerance)\D{0,16}(\d+(?:\.\d+)?)/ },
    { key: 'threshold', label: 'Luminance Threshold', min: 0, max: 255, int: true, re: /(?:threshold|eşik\s*değer\w*|eşik|luminance)\D{0,16}(\d+(?:\.\d+)?)/ },
    { key: 'spacing', label: 'Point Spacing', min: 1, max: 100, int: true, re: /(?:point\s*spacing|nokta\s*aralığ\w*|spacing)\D{0,16}(\d+(?:\.\d+)?)/ },
    { key: 'minimum', label: 'Minimum Region Area', min: 1, max: 500, int: true, re: /(?:minimum\s*(?:region|area|alan)|min\s*area)\D{0,16}(\d+(?:\.\d+)?)/ },
    { key: 'similarity', label: 'Match Similarity', min: 0.1, max: 1.0, int: false, pct: true, re: /(?:similarity|benzerlik)\D{0,16}(\d+(?:\.\d+)?)/ },
    { key: 'size', label: 'Marker Size', min: 4, max: 24, int: true, re: /(?:marker\s*size|işaretçi\s*boyut\w*|nokta\s*boyut\w*)\D{0,16}(\d+(?:\.\d+)?)/ },
    { key: 'curveStroke', label: 'Curve Stroke Width', min: 1, max: 8, int: true, re: /(?:curve\s*stroke|çizgi\s*kalınlığ\w*|kalınlık|stroke)\D{0,16}(\d+(?:\.\d+)?)/ },
    { key: 'snapTolerance', label: 'Snap Tolerance', min: 1, max: 40, int: true, re: /(?:snap\s*tolerance|yakalama\s*tolerans\w*|snap)\D{0,16}(\d+(?:\.\d+)?)/ },
    { key: 'zoomStep', label: 'Zoom Step', min: 1.05, max: 2.0, int: false, re: /(?:zoom\s*step|yakınlaştırma\s*adım\w*)\D{0,16}(\d+(?:\.\d+)?)/ },
    { key: 'precision', label: 'Numeric Precision', min: 1, max: 17, int: true, re: /(?:precision|hassasiyet|ondalık|basamak|digits?)\D{0,16}(\d+(?:\.\d+)?)/ },
  ]

  const patch = {}
  for (const r of numRules) {
    const m = low.match(r.re)
    if (m) {
      let val = Number(m[1])
      if (r.pct && val > 1) val = val / 100
      val = Math.max(r.min, Math.min(r.max, r.int ? Math.round(val) : Number(val.toFixed(2))))
      undoPatch[r.key] = prev[r.key]
      patch[r.key] = val
      applied.push(`**${r.label}** → \`${val}\``)
    }
  }

  // Marker shape
  const markerMap = [
    ['circle', /daire|yuvarlak|circle/],
    ['square', /kare|square/],
    ['diamond', /elmas|baklava|diamond/],
    ['triangle', /üçgen|triangle/],
    ['plus', /artı|plus/],
    ['cross', /çarpı|cross/],
  ]
  if (/marker|işaretçi|nokta\s*şekli/.test(low)) {
    for (const [val, re] of markerMap) {
      if (re.test(low)) {
        undoPatch.marker = prev.marker
        patch.marker = val
        applied.push(`**Marker Shape** → \`${val}\``)
        break
      }
    }
  }

  // Curve pattern
  if (/çizgi\s*stili|pattern|desen|kesikli|noktalı/.test(low)) {
    if (/dash-?dot|nokta\s*çizgi/.test(low)) { patch.curvePattern = 'dashdot'; applied.push('**Curve Pattern** → `dashdot`') }
    else if (/kesikli|dashed/.test(low)) { patch.curvePattern = 'dashed'; applied.push('**Curve Pattern** → `dashed`') }
    else if (/noktalı|dotted/.test(low)) { patch.curvePattern = 'dotted'; applied.push('**Curve Pattern** → `dotted`') }
    else if (/düz|solid/.test(low)) { patch.curvePattern = 'solid'; applied.push('**Curve Pattern** → `solid`') }
  }

  // Coordinate mode & scales
  if (/koordinat|coord\s*mode|eksen\s*modu|polar|kutupsal|floating|scale\s*bar/.test(low)) {
    if (/polar|kutupsal/.test(low)) { patch.coordMode = 'polar'; applied.push('**Coordinate Mode** → `polar`') }
    else if (/floating|serbest/.test(low)) { patch.coordMode = 'floating'; applied.push('**Coordinate Mode** → `floating`') }
    else if (/scale\s*bar|ölçek\s*çubuğu/.test(low)) { patch.coordMode = 'bar'; applied.push('**Coordinate Mode** → `bar`') }
    else if (/cartesian|kartezyen/.test(low)) { patch.coordMode = 'cartesian'; applied.push('**Coordinate Mode** → `cartesian`') }
  }
  if (/x\s*(?:scale|ekseni).*(?:log|logaritmik)/.test(low)) { patch.scaleX = 'log'; applied.push('**X Axis Scale** → `log`') }
  else if (/x\s*(?:scale|ekseni).*(?:linear|lineer|doğrusal)/.test(low)) { patch.scaleX = 'linear'; applied.push('**X Axis Scale** → `linear`') }
  if (/y\s*(?:scale|ekseni).*(?:log|logaritmik)/.test(low)) { patch.scaleY = 'log'; applied.push('**Y Axis Scale** → `log`') }
  else if (/y\s*(?:scale|ekseni).*(?:linear|lineer|doğrusal)/.test(low)) { patch.scaleY = 'linear'; applied.push('**Y Axis Scale** → `linear`') }

  // Report theme
  if (/monochrome|akademik\s*pdf|ieee\s*pdf|siyah\s*beyaz\s*pdf/.test(low)) { patch.reportTheme = 'monochrome'; applied.push('**PDF Style** → `Academic Monochrome`') }
  else if (/technical\s*pdf|teknik\s*pdf|slate\s*pdf/.test(low)) { patch.reportTheme = 'technical'; applied.push('**PDF Style** → `Technical Slate`') }
  else if (/editorial\s*pdf/.test(low)) { patch.reportTheme = 'editorial'; applied.push('**PDF Style** → `Editorial`') }

  // Export format
  if (/export\s*format|dışa\s*aktarma\s*format/.test(low)) {
    for (const fmt of ['csv', 'tsv', 'txt', 'json', 'gnuplot']) {
      if (new RegExp(`\\b${fmt}\\b`).test(low)) { patch.format = fmt; applied.push(`**Export Format** → \`${fmt.toUpperCase()}\``); break }
    }
  }

  // Canvas surface & Grid & Motion & Density
  if (/tuval\s*yüzeyi|canvas\s*surface/.test(low)) {
    if (/dark|koyu/.test(low)) { patch.canvasSurface = 'dark'; applied.push('**Canvas Surface** → `dark`') }
    else if (/light|beyaz|açık/.test(low)) { patch.canvasSurface = 'light'; applied.push('**Canvas Surface** → `light`') }
    else if (/grid|noktalı|ızgara/.test(low)) { patch.canvasSurface = 'grid'; applied.push('**Canvas Surface** → `grid`') }
  }
  if (/animasyon.*(?:kapat|azalt)|reduce\s*motion/.test(low)) { patch.reduceMotion = true; applied.push('**Reduce Motion** → `Açık`') }
  else if (/animasyon.*aç/.test(low)) { patch.reduceMotion = false; applied.push('**Reduce Motion** → `Kapalı`') }
  if (/(?:sıkı|compact)\s*(?:yoğunluk|görünüm|density)/.test(low)) { patch.uiDensity = 'compact'; applied.push('**UI Density** → `Compact`') }
  else if (/(?:rahat|comfortable)\s*(?:yoğunluk|görünüm|density)/.test(low)) { patch.uiDensity = 'comfortable'; applied.push('**UI Density** → `Comfortable`') }

  if (!applied.length) return null
  patchPrefs(patch)
  return {
    notes: applied.map(a => `${a} olarak güncellendi.`),
    undo: () => patchPrefs(undoPatch),
  }
}
function fmtNum(n) {
  if (!Number.isFinite(n)) return '—'
  const a = Math.abs(n)
  if (a === 0) return '0'
  if (a >= 1e5 || a < 1e-3) return n.toExponential(2)
  return Number(n.toPrecision(4)).toString()
}

// Safe math expression compiler: supports "3x + 5", "x^2 - 4x + 3", "10*exp(-0.3x)*cos(2x)", etc.
function compileFormula(raw) {
  let expr = (raw || '')
    .replace(/^y\s*=\s*/i, '')
    .replace(/^f\s*\(\s*x\s*\)\s*=\s*/i, '')
    .replace(/−/g, '-')
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .trim()
  if (!expr || expr.length > 140) return null
  if (!/^[0-9xX+\-*/^().,\s_a-zA-Z]+$/.test(expr)) return null
  expr = expr
    .replace(/(\d)\s*(x)/gi, '$1*$2')
    .replace(/(x)\s*(\d)/gi, '$1*$2')
    .replace(/(\d)\s*\(/g, '$1*(')
    .replace(/\)\s*\(/g, ')*(')
    .replace(/\)\s*(x)/gi, ')*$1')
    .replace(/\^/g, '**')
    .replace(/\bpi\b/gi, 'Math.PI')
    .replace(/\be\b/g, 'Math.E')
    .replace(/\b(sin|cos|tan|asin|acos|atan|exp|sqrt|abs|log10|log2|pow)\b/gi, m => `Math.${m.toLowerCase()}`)
    .replace(/\bln\b/gi, 'Math.log')
    .replace(/\blog\b/gi, 'Math.log10')
  const stripped = expr.replace(/Math\.(PI|E|sin|cos|tan|asin|acos|atan|exp|sqrt|abs|log10|log2|log|pow)/g, '')
  if (/[a-zA-Z_]/.test(stripped.replace(/\bx\b/gi, ''))) return null
  try {
    // eslint-disable-next-line no-new-func
    const fn = new Function('x', `"use strict"; return (${expr.replace(/\bX\b/g, 'x')});`)
    const t0 = fn(1)
    const t1 = fn(2)
    if (typeof t0 !== 'number' || typeof t1 !== 'number') return null
    return fn
  } catch {
    return null
  }
}

// Extract a free-form math expression from natural Turkish/English sentences like "3x + 5 grafiğini studioda çiz"
function extractFreeFormFormula(text) {
  const explicit = text.match(/(?:y|f\s*\(\s*x\s*\))\s*=\s*([^\n,;]+)/i)
  if (explicit) {
    const cleaned = explicit[1].replace(/\b(grafiğini|grafiği|grafik|studioda|studio'da|stüdyoda|çiz|oluştur|üret|plot|draw|in|studio)\b.*$/i, '').trim()
    if (compileFormula(cleaned)) return cleaned
  }
  // Remove Turkish/English prose words around the formula
  const scrubbed = text
    .replace(/\b(grafiğini|grafiği|grafik|eğrisini|eğrisi|fonksiyonunu|fonksiyonu|studioda|studio'da|studio|stüdyoda|çizdir|çiz|oluştur|üret|göster|plot|draw|graph|of|in|the|for|please|lütfen)\b/gi, ' ')
    .replace(/[?!]/g, ' ')
    .trim()
  // Find contiguous math candidate containing 'x'
  const candidates = scrubbed.match(/[0-9xX+\-*/^().\s]*(?:sin|cos|tan|exp|sqrt|abs|log|ln|pi)?[0-9xX+\-*/^().\s]+/g) || []
  for (const c of candidates) {
    const trimmed = c.trim().replace(/^[.,;]+|[.,;]+$/g, '')
    if (!/[xX]/.test(trimmed)) continue
    if (trimmed.length < 2) continue
    if (compileFormula(trimmed)) return trimmed
  }
  return null
}

// Local Math & Equation Solver (Arithmetic + Linear/Quadratic Equations + Function Evaluation)
function trySolveMathLocally(text) {
  const cleaned = text.replace(/−/g, '-').replace(/×/g, '*').replace(/÷/g, '/').trim()

  // 1. Evaluate f(x) at specific x: "x = 3 için 2x^2 + 5" or "x=2 iken 3x+5"
  const evalAt = cleaned.match(/x\s*=\s*(-?\d+(?:\.\d+)?)\s*(?:için|iken|de|da|for|,)\s*([^\n?]+)/i)
  if (evalAt) {
    const xVal = Number(evalAt[1])
    const expr = extractFreeFormFormula(evalAt[2]) || evalAt[2].replace(/\b(kaçtır|nedir|hesapla|bul|değeri)\b/gi, '').trim()
    const fn = compileFormula(expr)
    if (fn && Number.isFinite(xVal)) {
      const yVal = fn(xVal)
      const h = 1e-5
      const deriv = (fn(xVal + h) - fn(xVal - h)) / (2 * h)
      return {
        text: `**Fonksiyon Değerlendirmesi:**\n• İfade: \`f(x) = ${expr}\`\n• \`x = ${xVal}\` için **f(${xVal}) = ${fmtNum(yVal)}**\n• Bu noktadaki anlık eğim (türev): **f'(${xVal}) ≈ ${fmtNum(deriv)}**`,
        formula: expr,
      }
    }
  }

  // 2. Linear or Quadratic equation in x: "3x + 5 = 20" or "x^2 - 5x + 6 = 0"
  const eqMatch = cleaned.match(/([0-9xX+\-*/^().\s]+)=([0-9xX+\-*/^().\s]+)/)
  if (eqMatch && /[xX]/.test(eqMatch[0]) && !/^\s*[yYfF]\s*(?:\(x\))?\s*=/.test(cleaned)) {
    const lhs = compileFormula(eqMatch[1].trim())
    const rhs = compileFormula(eqMatch[2].trim())
    if (lhs && rhs) {
      const g = x => lhs(x) - rhs(x)
      // Sample g(0), g(1), g(-1), g(2) to detect exact polynomial degree <= 2
      const g0 = g(0), g1 = g(1), gm1 = g(-1), g2 = g(2)
      const c = g0
      const a = (g1 + gm1 - 2 * c) / 2
      const b = (g1 - gm1) / 2
      const check2 = Math.abs((a * 4 + b * 2 + c) - g2)
      if (check2 < 1e-6) {
        if (Math.abs(a) < 1e-9) {
          if (Math.abs(b) < 1e-9) {
            return { text: Math.abs(c) < 1e-9 ? 'Bu denklem **tüm reel sayılar** için sağlanır (özdeşlik).' : 'Bu denklemin **çözümü yoktur** (çelişki).' }
          }
          const root = -c / b
          return {
            text: `**1. Dereceden Denklem Çözümü:** \`${eqMatch[1].trim()} = ${eqMatch[2].trim()}\`\n• Standart form: \`${fmtNum(b)}x ${c >= 0 ? '+' : '-'} ${fmtNum(Math.abs(c))} = 0\`\n• **Çözüm:** **x = ${fmtNum(root)}**`,
            formula: `(${eqMatch[1].trim()}) - (${eqMatch[2].trim()})`,
          }
        }
        const disc = b * b - 4 * a * c
        const vx = -b / (2 * a)
        const vy = a * vx * vx + b * vx + c
        let rootsLine
        if (disc > 1e-9) {
          const r1 = (-b - Math.sqrt(disc)) / (2 * a)
          const r2 = (-b + Math.sqrt(disc)) / (2 * a)
          rootsLine = `• **Reel Kökler:** **x₁ = ${fmtNum(r1)}**, **x₂ = ${fmtNum(r2)}**`
        } else if (Math.abs(disc) <= 1e-9) {
          rootsLine = `• **Çakışık Kök:** **x = ${fmtNum(vx)}**`
        } else {
          const im = Math.sqrt(-disc) / (2 * a)
          rootsLine = `• **Karmaşık Kökler:** \`${fmtNum(vx)} ± ${fmtNum(Math.abs(im))}i\` (reel kök yok)`
        }
        return {
          text: `**2. Dereceden Denklem Çözümü:** \`${eqMatch[1].trim()} = ${eqMatch[2].trim()}\`\n• Katsayılar: \`a = ${fmtNum(a)}, b = ${fmtNum(b)}, c = ${fmtNum(c)}\`\n• Diskriminant: \`Δ = b² - 4ac = ${fmtNum(disc)}\`\n${rootsLine}\n• Tepe noktası: \`(${fmtNum(vx)}, ${fmtNum(vy)})\``,
          formula: `(${eqMatch[1].trim()}) - (${eqMatch[2].trim()})`,
        }
      }
    }
  }

  // 3. Pure numerical arithmetic / scientific expression (no x): "25*48 + sqrt(144)"
  const numCandidate = cleaned.replace(/\b(kaçtır|kaç|nedir|hesapla|sonuç|solve|calculate|what is)\b/gi, '').replace(/[=?]/g, '').trim()
  if (numCandidate && !/[xX]/.test(numCandidate) && /[0-9]/.test(numCandidate) && /[+\-*/^()]|sin|cos|tan|sqrt|log|ln|exp|pi/i.test(numCandidate)) {
    const fn = compileFormula(numCandidate)
    if (fn) {
      const val = fn(0)
      if (Number.isFinite(val)) {
        return { text: `**Hesaplama Sonucu:**\n\`${numCandidate}\` = **\`${fmtNum(val)}\`**` }
      }
    }
  }
  return null
}

// Synthesize publication-grade scientific PNG plot
async function synthesizePlotFile({ title, xLabel, yLabel, xMin, xMax, series }) {
  const W = 1200, H = 760
  const pad = { l: 112, r: 54, t: 88, b: 92 }
  const pw = W - pad.l - pad.r
  const ph = H - pad.t - pad.b

  let yMin = Infinity, yMax = -Infinity
  const sampled = series.map(s => {
    const pts = []
    const N = 240
    for (let i = 0; i <= N; i++) {
      const x = xMin + (xMax - xMin) * (i / N)
      const y = s.fn(x)
      if (Number.isFinite(y) && Math.abs(y) < 1e9) {
        pts.push([x, y])
        if (y < yMin) yMin = y
        if (y > yMax) yMax = y
      }
    }
    return { ...s, pts }
  })

  if (!Number.isFinite(yMin) || !Number.isFinite(yMax)) { yMin = -1; yMax = 1 }
  if (Math.abs(yMax - yMin) < 1e-6) { yMin -= 1; yMax += 1 }
  const yPad = (yMax - yMin) * 0.1
  yMin -= yPad
  yMax += yPad

  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')

  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, W, H)

  const toX = x => pad.l + ((x - xMin) / (xMax - xMin)) * pw
  const toY = y => pad.t + ph - ((y - yMin) / (yMax - yMin)) * ph

  ctx.strokeStyle = '#e5e7eb'
  ctx.lineWidth = 1.2
  ctx.font = '500 17px ui-monospace, Consolas, monospace'
  ctx.fillStyle = '#475569'

  for (let i = 0; i <= 5; i++) {
    const t = i / 5
    const xv = xMin + (xMax - xMin) * t
    const gx = pad.l + pw * t
    ctx.beginPath(); ctx.moveTo(gx, pad.t); ctx.lineTo(gx, pad.t + ph); ctx.stroke()
    ctx.textAlign = 'center'
    ctx.fillText(fmtNum(xv), gx, pad.t + ph + 30)

    const yv = yMin + (yMax - yMin) * t
    const gy = pad.t + ph - ph * t
    ctx.beginPath(); ctx.moveTo(pad.l, gy); ctx.lineTo(pad.l + pw, gy); ctx.stroke()
    ctx.textAlign = 'right'
    ctx.fillText(fmtNum(yv), pad.l - 14, gy + 6)
  }

  // Zero axes highlight if inside range
  ctx.strokeStyle = '#94a3b8'
  ctx.lineWidth = 1.4
  if (xMin < 0 && xMax > 0) {
    const zx = toX(0)
    ctx.beginPath(); ctx.moveTo(zx, pad.t); ctx.lineTo(zx, pad.t + ph); ctx.stroke()
  }
  if (yMin < 0 && yMax > 0) {
    const zy = toY(0)
    ctx.beginPath(); ctx.moveTo(pad.l, zy); ctx.lineTo(pad.l + pw, zy); ctx.stroke()
  }

  ctx.strokeStyle = '#1e293b'
  ctx.lineWidth = 2.2
  ctx.strokeRect(pad.l, pad.t, pw, ph)

  ctx.fillStyle = '#0f172a'
  ctx.font = '700 24px "Segoe UI", system-ui, sans-serif'
  ctx.textAlign = 'left'
  ctx.fillText(title, pad.l, 48)

  ctx.font = '600 18px "Segoe UI", system-ui, sans-serif'
  ctx.textAlign = 'center'
  ctx.fillText(xLabel, pad.l + pw / 2, H - 24)
  ctx.save()
  ctx.translate(32, pad.t + ph / 2)
  ctx.rotate(-Math.PI / 2)
  ctx.fillText(yLabel, 0, 0)
  ctx.restore()

  ctx.save()
  ctx.beginPath()
  ctx.rect(pad.l, pad.t, pw, ph)
  ctx.clip()
  for (const s of sampled) {
    if (s.pts.length < 2) continue
    ctx.strokeStyle = s.color
    ctx.lineWidth = 3.2
    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'
    ctx.beginPath()
    s.pts.forEach(([x, y], idx) => {
      const cx = toX(x), cy = toY(y)
      if (idx === 0) ctx.moveTo(cx, cy)
      else ctx.lineTo(cx, cy)
    })
    ctx.stroke()
  }
  ctx.restore()

  let lx = pad.l + pw - 14
  ctx.font = '600 16px "Segoe UI", system-ui, sans-serif'
  ctx.textAlign = 'right'
  for (const s of [...sampled].reverse()) {
    const tw = ctx.measureText(s.label).width
    ctx.fillStyle = '#0f172a'
    ctx.fillText(s.label, lx, 48)
    ctx.strokeStyle = s.color
    ctx.lineWidth = 3.5
    ctx.beginPath()
    ctx.moveTo(lx - tw - 28, 43)
    ctx.lineTo(lx - tw - 8, 43)
    ctx.stroke()
    lx -= tw + 46
  }

  const dataUrl = canvas.toDataURL('image/png')
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
  const safeName = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'generated-plot'
  const file = new File([blob], `${safeName}.png`, { type: 'image/png' })
  return { file, dataUrl }
}

function summarizeActiveProject(image, project) {
  if (!image) return null
  const page = image.pages?.[image.number]
  const system = page?.systems?.[page.active]
  const curves = page?.history?.current?.curves || []
  const totalPts = curves.reduce((s, c) => s + (c.points?.length || 0), 0)
  const calPoints = system?.points?.length || 0
  return {
    name: project?.record?.name || image.filename || 'Untitled',
    filename: image.filename,
    width: image.width,
    height: image.height,
    mode: system?.mode || 'cartesian',
    scales: `${system?.sx || 'linear'}/${system?.sy || 'linear'}`,
    xUnit: system?.xUnit || '',
    yUnit: system?.yUnit || '',
    calibrated: calPoints >= 2,
    calPoints,
    curveCount: curves.length,
    totalPts,
    curves: curves.map(c => ({ name: c.name, points: c.points?.length || 0, color: c.color })),
  }
}

function buildAcademicCopy(kind, summary, lang = 'tr') {
  const proj = summary?.name || 'Digitized Dataset'
  const nCurves = summary?.curveCount || 0
  const nPts = summary?.totalPts || 0
  const names = summary?.curves?.map(c => c.name).join(', ') || 'Curve 1'
  const scaleDesc = summary ? `${summary.mode} (${summary.scales})` : 'Cartesian (linear/linear)'
  const xU = summary?.xUnit ? ` (${summary.xUnit})` : ''
  const yU = summary?.yUnit ? ` (${summary.yUnit})` : ''

  if (kind === 'caption') {
    return lang === 'en'
      ? `Figure X. Reconstructed ${proj} profile illustrating ${nCurves || 1} digitized trace(s) (${names}; n = ${nPts} sampled data points) extracted under ${scaleDesc} axis calibration${xU || yU ? ` with calibrated units${xU}${yU}` : ''}.`
      : `Şekil X. ${scaleDesc} eksen kalibrasyonu altında sayısallaştırılan ${proj} grafiği; ${nCurves || 1} eğri (${names}, toplam n = ${nPts} veri noktası) yeniden yapılandırılmış eksen koordinatlarında gösterilmektedir.`
  }
  if (kind === 'methods') {
    return lang === 'en'
      ? `Graphical data from ${proj} (${summary?.width || '—'} × ${summary?.height || '—'} px) were digitized using Flowing Graphia under a ${scaleDesc} coordinate transformation (${summary?.calPoints || 3} reference ticks). Across ${nCurves || 1} curve series (${names}), a total of ${nPts} calibrated observations were extracted for quantitative analysis and model evaluation.`
      : `${proj} grafiğindeki (${summary?.width || '—'} × ${summary?.height || '—'} px) veriler, Flowing Graphia kullanılarak ${scaleDesc} koordinat kalibrasyonu (${summary?.calPoints || 3} referans noktası) ile sayısallaştırılmıştır. Toplam ${nCurves || 1} eğri serisi (${names}) boyunca ${nPts} kalibre veri noktası çıkarılarak istatistiksel analize alınmıştır.`
  }
  if (kind === 'latex') {
    const rows = (summary?.curves?.length ? summary.curves : [{ name: 'Curve 1', points: nPts }])
      .map(c => `    ${c.name.replace(/[_%&]/g, ' ')} & ${c.points} & ${summary?.mode || 'Cartesian'} \\\\`)
      .join('\n')
    return [
      '\\begin{table}[htbp]',
      '  \\centering',
      `  \\caption{Digitization summary for ${proj.replace(/[_%&]/g, ' ')}.}`,
      '  \\begin{tabular}{lcc}',
      '    \\toprule',
      '    Series & Points ($n$) & Coordinate Mode \\\\',
      '    \\midrule',
      rows,
      '    \\bottomrule',
      '  \\end{tabular}',
      '\\end{table}',
    ].join('\n')
  }
  return lang === 'en'
    ? `Digitization of ${proj} yielded ${nPts} calibrated data points across ${nCurves || 1} distinct series (${names}) using ${scaleDesc} scaling. The reconstructed traces preserve the underlying signal morphology and allow direct quantitative comparison, peak/FWHM characterization, and numerical integration in downstream analysis.`
    : `${proj} grafiğinin ${scaleDesc} kalibrasyonuyla sayısallaştırılması sonucunda ${nCurves || 1} eğri (${names}) boyunca toplam ${nPts} kalibre gözlem elde edilmiştir. Yeniden yapılandırılan eğriler, sinyalin karakteristik morfolojisini koruyarak doğrudan model uyumu, tepe/FWHM analizi ve sayısal integral karşılaştırmasına olanak tanımaktadır.`
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = reject
    reader.readAsDataURL(file)
  })
}

export default function AiCopilot({ image, setImage, project }) {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const route = pathname.toLowerCase().replace(/\/$/, '') || '/'

  const [open, setOpen] = useState(false)
  const [closing, setClosing] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [draggingFile, setDraggingFile] = useState(false)
  const [input, setInput] = useState('')
  const [pendingImg, setPendingImg] = useState(null) // { file, dataUrl, name, mime }
  const [busy, setBusy] = useState(false)
  const [copiedId, setCopiedId] = useState('')
  const [llmCfg, setLlmCfg] = useState(loadLlmConfig)
  const [envGemini, setEnvGemini] = useState(false)
  const [testStatus, setTestStatus] = useState('')
  const [history, setHistory] = useState([])
  const [histIdx, setHistIdx] = useState(-1)
  const [lastPlot, setLastPlot] = useState(null) // { title, expr }
  const [lastCopy, setLastCopy] = useState(null) // { title, content }
  const [messages, setMessages] = useState(() => [{
    id: 'welcome',
    role: 'assistant',
    text: 'Merhaba! Ben **Graphia Flux**. Denklem/matematik sorusu çözebilir, `3x + 5 grafiğini studioda çiz` gibi komutlarla grafik oluşturabilir, `Ctrl+V` ile yapıştırdığın görselleri analiz edip Studio\'ya alabilir ve tüm ayarları yönetebilirim.',
    actions: [
      { label: 'Nasıl Kullanılır?', prompt: 'Nasıl kullanılır?' },
      { label: '3x + 5 Grafiği Çiz', prompt: '3x + 5 grafiğini studioda çiz' },
      { label: 'Demo Proje Yükle', prompt: 'Demo proje yükle' },
    ],
  }])

  const rootRef = useRef(null)
  const fileInputRef = useRef(null)
  const scrollRef = useRef(null)
  const textRef = useRef(null)
  const speechRef = useRef(null)
  const [listening, setListening] = useState(false)

  function toggleVoice() {
    if (listening && speechRef.current) {
      try { speechRef.current.stop() } catch {}
      setListening(false)
      return
    }
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition
    if (!SpeechRec) {
      pushMsg({ role: 'assistant', text: 'Tarayıcınız yerleşik sesli komutu (Web Speech API) desteklemiyor. Chrome veya Edge üzerinden deneyebilirsiniz.' })
      return
    }
    try {
      const rec = new SpeechRec()
      rec.lang = 'tr-TR'
      rec.interimResults = true
      rec.continuous = false
      let finalTranscript = ''
      rec.onstart = () => setListening(true)
      rec.onresult = ev => {
        let interim = ''
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          const t = ev.results[i][0].transcript
          if (ev.results[i].isFinal) finalTranscript += t
          else interim += t
        }
        setInput((finalTranscript + interim).trim())
      }
      rec.onerror = () => setListening(false)
      rec.onend = () => {
        setListening(false)
        const cmd = finalTranscript.trim()
        if (cmd) setTimeout(() => handleSend(cmd), 120)
      }
      speechRef.current = rec
      rec.start()
    } catch {
      setListening(false)
    }
  }

  const summary = useMemo(() => summarizeActiveProject(image, project), [image, project?.record?.id])

  const pageName = useMemo(() => {
    if (route === '/' || route === '/dashboard') return 'Dashboard'
    if (route === '/studio') return 'Studio'
    if (route === '/smart') return 'Smart'
    if (route === '/data' || route === '/exports') return 'Explorer'
    if (route === '/reports') return 'Reports'
    if (route === '/projects') return 'Library'
    if (route === '/settings') return 'Settings'
    return 'Flowing Graphia'
  }, [route])

  useEffect(() => {
    fetch('/api/agent/status')
      .then(r => r.ok ? r.json() : {})
      .then(d => setEnvGemini(Boolean(d.env_gemini)))
      .catch(() => {})
  }, [])

  function closePanel() {
    if (!open || closing) return
    setClosing(true)
    setTimeout(() => { setOpen(false); setClosing(false) }, 190)
  }
  function togglePanel() {
    if (open) closePanel()
    else { setClosing(false); setOpen(true) }
  }

  useEffect(() => {
    if (open) {
      requestAnimationFrame(() => {
        scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' })
      })
    }
  }, [messages, open])

  // Auto-grow textarea smoothly without showing premature scrollbars
  useEffect(() => {
    const el = textRef.current
    if (!el) return
    el.style.height = '38px'
    const sh = el.scrollHeight
    if (input && sh > 38) {
      el.style.height = `${Math.min(108, sh)}px`
      el.style.overflowY = sh > 108 ? 'auto' : 'hidden'
    } else {
      el.style.overflowY = 'hidden'
    }
  }, [input, open])

  // Close panel when clicking anywhere outside Graphia Flux
  useEffect(() => {
    if (!open) return
    function onOutsideDown(e) {
      if (rootRef.current && !rootRef.current.contains(e.target)) {
        closePanel()
      }
    }
    window.addEventListener('pointerdown', onOutsideDown)
    return () => window.removeEventListener('pointerdown', onOutsideDown)
  }, [open, closing])

  // Global Alt+A & Esc
  useEffect(() => {
    function onKey(e) {
      if (e.altKey && e.key.toLowerCase() === 'a') {
        e.preventDefault()
        togglePanel()
      } else if (e.key === 'Escape' && open) {
        if (settingsOpen) setSettingsOpen(false)
        else closePanel()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, closing, settingsOpen])

  // Capture-phase Ctrl+V image paste while Graphia Flux is open (prevents Studio from hijacking it!)
  useEffect(() => {
    if (!open) return
    async function onPaste(e) {
      const files = Array.from(e.clipboardData?.files || [])
      const imgFile = files.find(f => f.type?.startsWith('image/'))
      if (!imgFile) return
      e.preventDefault()
      e.stopImmediatePropagation()
      try {
        const dataUrl = await fileToDataUrl(imgFile)
        setPendingImg({
          file: imgFile,
          dataUrl,
          name: imgFile.name || 'pasted-image.png',
          mime: imgFile.type || 'image/png',
        })
        textRef.current?.focus()
      } catch {}
    }
    window.addEventListener('paste', onPaste, true)
    return () => window.removeEventListener('paste', onPaste, true)
  }, [open])

  function pushMsg(msg) {
    setMessages(prev => [...prev, { id: crypto.randomUUID(), ...msg }])
  }

  function copyBlock(id, text) {
    navigator.clipboard?.writeText(text).catch(() => {})
    setCopiedId(id)
    setTimeout(() => setCopiedId(''), 1500)
  }

  async function openImageFileInStudio(file) {
    const source = await previewFile(file, 1)
    project.setRecord(null)
    setImage({ ...source, pages: { 1: emptyPage() } })
    navigate('/studio')
    return source
  }

  async function handleAttachFile(file) {
    if (!file) return
    const name = file.name || 'file'
    if (file.type?.startsWith('image/')) {
      const dataUrl = await fileToDataUrl(file)
      setPendingImg({ file, dataUrl, name, mime: file.type || 'image/png' })
      textRef.current?.focus()
      return
    }
    pushMsg({ role: 'user', text: `📎 ${name}` })
    setBusy(true)
    try {
      if (/\.(fgp|dig)$/i.test(name)) {
        await project.open(null, file, '/studio')
        pushMsg({
          role: 'assistant',
          steps: [`İçe aktarıldı: ${name}`, 'Studio ekranı açıldı'],
          text: `**${name}** projesi Kütüphane'ye alınıp Studio'da açıldı.`,
          actions: [{ label: 'Data Explorer', run: () => navigate('/data') }],
        })
      } else if (/\.(csv|tsv|txt)$/i.test(name)) {
        const txt = await file.text()
        const pts = []
        for (const line of txt.split(/\r?\n/)) {
          const parts = line.trim().split(/[,\t;]+/)
          if (parts.length >= 2) {
            const x = Number(parts[0]), y = Number(parts[1])
            if (Number.isFinite(x) && Number.isFinite(y)) pts.push([x, y])
          }
        }
        if (pts.length < 2) {
          pushMsg({ role: 'assistant', text: 'CSV dosyasında en az 2 sayısal (X, Y) satırı bulunamadı.' })
        } else {
          const xs = pts.map(p => p[0]), ys = pts.map(p => p[1])
          const meanY = ys.reduce((a, b) => a + b, 0) / ys.length
          pushMsg({
            role: 'assistant',
            steps: [`CSV okundu (${pts.length} satır)`],
            text: `**${name}** analiz edildi:\n• X aralığı: \`${fmtNum(Math.min(...xs))}\` → \`${fmtNum(Math.max(...xs))}\`\n• Y aralığı: \`${fmtNum(Math.min(...ys))}\` → \`${fmtNum(Math.max(...ys))}\` (Ort: \`${fmtNum(meanY)}\`)`,
            actions: [{ label: 'Data Explorer', run: () => navigate('/data') }],
          })
        }
      } else if (/\.pdf$/i.test(name)) {
        const source = await openImageFileInStudio(file)
        pushMsg({
          role: 'assistant',
          steps: [`PDF yüklendi (${source.width}×${source.height} px)`, 'Studio açıldı'],
          text: `**${name}** Studio tuvaline yüklendi. Çok sayfalı makale figürlerini toplu ayıklamak için Library → **PDF Figures** aracını da kullanabilirsin.`,
          actions: [{ label: 'Library (PDF Figures)', run: () => navigate('/projects') }],
        })
      } else {
        pushMsg({ role: 'assistant', text: 'Desteklenen dosya türleri: PNG, JPG, BMP, TIFF, PDF, FGP, DIG ve CSV/TSV.' })
      }
    } catch (e) {
      pushMsg({ role: 'assistant', text: `Dosya işlenemedi: ${e.message}` })
    } finally {
      setBusy(false)
    }
  }

  // Execute structured tool calls returned by LLM (Antigravity-style!)
  async function executeAgentActions(actionList, attachedFile) {
    const executedSteps = []
    let previewImg = null
    for (const act of actionList) {
      if (!act || typeof act !== 'object') continue
      if (act.type === 'plot_function' && act.expr) {
        const fn = compileFormula(act.expr)
        if (fn) {
          const built = await synthesizePlotFile({
            title: act.title || `y = ${act.expr}`,
            xLabel: act.xLabel || 'x',
            yLabel: act.yLabel || 'y',
            xMin: Number.isFinite(Number(act.xMin)) ? Number(act.xMin) : -10,
            xMax: Number.isFinite(Number(act.xMax)) ? Number(act.xMax) : 10,
            series: [{ label: act.title || `y = ${act.expr}`, color: '#2563eb', fn }],
          })
          await openImageFileInStudio(built.file)
          previewImg = built.dataUrl
          executedSteps.push(`Grafik çizildi ve Studio'ya yüklendi: ${act.expr}`)
        }
      } else if (act.type === 'set_theme' && THEMES[act.theme]) {
        setAppTheme(act.theme)
        executedSteps.push(`Tema değiştirildi: ${THEMES[act.theme].label}`)
      } else if (act.type === 'update_setting' && act.key) {
        patchPrefs({ [act.key]: act.value })
        executedSteps.push(`Ayar güncellendi: ${act.key} = ${act.value}`)
      } else if (act.type === 'studio_cmd' && act.cmd) {
        window.dispatchEvent(new CustomEvent('fg-studio-cmd', { detail: { type: act.cmd, value: act.value } }))
        executedSteps.push(`Studio komutu: ${act.cmd}`)
      } else if (act.type === 'navigate' && act.route) {
        navigate(act.route, act.tool ? { state: { tool: act.tool } } : undefined)
        executedSteps.push(`Açıldı: ${act.route}${act.tool ? ` (${act.tool})` : ''}`)
      } else if (act.type === 'load_demo') {
        const demoId = act.demoId || 'complete-demo'
        const res = await request('examples/' + demoId)
        const blob = await res.blob()
        const f = new File([blob], demoId + '.fgp', { type: 'application/json' })
        await project.open(null, f, '/studio')
        executedSteps.push(`Demo yüklendi: ${demoId}`)
      } else if (act.type === 'save_project' && image) {
        project.save()
        executedSteps.push('Aktif proje kaydedildi')
      } else if (act.type === 'open_attached_in_studio' && attachedFile) {
        await openImageFileInStudio(attachedFile)
        executedSteps.push('Yapıştırılan görsel Studio\'ya yüklendi')
      }
    }
    return { executedSteps, previewImg }
  }

  async function renderAndLoadFormula(expr, titleOverride) {
    const fn = compileFormula(expr)
    if (!fn) return null
    const built = await synthesizePlotFile({
      title: titleOverride || `y = ${expr}`,
      xLabel: 'x',
      yLabel: 'y(x)',
      xMin: -10,
      xMax: 10,
      series: [{ label: `y = ${expr}`, color: '#2563eb', fn }],
    })
    await openImageFileInStudio(built.file)
    return built
  }

  async function handleSend(rawText) {
    const text = (rawText ?? input).trim()
    const attached = pendingImg
    if ((!text && !attached) || busy) return
    setInput('')
    setPendingImg(null)
    if (text) {
      setHistory(prev => [text, ...prev.slice(0, 29)])
      setHistIdx(-1)
    }
    pushMsg({
      role: 'user',
      text: text || `📎 ${attached.name}`,
      previewImg: attached?.dataUrl || null,
    })
    setBusy(true)

    const low = text.toLowerCase()
    const hasLlmConfigured = Boolean(
      (llmCfg.provider === 'gemini' && llmCfg.apiKey?.trim()) ||
      (llmCfg.provider === 'ollama') ||
      (envGemini && (!llmCfg.provider || llmCfg.provider === 'auto' || llmCfg.provider === 'gemini')),
    )

    try {
      // A. ATTACHED IMAGE WITH NO TEXT OR "STUDIO'DA AÇ" -> LOAD STRAIGHT INTO STUDIO!
      if (attached && (!text || /(?:studio|stüdyo|tuval|yükle|aç|sayısallaştır|kalibre)/.test(low)) && !/(?:çöz|solve|analiz|yorumla|nedir|anlat)/.test(low)) {
        const source = await openImageFileInStudio(attached.file)
        pushMsg({
          role: 'assistant',
          steps: [`Görsel alındı (${source.width}×${source.height} px)`, 'Digitization Studio\'ya yüklendi'],
          text: `**${attached.name}** doğrudan **Digitization Studio** tuvaline yerleştirildi. Şimdi eksenleri kalibre edebilir veya Smart Method teşhisi çalıştırabilirsin.`,
          actions: [
            { label: 'Kalibrasyonu Aç', run: () => navigate('/studio', { state: { tool: 'calibration' } }) },
            { label: 'Smart Teşhis', run: () => navigate('/smart') },
          ],
        })
        return
      }

      // B. LOCAL PLOT SYNTHESIZER (WORKS EVEN WITHOUT "y =" — e.g. "3x + 5 grafiğini studioda çiz")
      const wantsPlot = /(?:çiz|oluştur|üret|draw|plot|graph|grafik|grafiğ|eğri)/.test(low)
      const freeFormula = extractFreeFormFormula(text)
      const namedPlot =
        /sönümlü|damped/.test(low) ? 'damped'
          : /üstel|exponential|bozunma|decay/.test(low) ? 'exp'
            : /gauss|çan|normal\s*dağılım|bell/.test(low) ? 'gauss'
              : /sinüs|sinus|sine|dalga|wave/.test(low) ? 'sine'
                : /çoklu|multi|karşılaştır|2\s*eğri/.test(low) ? 'multi'
                  : null

      if (!attached && (wantsPlot && (freeFormula || namedPlot))) {
        let built, title
        const steps = []
        if (freeFormula) {
          steps.push(`Formül çözümlendi: y = ${freeFormula}`)
          built = await renderAndLoadFormula(freeFormula)
          title = `y = ${freeFormula}`
        } else {
          let spec
          if (namedPlot === 'damped') {
            spec = {
              title: 'Damped Harmonic Oscillation', xLabel: 'Time (s)', yLabel: 'Amplitude (mV)', xMin: 0, xMax: 10,
              series: [
                { label: 'Response y(t)', color: '#2563eb', fn: x => 80 * Math.exp(-0.28 * x) * Math.cos(2.4 * x) },
                { label: 'Envelope', color: '#dc2626', fn: x => 80 * Math.exp(-0.28 * x) },
              ],
            }
          } else if (namedPlot === 'exp') {
            spec = {
              title: 'Thermal Exponential Decay', xLabel: 'Time (min)', yLabel: 'Temperature (°C)', xMin: 0, xMax: 12,
              series: [
                { label: 'Sample A', color: '#0284c7', fn: x => 22 + 78 * Math.exp(-x / 3.2) },
                { label: 'Sample B', color: '#d97706', fn: x => 22 + 78 * Math.exp(-x / 5.5) },
              ],
            }
          } else if (namedPlot === 'gauss') {
            spec = {
              title: 'Spectroscopy Gaussian Peaks', xLabel: 'Wavelength (nm)', yLabel: 'Intensity (a.u.)', xMin: 400, xMax: 700,
              series: [{ label: 'Spectrum', color: '#7c3aed', fn: x => 5 + 92 * Math.exp(-(((x - 515) / 22) ** 2)) + 64 * Math.exp(-(((x - 605) / 28) ** 2)) }],
            }
          } else if (namedPlot === 'multi') {
            spec = {
              title: 'Multi-Channel Comparison', xLabel: 'Frequency (Hz)', yLabel: 'Gain (dB)', xMin: 0, xMax: 10,
              series: [
                { label: 'Channel 1', color: '#2563eb', fn: x => 12 + 34 * Math.sin(0.6 * x) + 4 * x },
                { label: 'Channel 2', color: '#059669', fn: x => 18 + 26 * Math.cos(0.55 * x) + 3.2 * x },
              ],
            }
          } else {
            spec = {
              title: 'Sinusoidal Signal', xLabel: 'Time (s)', yLabel: 'Voltage (V)', xMin: 0, xMax: 12,
              series: [{ label: 'V(t) = 5 sin(x)', color: '#2563eb', fn: x => 5 * Math.sin(x) }],
            }
          }
          title = spec.title
          steps.push(`Bilimsel seri üretildi: ${title}`)
          built = await synthesizePlotFile(spec)
          await openImageFileInStudio(built.file)
        }
        steps.push('1200 × 760 px PNG çizildi', 'Digitization Studio tuvaline yüklendi')
        setLastPlot({ title, expr: freeFormula || null })
        pushMsg({
          role: 'assistant',
          steps,
          text: `**${title}** grafiği çizildi ve doğrudan **Digitization Studio**'ya yüklendi.`,
          previewImg: built.dataUrl,
          actions: [
            { label: 'Kalibrasyonu Aç', run: () => navigate('/studio', { state: { tool: 'calibration' } }) },
            { label: 'Auto Extraction', run: () => navigate('/studio', { state: { tool: 'auto' } }) },
          ],
        })
        return
      }

      // C. MULTIMODAL / FULL AI AGENT BACKEND (Gemini / Ollama — solves pasted screenshots, complex questions + calls tools!)
      if (hasLlmConfigured && (attached || !/^(?:nasıl\s*kullan|kısayol|projelerimi\s*göster|demo\s*proje\s*yükle)/.test(low))) {
        try {
          const histPayload = messages.slice(-8).map(m => ({ role: m.role, text: m.text }))
          const resp = await post('agent/chat', {
            message: text || 'Bu görseli analiz et ve varsa soruyu adım adım çöz.',
            history: histPayload,
            image_b64: attached?.dataUrl || null,
            image_mime: attached?.mime || 'image/png',
            project_context: summary,
            provider: llmCfg.provider || 'auto',
            api_key: llmCfg.apiKey || null,
            model: llmCfg.model || null,
            endpoint: llmCfg.endpoint || null,
          })
          const data = await resp.json()
          if (data?.reply) {
            let replyText = data.reply
            let executedSteps = []
            let previewImg = null
            const actMatch = replyText.match(/```flux-actions\s*([\s\S]*?)```/)
            if (actMatch) {
              replyText = replyText.replace(/```flux-actions[\s\S]*?```/g, '').trim()
              try {
                const parsed = JSON.parse(actMatch[1].trim())
                if (Array.isArray(parsed)) {
                  const res = await executeAgentActions(parsed, attached?.file)
                  executedSteps = res.executedSteps
                  previewImg = res.previewImg
                }
              } catch {}
            }
            pushMsg({
              role: 'assistant',
              steps: executedSteps.length ? executedSteps : undefined,
              text: replyText,
              previewImg,
              actions: attached ? [{ label: 'Görseli Studio\'da Aç', run: () => openImageFileInStudio(attached.file) }] : [],
            })
            return
          }
        } catch (err) {
          pushMsg({
            role: 'assistant',
            text: `Harici AI motoruna ulaşılamadı (${err.message}). Yerel motorla devam ediyorum…`,
          })
        }
      }

      // D. LOCAL MATH / EQUATION / ARITHMETIC SOLVER (No API Key Needed!)
      const mathRes = !attached ? trySolveMathLocally(text) : null
      if (mathRes) {
        pushMsg({
          role: 'assistant',
          steps: ['Matematiksel ifade çözümlendi'],
          text: mathRes.text,
          actions: mathRes.formula
            ? [{ label: 'Grafiğini Studio\'da Çiz', prompt: `${mathRes.formula} grafiğini studioda çiz` }]
            : [],
        })
        return
      }

      // E. ATTACHED IMAGE WITHOUT EXTERNAL LLM CONFIGURED
      if (attached) {
        pushMsg({
          role: 'assistant',
          text: `**${attached.name}** alındı. Görseldeki soruyu veya grafiği derinlemesine çözmek için sağ üstteki **⚙️** ayarından **Google Gemini API** (ücretsiz anahtar) veya yerel **Ollama** bağlayabilirsin.\n\nİstersen görseli hemen **Studio**'ya yükleyip sayısallaştırmaya başlayabilirim:`,
          actions: [
            { label: 'Studio\'da Aç', run: () => openImageFileInStudio(attached.file) },
            { label: 'AI Motoru Bağla (⚙️)', run: () => setSettingsOpen(true) },
          ],
        })
        return
      }

      // F. BUILT-IN LOCAL SKILLS (Walkthrough, Shortcuts, Projects, Code, Academic, Settings, Navigation)
      const actions = []
      const notes = []

      if (/nasıl\s*kullan|ilk\s*defa|başlangıç|rehber|yardım|\bhelp\b|ne\s*işe\s*yarar|sonraki\s*adım|ne\s*yapmalıyım/.test(low)) {
        const s1 = !!image, s2 = !!summary?.calibrated, s3 = (summary?.totalPts || 0) > 0
        pushMsg({
          role: 'assistant',
          text: `**4 Adımda Flowing Graphia:**\n${s1 ? '✅' : '1️⃣'} **Görsel Yükle:** PNG, JPG, PDF bırak veya \`Ctrl+V\` yapıştır.\n${s2 ? '✅' : '2️⃣'} **Kalibre Et:** 3 bilinen eksen noktasıyla kalibre et (*Accuracy Check* ile test et).\n${s3 ? '✅' : '3️⃣'} **Eğri Çıkar:** Smart Method, Auto Extraction veya Manual Trace.\n4️⃣ **Analiz & Yayın:** Peaks/FWHM, CSV kıyaslama, Python/MATLAB ve A4 PDF Rapor.`,
          actions: !s1
            ? [{ label: 'Demo Yükle', prompt: 'Demo proje yükle' }, { label: '3x + 5 Çiz', prompt: '3x + 5 grafiğini studioda çiz' }]
            : !s2
              ? [{ label: 'Kalibrasyonu Aç', run: () => navigate('/studio', { state: { tool: 'calibration' } }) }]
              : [{ label: 'Data Explorer', run: () => navigate('/data') }, { label: 'Reports', run: () => navigate('/reports') }],
        })
        return
      }

      if (/kısayol|shortcut|tuşlar|cetvel|büyüteç|loupe|zen\s*mod|damlalık|eyedropper/.test(low)) {
        pushMsg({
          role: 'assistant',
          text: '**Studio & Global Kısayollar:**\n• `1–5` Araçlar · `M` Büyüteç (`4×/6×/8×`) · `G` Lazer Kılavuz\n• `Alt + Sürükle` Lazer Cetvel (`ΔX, ΔY, Slope`) · `C` Piksel `#HEX`\n• `Tab` Zen Modu · `F / 0` Fit / 1:1 · `Ctrl+K` Komut Paleti · `Alt+A` Flux',
        })
        return
      }

      if (/(?:projeler|kütüphane.*göster|kayıtlı.*proje|list\s+projects)/.test(low)) {
        const list = await (await request('projects')).json()
        const top = Array.isArray(list) ? list.slice(0, 6) : []
        pushMsg({
          role: 'assistant',
          text: top.length
            ? `Kütüphanende **${list.length}** proje var:\n${top.map(p => `• **${p.name}** — ${p.curves ?? 0} eğri, ${p.points ?? 0} nokta`).join('\n')}`
            : 'Kütüphanende henüz kayıtlı proje yok.',
          actions: top.slice(0, 3).map(p => ({ label: `Aç: ${p.name.slice(0, 18)}`, run: () => project.open(p.id, null, '/studio') })),
        })
        return
      }

      if (/(?:python|matlab|\br\b\s*kod|matplotlib|kod\s*(?:üret|yaz|ver))/.test(low)) {
        const page = image?.pages?.[image.number]
        const curves = page?.history?.current?.curves || []
        const activeCurve = curves[page?.history?.current?.active || 0]
        if (!image || !activeCurve?.points?.length) {
          pushMsg({ role: 'assistant', text: 'Kod üretmek için önce en az bir sayısallaştırılmış eğri gerekiyor.', actions: [{ label: 'Demo Yükle', prompt: 'Demo proje yükle' }] })
          return
        }
        const lang = /matlab/.test(low) ? 'matlab' : /\br\b\s*kod|\bggplot/.test(low) ? 'r' : 'python'
        let pts = activeCurve.points
        try {
          const systemsObj = Object.fromEntries(page.systems.map(s => [s.id, { ...s, width: image.width, height: image.height }]))
          const data = await (await post('analysis?view=table', {
            systems: systemsObj, curve: activeCurve,
            options: { order: 'original', duplicates: 'keep', digits: 4 },
            fit: { method: 'none', degree: 2, samples: 100 },
          })).json()
          if (data?.values?.length) pts = data.values
        } catch {}
        const xs = pts.slice(0, 250).map(p => Number(Number(p[0]).toPrecision(5)))
        const ys = pts.slice(0, 250).map(p => Number(Number(p[1]).toPrecision(5)))
        const code = lang === 'matlab'
          ? `x = [${xs.join(', ')}];\ny = [${ys.join(', ')}];\nfigure; plot(x, y, '-o', 'LineWidth', 1.6); grid on;`
          : lang === 'r'
            ? `library(ggplot2)\ndf <- data.frame(x = c(${xs.join(', ')}), y = c(${ys.join(', ')}))\nggplot(df, aes(x, y)) + geom_line() + geom_point() + theme_minimal()`
            : `import numpy as np\nimport matplotlib.pyplot as plt\nx = np.array([${xs.join(', ')}])\ny = np.array([${ys.join(', ')}])\nplt.plot(x, y, '-o', label='${activeCurve.name}')\nplt.grid(True, alpha=0.3); plt.legend(); plt.show()`
        pushMsg({
          role: 'assistant',
          steps: [`${activeCurve.name} (${pts.length} nokta) okundu`, `${lang.toUpperCase()} kodu üretildi`],
          text: `**${activeCurve.name}** için çalıştırmaya hazır kod:`,
          copyBlock: { title: `${lang.toUpperCase()} · ${activeCurve.name}`, content: code },
        })
        return
      }

      // F0. FOLLOW-UP TEXT TRANSFORMATIONS ON LAST GENERATED COPY (e.g. "bu yazının başına kanka koyarak birdaha oluştur")
      if (lastCopy?.content && /(?:yazı|metin|bunu|bunun|önceki|son\s*yazı|başına|sonuna|yerine|kısalt|büyük\s*harf|küçük\s*harf)/.test(low)) {
        const preMatch = text.match(/başına\s+["']?([^"']+?)["']?\s*(?:koy|ekle|yaz|getir)/i)
        const sufMatch = text.match(/sonuna\s+["']?([^"']+?)["']?\s*(?:koy|ekle|yaz|getir)/i)
        const repMatch = text.match(/["']?([^\s"']+)["']?\s+yerine\s+["']?([^"']+?)["']?\s*(?:yaz|koy|değiştir)/i)
        let edited = null
        let stepLabel = ''
        if (preMatch) {
          const prefix = preMatch[1].trim()
          edited = `${prefix}, ${lastCopy.content}`
          stepLabel = `Başına "${prefix}" eklendi`
        } else if (sufMatch) {
          const suffix = sufMatch[1].trim()
          edited = `${lastCopy.content} ${suffix}`
          stepLabel = `Sonuna "${suffix}" eklendi`
        } else if (repMatch) {
          const from = repMatch[1], to = repMatch[2].trim()
          edited = lastCopy.content.split(from).join(to)
          stepLabel = `"${from}" → "${to}" değiştirildi`
        } else if (/kısalt|tek\s*cümle/.test(low)) {
          edited = lastCopy.content.split(/(?<=[.!?])\s+/)[0] || lastCopy.content
          stepLabel = 'Metin tek cümleye kısaltıldı'
        } else if (/büyük\s*harf/.test(low)) {
          edited = lastCopy.content.toLocaleUpperCase('tr-TR')
          stepLabel = 'Büyük harfe çevrildi'
        } else if (/küçük\s*harf/.test(low)) {
          edited = lastCopy.content.toLocaleLowerCase('tr-TR')
          stepLabel = 'Küçük harfe çevrildi'
        }
        if (edited) {
          const nextCopy = { title: lastCopy.title, content: edited }
          setLastCopy(nextCopy)
          pushMsg({
            role: 'assistant',
            steps: [stepLabel],
            text: 'Metin isteğine göre güncellendi:',
            copyBlock: nextCopy,
          })
          return
        }
      }

      if (/akademik|makale|resmi\s*(?:bir\s*)?(?:yazı|metin|dil|açıklama)|grafik\s*yazı|yazı\s*(?:oluştur|yaz|hazırla)|metin\s*(?:oluştur|yaz|hazırla)|paragraf|yorumla|açıkla|rapor\s*metn|caption|alt\s*yazı|methods|yöntem|results|sonuç\s*paragraf|abstract|özet|latex|formal\s*(?:text|summary|write)/.test(low)) {
        const lang = /\benglish\b|ingilizce|ieee|nature|elsevier|caption|methods|results|formal\s*text/.test(low) && !/türkçe/.test(low) ? 'en' : 'tr'
        const kind = /latex|tablo|table/.test(low) ? 'latex' : /caption|alt\s*yazı|şekil/.test(low) ? 'caption' : /methods|yöntem/.test(low) ? 'methods' : 'results'
        const labelMap = { caption: 'Figure Caption', methods: 'Methods', latex: 'LaTeX Table', results: lang === 'en' ? 'Formal Scientific Text' : 'Resmi Akademik Metin' }
        const effectiveSummary = summary?.totalPts > 0
          ? summary
          : lastPlot
            ? { ...(summary || {}), name: lastPlot.title, curves: [{ name: lastPlot.title, points: 240 }], curveCount: 1, totalPts: 240, mode: 'Cartesian', scales: 'linear/linear', calPoints: 3 }
            : summary
        const generated = buildAcademicCopy(kind, effectiveSummary, lang)
        const nextCopy = { title: labelMap[kind], content: generated }
        setLastCopy(nextCopy)
        pushMsg({
          role: 'assistant',
          steps: [`Konu: ${effectiveSummary?.name || 'Aktif Grafik'}`, `${labelMap[kind]} oluşturuldu`],
          text: `**${effectiveSummary?.name || 'Aktif grafik'}** için **${labelMap[kind]}** hazırlandı:`,
          copyBlock: nextCopy,
          actions: [
            { label: 'İngilizce Versiyon', prompt: 'İngilizce resmi yazı oluştur' },
            { label: 'Figure Caption', prompt: 'Figure Caption yaz' },
            { label: 'LaTeX Tablo', prompt: 'LaTeX tablo üret' },
          ],
        })
        return
      }

      // Theme & ALL 25+ Settings (Live Sync!)
      const themeRules = [
        ['amoled', /\bamoled\b|tam siyah|pitch/],
        ['obsidian', /\bobsidian\b|gece\s*tema|karanlık\s*tema|\bdark\s*mode\b|\bdark\s*theme\b/],
        ['forest', /\bforest\b|orman\s*tema|midnight\s*forest/],
        ['espresso', /\bespresso\b|kahve\s*tema/],
        ['sage', /\bsage\b|adaçayı\s*tema|paper\s*sage/],
        ['light', /\bporcelain\b|açık\s*tema|gündüz\s*tema|\blight\s*mode\b|\blight\s*theme\b/],
      ]
      for (const [tid, re] of themeRules) {
        if (re.test(low)) {
          const prevTheme = setAppTheme(tid)
          notes.push(`Tema **${THEMES[tid].label}** yapıldı.`)
          actions.push({ label: 'Geri Al', run: () => setAppTheme(prevTheme) })
          break
        }
      }

      const settingRes = tryApplySettingsCommands(text)
      if (settingRes) {
        notes.push(...settingRes.notes)
        actions.push({ label: 'Geri Al', run: settingRes.undo })
      }

      // Live Studio Canvas Commands (Loupe, Crosshair, Zen, Fit, Zoom, Opacity)
      if (/büyüte[çc]|loupe/.test(low) && !/kısayol|nasıl/.test(low)) {
        const val = /kapat|off/.test(low) ? false : /aç|on/.test(low) ? true : undefined
        window.dispatchEvent(new CustomEvent('fg-studio-cmd', { detail: { type: 'loupe', value: val } }))
        notes.push(`Büyüteç (Loupe) ${val === false ? 'kapatıldı' : 'değiştirildi'}.`)
      }
      if (/(?:lazer\s*)?kılavuz|nişangah|crosshair/.test(low) && !/kısayol|nasıl/.test(low)) {
        const val = /kapat|off/.test(low) ? false : /aç|on/.test(low) ? true : undefined
        window.dispatchEvent(new CustomEvent('fg-studio-cmd', { detail: { type: 'crosshair', value: val } }))
        notes.push(`Lazer Kılavuz çizgileri ${val === false ? 'kapatıldı' : 'değiştirildi'}.`)
      }
      if (/zen\s*mod/.test(low) && !/kısayol|nasıl/.test(low)) {
        const val = /kapat|çık|off/.test(low) ? false : /aç|on/.test(low) ? true : undefined
        window.dispatchEvent(new CustomEvent('fg-studio-cmd', { detail: { type: 'zen', value: val } }))
        notes.push(`Zen Odak Modu ${val === false ? 'kapatıldı' : 'değiştirildi'}.`)
      }
      if (/grafiği\s*sığdır|ekrana\s*sığdır|\bfit\s*image\b/.test(low)) {
        window.dispatchEvent(new CustomEvent('fg-studio-cmd', { detail: { type: 'fit' } }))
        notes.push('Grafik tuvale sığdırıldı (Fit).')
      } else if (/yakınlaştır|zoom\s*in/.test(low)) {
        window.dispatchEvent(new CustomEvent('fg-studio-cmd', { detail: { type: 'zoomIn' } }))
        notes.push('Tuval yakınlaştırıldı.')
      } else if (/uzaklaştır|zoom\s*out/.test(low)) {
        window.dispatchEvent(new CustomEvent('fg-studio-cmd', { detail: { type: 'zoomOut' } }))
        notes.push('Tuval uzaklaştırıldı.')
      }

      if (/demo\b/.test(low) && /(yükle|aç|load|getir|örnek)/.test(low)) {
        const demoId = /noisy|gürültülü/.test(low) ? 'noisy-graph' : /complex|karmaşık/.test(low) ? 'complex-graph' : 'complete-demo'
        const blob = await (await request('examples/' + demoId)).blob()
        await project.open(null, new File([blob], demoId + '.fgp', { type: 'application/json' }), '/studio')
        pushMsg({ role: 'assistant', steps: [`Demo yüklendi: ${demoId}`, 'Studio açıldı'], text: `**${demoId}** projesi Studio'da açıldı.` })
        return
      }
      if (/(?:projeyi\s*)?kaydet|\bsave\s+project\b/.test(low) && image) { project.save(); notes.push('Proje kaydedildi.') }
      if (/\bgeri\s*al\b|\bundo\b/.test(low) && image && !notes.length) { project.travel?.('undo'); notes.push('Son işlem geri alındı (Undo).') }
      if (/\bileri\s*al\b|\bredo\b/.test(low) && image && !notes.length) { project.travel?.('redo'); notes.push('İşlem yinelendi (Redo).') }

      // Universal Tab / Page / Studio Tool Navigation (matches short commands like "smart sekmesini aç"!)
      if (!notes.length) {
        if (/kalibrasyon|calibrat/.test(low)) { navigate('/studio', { state: { tool: 'calibration' } }); notes.push('**Studio → Calibration** açıldı.') }
        else if (/manual\s*trace|manuel|elle\s*işaret/.test(low)) { navigate('/studio', { state: { tool: 'manual' } }); notes.push('**Studio → Manual Trace** açıldı.') }
        else if (/image\s*process|görüntü\s*işle|temizle|auto\s*clean/.test(low)) { navigate('/studio', { state: { tool: 'processing' } }); notes.push('**Studio → Image Processing** açıldı.') }
        else if (/auto\s*extract|otomatik\s*çıkar/.test(low)) { navigate('/studio', { state: { tool: 'auto' } }); notes.push('**Studio → Auto Extraction** açıldı.') }
        else if (/\bsmart\b|akıllı\s*yöntem|yöntem\s*öner/.test(low)) { navigate('/smart'); notes.push('**Smart Method Selection** sekmesi açıldı.') }
        else if (/\bexplorer\b|\bdata\b|veri\s*incele|istatistik/.test(low)) { navigate('/data'); notes.push('**Data Explorer** sekmesi açıldı.') }
        else if (/\bexport|\bcsv\s*indir|dışa\s*aktar/.test(low)) { navigate('/exports'); notes.push('**Export Studio** açıldı.') }
        else if (/\breport|rapor/.test(low)) { navigate('/reports'); notes.push('**Report Generator** sekmesi açıldı.') }
        else if (/\blibrary\b|kütüphane/.test(low)) { navigate('/projects'); notes.push('**Project Library** sekmesi açıldı.') }
        else if (/\bsettings?\b|ayarlar/.test(low)) { navigate('/settings'); notes.push('**Settings** sekmesi açıldı.') }
        else if (/ana\s*sayfa|anasayfa|\bdashboard\b|\bhome\b/.test(low)) { navigate('/'); notes.push('**Ana Sayfa (Dashboard)** açıldı.') }
        else if (/\bstudio\b|stüdyo/.test(low)) { navigate('/studio'); notes.push('**Digitization Studio** sekmesi açıldı.') }
      }

      // Fuzzy-match & open a saved project by name: e.g. "Transient projesini aç"
      if (!notes.length && /(?:aç|yükle|open|load)\b/.test(low)) {
        try {
          const list = await (await request('projects')).json()
          if (Array.isArray(list)) {
            const cleanTarget = low.replace(/\b(projesini|projeyi|proje|dosyasını|dosyayı|aç|yükle|getir|open|load|project)\b/g, '').trim()
            if (cleanTarget.length >= 3) {
              const hit = list.find(p => p.name.toLowerCase().includes(cleanTarget))
              if (hit) {
                await project.open(hit.id, null, '/studio')
                pushMsg({
                  role: 'assistant',
                  steps: [`Proje bulundu: ${hit.name}`, 'Studio\'da açıldı'],
                  text: `**${hit.name}** (${hit.curves ?? 0} eğri, ${hit.points ?? 0} nokta) açıldı.`,
                  actions: [{ label: 'Data Explorer', run: () => navigate('/data') }],
                })
                return
              }
            }
          }
        } catch {}
      }

      if (notes.length) {
        pushMsg({ role: 'assistant', steps: notes.map(n => n.replace(/[*`]/g, '')), text: notes.join('\n'), actions })
        return
      }

      // Helpful fallback guiding user to both local capabilities & Gemini/Ollama connection
      pushMsg({
        role: 'assistant',
        text: 'Bu isteği doğrudan yerel motorla çözümleyemedim. Şunları API anahtarsız yapabilirsin:\n• **Grafik çizdir:** `3x + 5 grafiğini studioda çiz` veya `x^2 - 4x + 3 çiz`\n• **Denklem/Matematik çöz:** `x^2 - 5x + 6 = 0` veya `x = 3 için 2x^2 + 5`\n• **Akademik / Kod:** `Python kodu üret`, `İngilizce Figure Caption yaz`\n\nSerbest yapay zeka sohbeti ve **yapıştırılan görsellerdeki soruları çözmek** için sağ üstteki **⚙️** ikonundan **Gemini API** (veya yerel **Ollama**) bağlayabilirsin.',
        actions: [
          { label: 'AI Motoru Bağla (⚙️)', run: () => setSettingsOpen(true) },
          { label: '3x + 5 Grafiği Çiz', prompt: '3x + 5 grafiğini studioda çiz' },
        ],
      })
    } catch (e) {
      pushMsg({ role: 'assistant', text: `Bir hata oluştu: ${e.message}` })
    } finally {
      setBusy(false)
    }
  }

  const activeEngineLabel = llmCfg.provider === 'ollama'
    ? `Ollama (${llmCfg.model || 'llama3.2'})`
    : (llmCfg.provider === 'gemini' && llmCfg.apiKey) || envGemini
      ? `Gemini (${llmCfg.model || '3.5-flash-lite'})`
      : 'Local Engine'

  return (
    <div className="fg-copilot-root" ref={rootRef}>
      {!open && (
        <button
          type="button"
          className="fg-copilot-fab"
          onClick={togglePanel}
          title="Graphia Flux (Alt+A)"
          aria-label="Open Graphia Flux AI Assistant"
        >
          <span className="fg-fab-ring" aria-hidden="true" />
          <FluxLogo size={22} />
          <span>Flux</span>
          {image && <i className="fg-fab-dot" aria-hidden="true" />}
        </button>
      )}

      {open && (
        <section
          className={`fg-copilot-panel${expanded ? ' is-expanded' : ''}${closing ? ' is-closing' : ''}${draggingFile ? ' is-dropping' : ''}`}
          aria-label="Graphia Flux AI Assistant"
          onDragOver={e => { e.preventDefault(); setDraggingFile(true) }}
          onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget)) setDraggingFile(false) }}
          onDrop={e => {
            e.preventDefault()
            setDraggingFile(false)
            handleAttachFile(e.dataTransfer?.files?.[0])
          }}
        >
          <header className="fg-cp-head">
            <div className="fg-cp-title">
              <span className="fg-cp-orb"><FluxLogo size={22} /></span>
              <div>
                <strong>Graphia Flux</strong>
              </div>
            </div>
            <div className="fg-cp-head-actions">
              <button type="button" title="Quick Start Guide" onClick={() => handleSend('Nasıl kullanılır?')}>
                <HelpCircle size={14} />
              </button>
              <button
                type="button"
                className={settingsOpen ? 'is-on' : ''}
                title="Connect Gemini API or Local Ollama"
                onClick={() => setSettingsOpen(v => !v)}
              >
                <Settings2 size={14} />
              </button>
              <button
                type="button"
                title="Clear conversation"
                onClick={() => setMessages([{ id: 'reset', role: 'assistant', text: 'Sohbet temizlendi. Nasıl yardımcı olabilirim?' }])}
              >
                <Trash2 size={14} />
              </button>
              <button type="button" title={expanded ? 'Compact' : 'Expand'} onClick={() => setExpanded(v => !v)}>
                {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              </button>
              <button type="button" title="Close (Esc)" onClick={closePanel}>
                <X size={15} />
              </button>
            </div>
          </header>

          {settingsOpen && (
            <div className="fg-cp-settings">
              <div className="fg-cp-set-row">
                <label>AI Engine
                  <select
                    value={llmCfg.provider || 'auto'}
                    onChange={e => {
                      const next = { ...llmCfg, provider: e.target.value }
                      setLlmCfg(next); saveLlmConfig(next)
                    }}
                  >
                    <option value="auto">Auto (Local + Env Gemini)</option>
                    <option value="gemini">Google Gemini API (Vision + Tools)</option>
                    <option value="ollama">Local Ollama (Offline Vision/LLM)</option>
                    <option value="local">Local Engine Only</option>
                  </select>
                </label>
              </div>
              {llmCfg.provider === 'gemini' && (
                <div className="fg-cp-set-row">
                  <input
                    type="password"
                    placeholder="Gemini API Key (AIza…)"
                    value={llmCfg.apiKey || ''}
                    onChange={e => { const next = { ...llmCfg, apiKey: e.target.value }; setLlmCfg(next); saveLlmConfig(next); setTestStatus('') }}
                  />
                  <input
                    type="text"
                    placeholder="Model (default: gemini-3.5-flash-lite)"
                    value={llmCfg.model || ''}
                    onChange={e => { const next = { ...llmCfg, model: e.target.value }; setLlmCfg(next); saveLlmConfig(next); setTestStatus('') }}
                  />
                </div>
              )}
              {llmCfg.provider === 'ollama' && (
                <div className="fg-cp-set-row">
                  <input
                    type="text"
                    placeholder="http://127.0.0.1:11434"
                    value={llmCfg.endpoint || ''}
                    onChange={e => { const next = { ...llmCfg, endpoint: e.target.value }; setLlmCfg(next); saveLlmConfig(next); setTestStatus('') }}
                  />
                  <input
                    type="text"
                    placeholder="Model (default: llama3.2 / llava)"
                    value={llmCfg.model || ''}
                    onChange={e => { const next = { ...llmCfg, model: e.target.value }; setLlmCfg(next); saveLlmConfig(next); setTestStatus('') }}
                  />
                </div>
              )}
              <div className="fg-cp-set-foot">
                <button
                  type="button"
                  className="fg-cp-test-btn"
                  onClick={async () => {
                    setTestStatus('Testing…')
                    try {
                      const r = await post('agent/chat', {
                        message: 'Say OK in 2 words.',
                        provider: llmCfg.provider || 'auto',
                        api_key: llmCfg.apiKey || null,
                        model: llmCfg.model || null,
                        endpoint: llmCfg.endpoint || null,
                      })
                      const d = await r.json()
                      setTestStatus(d?.reply ? `Connected (${d.provider})` : 'Local mode active (no API key yet)')
                    } catch (err) {
                      setTestStatus(`Error: ${err.message}`)
                    }
                  }}
                >
                  Test Connection
                </button>
                <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer" className="fg-cp-key-link">
                  Get Free Gemini Key ↗
                </a>
              </div>
              {testStatus && <small className="fg-cp-test-out">{testStatus}</small>}
              <small>Gemini veya Ollama bağlandığında yapıştırılan görsellerdeki (Ctrl+V) soruları da çözebilir ve canlı uygulama araçlarını tetikleyebilir.</small>
            </div>
          )}

          <div className="fg-cp-feed" ref={scrollRef}>
            {messages.map(m => (
              <div key={m.id} className={`fg-cp-msg is-${m.role}`}>
                <div className="fg-cp-bubble">
                  {m.steps?.length > 0 && (
                    <div className="fg-cp-steps">
                      {m.steps.map((st, idx) => (
                        <span key={idx} className="fg-cp-step">
                          <CheckCircle2 size={11} />
                          <span>{st}</span>
                        </span>
                      ))}
                    </div>
                  )}

                  {m.text.split('\n').map((line, i) => (
                    <p key={i}>
                      {line.split(/(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g).map((part, j) => {
                        if (part.startsWith('**') && part.endsWith('**')) return <strong key={j}>{part.slice(2, -2)}</strong>
                        if (part.startsWith('*') && part.endsWith('*') && part.length > 2) return <em key={j}>{part.slice(1, -1)}</em>
                        if (part.startsWith('`') && part.endsWith('`')) return <code key={j}>{part.slice(1, -1)}</code>
                        return part
                      })}
                    </p>
                  ))}

                  {m.previewImg && (
                    <div className="fg-cp-preview">
                      <img src={m.previewImg} alt="Plot preview" />
                    </div>
                  )}

                  {m.copyBlock && (
                    <div className="fg-cp-codebox">
                      <div className="fg-cp-codehead">
                        <span>{m.copyBlock.title}</span>
                        <button type="button" onClick={() => copyBlock(m.id, m.copyBlock.content)}>
                          {copiedId === m.id ? <><Check size={12} /> Copied</> : <><Copy size={12} /> Copy</>}
                        </button>
                      </div>
                      <pre>{m.copyBlock.content}</pre>
                    </div>
                  )}

                  {m.actions?.length > 0 && (
                    <div className="fg-cp-actions">
                      {m.actions.map((a, idx) => (
                        <button key={idx} type="button" onClick={() => a.prompt ? handleSend(a.prompt) : a.run?.()}>
                          {a.label.startsWith('Geri Al') ? <RotateCcw size={11} /> : <Wand2 size={11} />}
                          <span>{a.label}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))}
            {busy && (
              <div className="fg-cp-msg is-assistant">
                <div className="fg-cp-bubble fg-cp-typing"><span /><span /><span /></div>
              </div>
            )}
          </div>

          {/* Pending Ctrl+V / Attached Image Preview Bar */}
          {pendingImg && (
            <div className="fg-cp-attach-bar">
              <img src={pendingImg.dataUrl} alt={pendingImg.name} />
              <div className="fg-cp-attach-meta">
                <strong><ImageIcon size={12} /> {pendingImg.name}</strong>
                <span>Sorunu yaz veya doğrudan Studio'ya gönder</span>
              </div>
              <button type="button" className="fg-cp-attach-rm" onClick={() => setPendingImg(null)} aria-label="Remove image">
                <X size={13} />
              </button>
            </div>
          )}

          <form className="fg-cp-composer" onSubmit={e => { e.preventDefault(); handleSend() }}>
            <input
              hidden
              ref={fileInputRef}
              type="file"
              accept=".png,.jpg,.jpeg,.bmp,.tif,.tiff,.pdf,.fgp,.dig,.csv,.tsv,.txt"
              onChange={e => { handleAttachFile(e.target.files?.[0]); e.target.value = '' }}
            />
            <button
              type="button"
              className="fg-cp-attach"
              title="Attach image, PDF, project or CSV (or paste image with Ctrl+V)"
              onClick={() => fileInputRef.current?.click()}
            >
              <Paperclip size={15} />
            </button>
            <button
              type="button"
              className={`fg-cp-attach fg-cp-mic${listening ? ' is-listening' : ''}`}
              title={listening ? 'Dinlemeyi durdur' : 'Sesli komut ver (Konuşarak sayısallaştır)'}
              aria-label={listening ? 'Stop voice input' : 'Start voice command'}
              onClick={toggleVoice}
            >
              {listening ? <MicOff size={15} /> : <Mic size={15} />}
            </button>
            <textarea
              ref={textRef}
              rows={1}
              placeholder={pendingImg ? 'Görselle ne yapalım? (Çöz / Studio\'da aç)' : 'Soru sor, grafik çizdir veya Ctrl+V…'}
              value={input}
              onChange={e => setInput(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  handleSend()
                } else if (e.key === 'ArrowUp' && !input && history.length) {
                  e.preventDefault()
                  const next = Math.min(history.length - 1, histIdx + 1)
                  setHistIdx(next)
                  setInput(history[next])
                } else if (e.key === 'ArrowDown' && histIdx >= 0) {
                  e.preventDefault()
                  const next = histIdx - 1
                  setHistIdx(next)
                  setInput(next >= 0 ? history[next] : '')
                }
              }}
            />
            <button type="submit" className="fg-cp-send" disabled={busy || (!input.trim() && !pendingImg)} aria-label="Send">
              <ArrowUp size={15} />
            </button>
          </form>

          {draggingFile && (
            <div className="fg-cp-drop-overlay">
              <Upload size={24} />
              <strong>Drop plot, PDF, project or CSV</strong>
            </div>
          )}
        </section>
      )}
    </div>
  )
}
