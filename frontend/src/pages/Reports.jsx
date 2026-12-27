import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  AlertTriangle, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, BookmarkPlus,
  BookOpen, Check, CheckCircle2, ChevronDown, Code2, Copy, Download, Eye,
  FileCode2, FileText, FolderOpen, Globe, GripVertical, Layers, ListOrdered,
  Maximize2, Minimize2, Palette, Pencil, Printer, Quote, RectangleHorizontal,
  RectangleVertical, RefreshCw, RotateCcw, Search, Sliders, Sparkles, Stamp,
  Trash2, Wand2, X, ZoomIn, ZoomOut,
} from 'lucide-react'
import { post, previewFile, projectSnapshot, request, restorePage } from './Projects'
import './reports.css'

const ALL_SECTIONS = [
  { key: 'overview', label: 'Project overview', desc: 'Dimensions, coordinate systems & summary metrics', tone: '#7c65c9' },
  { key: 'image', label: 'Original image', desc: 'High-resolution source plot snapshot', tone: '#3b82f6' },
  { key: 'calibration', label: 'Calibration details', desc: 'Axis scales, reference pixels & coordinate mapping', tone: '#10b981' },
  { key: 'methods', label: 'Extraction methods', desc: 'Color tolerance, thresholds & tracing settings', tone: '#f59e0b' },
  { key: 'smart', label: 'Smart recommendations', desc: 'Automated method ranking & diagnostics', tone: '#ec4899' },
  { key: 'graphs', label: 'Reconstructed graphs', desc: 'Publication-grade Matplotlib vector re-plots', tone: '#0ea5e9' },
  { key: 'stats', label: 'Descriptive statistics', desc: 'Min, mean, max & spread per digitized curve', tone: '#8b5cf6' },
  { key: 'analysis', label: 'Mathematical analysis', desc: 'Arc length, secant slope & signed area', tone: '#14b8a6' },
  { key: 'discovery', label: 'Mathematical Model Discovery', desc: 'Ranked symbolic/parametric curve fits & residuals', tone: '#6366f1' },
  { key: 'comparison', label: 'Comparative Curve Analysis', desc: 'Shared intervals, intersections & overlaps', tone: '#22c55e' },
  { key: 'data', label: 'Extracted data', desc: 'Calibrated X/Y numeric data tables', tone: '#0284c7' },
  { key: 'history', label: 'Processing history', desc: 'Ordered audit trail of curve operations', tone: '#d97706' },
  { key: 'limitations', label: 'Limitations', desc: 'Methodological notes & precision disclaimers', tone: '#e11d48' },
]

const SECTION_MAP = Object.fromEntries(ALL_SECTIONS.map(s => [s.key, s]))
const DEFAULT_ORDER = ALL_SECTIONS.map(s => s.key)
const CUSTOM_LAYOUTS_KEY = 'flowing.reportLayouts.v1'

const PRINT_THEMES = [
  { id: 'editorial', name: 'Editorial', desc: 'Color & curves' },
  { id: 'monochrome', name: 'Academic B&W', desc: 'Black & white' },
  { id: 'technical', name: 'Technical', desc: 'Navy & cyan' },
]

const RENDER_STEPS = [
  'Reading calibrated coordinates & curve geometry…',
  'Rendering high-DPI Matplotlib figures…',
  'Composing A4 print sheets with ReportLab…',
]

const defaultTitle = 'Untitled Report'

function loadCustomLayouts() {
  try {
    const raw = JSON.parse(localStorage.getItem(CUSTOM_LAYOUTS_KEY))
    return Array.isArray(raw) ? raw : []
  } catch { return [] }
}

function texEscape(s) {
  return String(s || '')
    .replace(/\\/g, '\\textbackslash{}')
    .replace(/([&%$#_{}])/g, '\\$1')
    .replace(/~/g, '\\textasciitilde{}')
    .replace(/\^/g, '\\textasciicircum{}')
}

function buildMarkdown(options, image, projectName) {
  const lines = [
    `# ${options.title.trim() || defaultTitle}`,
    '',
    options.author.trim() ? `*Author: ${options.author.trim()}*  ` : null,
    `*Source Project: ${projectName} · Generated ${new Date().toLocaleDateString()}*`,
    '',
    options.description.trim() ? `> ${options.description.trim()}\n` : null,
    '---',
    '',
  ].filter(v => v !== null)

  let num = 0
  for (const key of options.sections) {
    const info = SECTION_MAP[key]
    if (!info) continue
    num += 1
    lines.push(`## ${String(num).padStart(2, '0')}. ${info.label}`)
    lines.push('')
    if (key === 'overview') {
      const pageKeys = Object.keys(options.pages)
      const curveCount = pageKeys.reduce((s, pk) => s + (options.pages[pk]?.length || 0), 0)
      lines.push(`- **Image Dimensions:** ${image.width} × ${image.height} px`)
      lines.push(`- **Included Pages:** ${pageKeys.join(', ')}`)
      lines.push(`- **Selected Curves:** ${curveCount}`)
      lines.push(`- **Numeric Precision:** ${options.precision} significant digits`)
    } else if (key === 'calibration') {
      for (const pk of Object.keys(options.pages)) {
        const page = image.pages[pk]
        if (!page) continue
        lines.push(`### Page ${pk}`)
        for (const s of page.systems || []) {
          const u = options.units[s.id] || [s.xUnit || '', s.yUnit || '']
          lines.push(`- **${s.name}** (${s.mode}, X: ${s.sx}${u[0] ? ` [${u[0]}]` : ''}, Y: ${s.sy}${u[1] ? ` [${u[1]}]` : ''}) — ${s.points.length} reference points`)
        }
      }
    } else if (key === 'data') {
      for (const pk of Object.keys(options.pages)) {
        const page = image.pages[pk]
        const selIds = options.pages[pk] || []
        const curves = (page?.history?.current?.curves || []).filter(c => selIds.includes(c.id))
        for (const c of curves) {
          lines.push(`### ${c.name} (${c.points.length} points)`)
          lines.push('')
          lines.push('| # | Pixel X | Pixel Y |')
          lines.push('|---:|---:|---:|')
          const pts = options.full || c.points.length <= 10 ? c.points : [...c.points.slice(0, 5), ...c.points.slice(-5)]
          pts.forEach(([x, y], idx) => {
            lines.push(`| ${idx + 1} | ${Number(x).toPrecision(options.precision)} | ${Number(y).toPrecision(options.precision)} |`)
          })
          lines.push('')
        }
      }
    } else {
      lines.push(`*${info.desc} — included in full PDF render.*`)
    }
    lines.push('')
  }
  return lines.join('\n')
}

function buildLatex(options, image, projectName) {
  const body = []
  for (const key of options.sections) {
    const info = SECTION_MAP[key]
    if (!info) continue
    body.push(`\\section{${texEscape(info.label)}}`)
    if (key === 'overview') {
      const curveCount = Object.values(options.pages).reduce((s, arr) => s + arr.length, 0)
      body.push(`Digitized from \\texttt{${texEscape(projectName)}} (${image.width}$\\times$${image.height}\\,px, ${curveCount} selected curves, ${options.precision} significant digits).`)
    } else if (key === 'calibration') {
      body.push('\\begin{itemize}')
      for (const pk of Object.keys(options.pages)) {
        const page = image.pages[pk]
        for (const s of page?.systems || []) {
          const u = options.units[s.id] || [s.xUnit || '', s.yUnit || '']
          body.push(`  \\item \\textbf{${texEscape(s.name)}}: ${texEscape(s.mode)} (${texEscape(s.sx)} / ${texEscape(s.sy)}), units (${texEscape(u[0] || '—')}, ${texEscape(u[1] || '—')}), ${s.points.length} reference points.`)
        }
      }
      body.push('\\end{itemize}')
    } else if (key === 'data') {
      for (const pk of Object.keys(options.pages)) {
        const page = image.pages[pk]
        const selIds = options.pages[pk] || []
        const curves = (page?.history?.current?.curves || []).filter(c => selIds.includes(c.id))
        for (const c of curves) {
          body.push(`\\subsection*{${texEscape(c.name)} (${c.points.length} points)}`)
          body.push('\\begin{tabular}{rrr}\\toprule')
          body.push('Point & Pixel X & Pixel Y \\\\ \\midrule')
          const pts = options.full || c.points.length <= 10 ? c.points : [...c.points.slice(0, 5), ...c.points.slice(-5)]
          pts.forEach(([x, y], idx) => {
            body.push(`${idx + 1} & ${Number(x).toPrecision(options.precision)} & ${Number(y).toPrecision(options.precision)} \\\\`)
          })
          body.push('\\bottomrule\\end{tabular}\\par\\medskip')
        }
      }
    } else {
      body.push(`${texEscape(info.desc)}.`)
    }
    body.push('')
  }

  return [
    '\\documentclass[11pt,a4paper]{article}',
    '\\usepackage[margin=22mm]{geometry}',
    '\\usepackage{booktabs}',
    '\\usepackage{hyperref}',
    `\\title{${texEscape(options.title.trim() || defaultTitle)}}`,
    `\\author{${texEscape(options.author.trim() || 'Flowing Graphia')}}`,
    '\\date{\\today}',
    '\\begin{document}',
    '\\maketitle',
    options.description.trim() ? `\\begin{abstract}\n${texEscape(options.description.trim())}\n\\end{abstract}\n` : '',
    ...body,
    '\\end{document}',
  ].join('\n')
}

function buildBibtex(options, projectName) {
  const year = new Date().getFullYear()
  const keySlug = (options.title.trim() || projectName || 'report')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 28) || 'digitized_plot'
  const author = options.author.trim() || 'Flowing Graphia User'
  return [
    `@misc{${keySlug}_${year},`,
    `  title        = {${options.title.trim() || defaultTitle}},`,
    `  author       = {${author}},`,
    `  year         = {${year}},`,
    `  howpublished = {Digitized and compiled with Flowing Graphia},`,
    `  note         = {Source: ${projectName}; Precision: ${options.precision} significant digits}`,
    `}`,
  ].join('\n')
}

function htmlEscape(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function buildInteractiveHtml(options, image, projectName, telemetry, findings) {
  const accent = options.theme === 'monochrome' ? '#1b1f24' : options.theme === 'technical' ? '#0284c7' : '#584778'
  const rows = []
  for (const pk of Object.keys(options.pages)) {
    const page = image.pages[pk]
    const sel = options.pages[pk] || []
    for (const c of page?.history?.current?.curves || []) {
      if (!sel.includes(c.id)) continue
      const pts = options.full || c.points.length <= 20 ? c.points : [...c.points.slice(0, 10), ...c.points.slice(-10)]
      pts.forEach(([x, y], idx) => {
        rows.push([pk, c.name, idx + 1, Number(x).toPrecision(options.precision), Number(y).toPrecision(options.precision)])
      })
    }
  }
  const csvEscaped = JSON.stringify([['Page', 'Curve', 'Point', 'X', 'Y'], ...rows].map(r => r.join(',')).join('\n'))
  const tableRowsHtml = rows.slice(0, 400).map(r =>
    `<tr><td>${htmlEscape(r[0])}</td><td>${htmlEscape(r[1])}</td><td>${r[2]}</td><td>${r[3]}</td><td>${r[4]}</td></tr>`
  ).join('')

  const sectionsHtml = options.sections.map((key, idx) => {
    const info = SECTION_MAP[key]
    if (!info) return ''
    return `<section class="card"><h2><span>${String(idx + 1).padStart(2, '0')}</span> ${htmlEscape(info.label)}</h2><p class="muted">${htmlEscape(info.desc)}</p></section>`
  }).join('\n')

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${htmlEscape(options.title.trim() || defaultTitle)} — Flowing Graphia</title>
<style>
  :root{--bg:#f5f5f1;--card:#fff;--ink:#14161f;--muted:#5b6070;--border:#e2e1da;--accent:${accent}}
  body.dark{--bg:#0d1017;--card:#141824;--ink:#eef0f8;--muted:#96a0ba;--border:#252b3f}
  *{box-sizing:border-box} body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.55 system-ui,-apple-system,sans-serif;transition:background .2s,color .2s}
  .wrap{max-width:920px;margin:0 auto;padding:28px 20px 64px}
  header{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;flex-wrap:wrap;padding-bottom:18px;border-bottom:1px solid var(--border)}
  h1{margin:0;font:700 28px/1.15 Georgia,serif} .sub{color:var(--muted);margin-top:6px;font-size:13px}
  .tools{display:flex;gap:8px;flex-wrap:wrap}
  button{height:34px;padding:0 12px;border-radius:9px;border:1px solid var(--border);background:var(--card);color:var(--ink);font:600 12.5px/1 system-ui;cursor:pointer}
  button.primary{background:var(--accent);border-color:var(--accent);color:#fff}
  .metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;margin:18px 0}
  .metric{background:var(--card);border:1px solid var(--border);border-radius:12px;padding:12px 14px}
  .metric span{display:block;font-size:11px;text-transform:uppercase;color:var(--muted)} .metric strong{font:700 18px/1.2 ui-monospace,monospace}
  .card{background:var(--card);border:1px solid var(--border);border-radius:14px;padding:16px 18px;margin-top:14px}
  .card h2{margin:0 0 8px;font:600 16px/1.2 Georgia,serif;display:flex;align-items:center;gap:8px}
  .card h2 span{font:700 11px/1 ui-monospace,monospace;padding:3px 7px;border-radius:6px;background:color-mix(in srgb,var(--accent) 14%,transparent);color:var(--accent)}
  .findings ul{margin:6px 0 0;padding-left:18px} .findings li{margin:4px 0}
  .muted{color:var(--muted);margin:0}
  .search{width:100%;max-width:300px;height:34px;padding:0 10px;border-radius:8px;border:1px solid var(--border);background:var(--bg);color:var(--ink);margin-bottom:10px}
  table{width:100%;border-collapse:collapse;font:12.5px/1.4 ui-monospace,monospace}
  th,td{text-align:left;padding:7px 8px;border-bottom:1px solid var(--border)} th{font-family:system-ui;font-size:11.5px;color:var(--muted)}
  footer{margin-top:28px;font-size:12px;color:var(--muted);display:flex;justify-content:space-between}
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div>
      <h1>${htmlEscape(options.title.trim() || defaultTitle)}</h1>
      <div class="sub">${options.author ? htmlEscape(options.author) + ' · ' : ''}Source: ${htmlEscape(projectName)} · ${new Date().toLocaleDateString()}${options.watermark ? ' · DRAFT' : ''}</div>
      ${options.description ? `<p class="sub">${htmlEscape(options.description)}</p>` : ''}
    </div>
    <div class="tools">
      <button onclick="document.body.classList.toggle('dark')">Toggle Dark / Light</button>
      <button class="primary" onclick="downloadCsv()">Download CSV (${rows.length} rows)</button>
      <button onclick="window.print()">Print / Save PDF</button>
    </div>
  </header>
  <div class="metrics">
    <div class="metric"><span>Curves</span><strong>${telemetry.curveCount}</strong></div>
    <div class="metric"><span>Points</span><strong>${telemetry.pointCount}</strong></div>
    <div class="metric"><span>Calibration</span><strong>${telemetry.calibrated ? 'Calibrated' : 'Pixel'}</strong></div>
    <div class="metric"><span>Precision</span><strong>${options.precision} digits</strong></div>
  </div>
  ${options.keyFindings ? `<section class="card findings"><h2><span>★</span> Key Findings</h2><ul>${findings.map(f => `<li>${htmlEscape(f)}</li>`).join('')}</ul></section>` : ''}
  ${sectionsHtml}
  ${rows.length ? `<section class="card"><h2><span>∑</span> Interactive Data Table</h2><input class="search" placeholder="Filter by curve name or value…" oninput="filterRows(this.value)" /><div style="overflow:auto;max-height:360px"><table id="tbl"><thead><tr><th>Page</th><th>Curve</th><th>#</th><th>X</th><th>Y</th></tr></thead><tbody>${tableRowsHtml}</tbody></table></div></section>` : ''}
  <footer><span>Interactive Report · Flowing Graphia</span><span>Self-contained HTML (works offline)</span></footer>
</div>
<script>
const CSV_DATA = ${csvEscaped};
function downloadCsv(){const b=new Blob([CSV_DATA],{type:'text/csv'});const a=document.createElement('a');a.href=URL.createObjectURL(b);a.download='${htmlEscape((options.title.trim() || 'report').replace(/[^a-zA-Z0-9._-]+/g, '_'))}.csv';a.click()}
function filterRows(q){q=q.toLowerCase();document.querySelectorAll('#tbl tbody tr').forEach(tr=>{tr.style.display=tr.textContent.toLowerCase().includes(q)?'':'none'})}
</script>
</body>
</html>`
}

function downloadText(content, filename, mime) {
  const blob = new Blob([content], { type: mime })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

function loadPrefDefaults() {
  try {
    const raw = JSON.parse(localStorage.getItem('flowing.preferences') || '{}')
    return {
      theme: ['editorial', 'monochrome', 'technical'].includes(raw.reportTheme) ? raw.reportTheme : 'editorial',
      precision: Number.isInteger(raw.precision) && raw.precision >= 1 && raw.precision <= 17 ? raw.precision : 8,
    }
  } catch {
    return { theme: 'editorial', precision: 8 }
  }
}

function LiveBlueprintChart({ curves, theme }) {
  const valid = (curves || []).filter(c => c.points?.length >= 2)
  if (!valid.length) return <span className="rep-a4-muted">No multi-point curves selected</span>
  const xs = valid.flatMap(c => c.points.map(p => p[0]))
  const ys = valid.flatMap(c => c.points.map(p => p[1]))
  const x0 = Math.min(...xs), x1 = Math.max(...xs)
  const y0 = Math.min(...ys), y1 = Math.max(...ys)
  const dx = Math.max(1e-6, x1 - x0), dy = Math.max(1e-6, y1 - y0)
  const monoColors = ['#111315', '#4b5563', '#6b7280']
  const techColors = ['#0284c7', '#0f172a', '#0d9488']
  const w = 520, h = 190, pl = 38, pr = 16, pt = 14, pb = 26
  const pw = w - pl - pr, ph = h - pt - pb

  return (
    <div className="rep-a4-chart-wrap">
      <svg viewBox={`0 0 ${w} ${h}`} className="rep-a4-chart-svg" aria-label="Live reconstructed curve preview">
        {[0, 0.25, 0.5, 0.75, 1].map(f => (
          <line key={'h' + f} x1={pl} y1={pt + f * ph} x2={w - pr} y2={pt + f * ph} stroke="#e5e7eb" strokeWidth="1" />
        ))}
        {[0, 0.25, 0.5, 0.75, 1].map(f => (
          <line key={'v' + f} x1={pl + f * pw} y1={pt} x2={pl + f * pw} y2={h - pb} stroke="#e5e7eb" strokeWidth="1" />
        ))}
        <path d={`M${pl} ${pt}V${h - pb}H${w - pr}`} fill="none" stroke="#64748b" strokeWidth="1.2" />
        {valid.slice(0, 6).map((c, idx) => {
          const step = Math.max(1, Math.floor(c.points.length / 80))
          const pts = c.points.filter((_, i) => i % step === 0 || i === c.points.length - 1)
          const stroke = theme === 'monochrome'
            ? monoColors[idx % monoColors.length]
            : theme === 'technical'
              ? techColors[idx % techColors.length]
              : (c.color || '#584778')
          const d = pts.map(([x, y], i) => {
            const sx = pl + ((x - x0) / dx) * pw
            const sy = pt + ((y - y0) / dy) * ph
            return `${i === 0 ? 'M' : 'L'}${sx.toFixed(1)} ${sy.toFixed(1)}`
          }).join(' ')
          return <path key={c.id} d={d} fill="none" stroke={stroke} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        })}
      </svg>
    </div>
  )
}

function FloatingA4Art() {
  return (
    <div className="rep-float-scene" aria-hidden="true">
      <div className="rep-float-sheet back" />
      <div className="rep-float-sheet front">
        <div className="rf-top" />
        <div className="rf-title" />
        <div className="rf-sub" />
        <div className="rf-plot">
          <svg viewBox="0 0 180 86" fill="none">
            <path d="M12 72H168" stroke="currentColor" strokeOpacity="0.18" strokeWidth="1.2" />
            <path d="M16 10V76" stroke="currentColor" strokeOpacity="0.18" strokeWidth="1.2" />
            <path className="rf-curve" d="M18 64C46 64 56 18 92 22C122 25 132 54 164 16" stroke="var(--rep-accent)" strokeWidth="2.4" strokeLinecap="round" />
            <circle className="rf-dot d1" cx="56" cy="36" r="3.2" fill="#ffffff" stroke="var(--rep-accent)" strokeWidth="2" />
            <circle className="rf-dot d2" cx="92" cy="22" r="3.5" fill="var(--rep-accent)" />
            <circle className="rf-dot d3" cx="164" cy="16" r="3.2" fill="#ffffff" stroke="var(--rep-accent)" strokeWidth="2" />
          </svg>
        </div>
        <div className="rf-lines">
          <span /><span className="s2" /><span className="s3" />
        </div>
      </div>
    </div>
  )
}

function ReportStudio({ image, project, libraryItems, onSelectLibraryProject, onBackToHub, switchingProject }) {
  const name = project.record?.name || image.filename || 'Untitled project'
  const [sectionOrder, setSectionOrder] = useState(DEFAULT_ORDER)
  const [composerTab, setComposerTab] = useState('outline')
  const [deskMode, setDeskMode] = useState('blueprint')
  const [zoom, setZoom] = useState(100)
  const [focusDesk, setFocusDesk] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [codeModal, setCodeModal] = useState(null) // 'latex' | 'markdown' | 'bibtex' | null
  const [copiedCode, setCopiedCode] = useState(false)
  const [customLayouts, setCustomLayouts] = useState(loadCustomLayouts)
  const [layoutName, setLayoutName] = useState('')
  const [dragKey, setDragKey] = useState(null)
  const [dragOverKey, setDragOverKey] = useState(null)
  const [themeWave, setThemeWave] = useState(false)
  const [renderStep, setRenderStep] = useState(0)
  const [activeFilmKey, setActiveFilmKey] = useState('overview')
  const [toast, setToast] = useState('')

  const [options, setOptions] = useState(() => {
    const pref = loadPrefDefaults()
    return {
      title: project.record?.name?.trim() || defaultTitle,
      author: '',
      description: '',
      precision: image.pages[image.number]?.options?.precision || pref.precision,
      full: false,
      units: {},
      theme: pref.theme,
      orientation: 'portrait',
      watermark: false,
      keyFindings: true,
      sections: DEFAULT_ORDER.filter(key => !['discovery', 'comparison'].includes(key)),
      pages: { [image.number]: (image.pages[image.number]?.history?.current?.curves || []).map(c => c.id) },
    }
  })

  const prevImageRef = useRef(image)
  const sectionRefs = useRef({})
  useEffect(() => {
    if (prevImageRef.current === image) return
    prevImageRef.current = image
    const pref = loadPrefDefaults()
    setOptions({
      title: project.record?.name?.trim() || image.filename?.replace(/\.[^.]+$/, '') || defaultTitle,
      author: '',
      description: '',
      precision: image.pages[image.number]?.options?.precision || pref.precision,
      full: false,
      units: {},
      theme: pref.theme,
      orientation: 'portrait',
      watermark: false,
      keyFindings: true,
      sections: DEFAULT_ORDER.filter(key => !['discovery', 'comparison'].includes(key)),
      pages: { [image.number]: (image.pages[image.number]?.history?.current?.curves || []).map(c => c.id) },
    })
    setSectionOrder(DEFAULT_ORDER)
    setPdf(null)
    setDeskMode('blueprint')
  }, [image, project.record?.name])

  const [pdf, setPdf] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef(null)
  const pickerRef = useRef(null)
  const authorInputRef = useRef(null)
  const toastTimer = useRef(null)

  const url = pdf?.options === options && pdf.image === image && pdf.name === name ? pdf.url : null
  useEffect(() => () => { if (url) URL.revokeObjectURL(url) }, [url])
  useEffect(() => () => pending.current?.abort(), [image, name])
  useEffect(() => () => clearTimeout(toastTimer.current), [])

  // Step through staged PDF rendering messages while busy
  useEffect(() => {
    if (!busy) { setRenderStep(0); return }
    setRenderStep(0)
    const t1 = setTimeout(() => setRenderStep(1), 550)
    const t2 = setTimeout(() => setRenderStep(2), 1300)
    return () => { clearTimeout(t1); clearTimeout(t2) }
  }, [busy])

  useEffect(() => {
    if (!pickerOpen) return
    function onDown(e) {
      if (pickerRef.current && !pickerRef.current.contains(e.target)) setPickerOpen(false)
    }
    window.addEventListener('pointerdown', onDown)
    return () => window.removeEventListener('pointerdown', onDown)
  }, [pickerOpen])

  useEffect(() => {
    function onKey(e) {
      if (e.key === 'Escape') {
        if (codeModal) setCodeModal(null)
        else if (focusDesk) setFocusDesk(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [codeModal, focusDesk])

  function flash(msg) {
    setToast(msg)
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(''), 2600)
  }

  function update(patch) {
    pending.current?.abort()
    setBusy(false)
    setPdf(null)
    setError('')
    setOptions(old => ({ ...old, ...patch }))
  }

  function pickTheme(themeId) {
    if (themeId === options.theme) return
    update({ theme: themeId })
    setThemeWave(true)
    setTimeout(() => setThemeWave(false), 520)
  }

  function toggleSection(key) {
    const active = options.sections.includes(key)
    const nextSet = active ? options.sections.filter(k => k !== key) : [...options.sections, key]
    update({ sections: sectionOrder.filter(k => nextSet.includes(k)) })
  }

  function moveSection(key, dir) {
    const idx = sectionOrder.indexOf(key)
    const target = idx + dir
    if (idx < 0 || target < 0 || target >= sectionOrder.length) return
    const nextOrder = [...sectionOrder]
    ;[nextOrder[idx], nextOrder[target]] = [nextOrder[target], nextOrder[idx]]
    setSectionOrder(nextOrder)
    update({ sections: nextOrder.filter(k => options.sections.includes(k)) })
  }

  function dropSection(fromKey, toKey) {
    if (!fromKey || !toKey || fromKey === toKey) return
    const nextOrder = sectionOrder.filter(k => k !== fromKey)
    const toIdx = nextOrder.indexOf(toKey)
    if (toIdx === -1) return
    nextOrder.splice(toIdx, 0, fromKey)
    setSectionOrder(nextOrder)
    update({ sections: nextOrder.filter(k => options.sections.includes(k)) })
  }

  function saveCustomLayout() {
    const clean = layoutName.trim()
    if (!clean) return
    const entry = {
      name: clean,
      theme: options.theme,
      precision: options.precision,
      full: options.full,
      author: options.author,
      sectionOrder,
      sections: options.sections,
    }
    const next = [...customLayouts.filter(l => l.name.toLowerCase() !== clean.toLowerCase()), entry].slice(-8)
    setCustomLayouts(next)
    try { localStorage.setItem(CUSTOM_LAYOUTS_KEY, JSON.stringify(next)) } catch {}
    setLayoutName('')
    flash(`Saved layout “${clean}”`)
  }

  function applyCustomLayout(layout) {
    const order = Array.isArray(layout.sectionOrder) ? layout.sectionOrder : DEFAULT_ORDER
    setSectionOrder(order)
    update({
      theme: layout.theme || 'editorial',
      precision: layout.precision || 8,
      full: !!layout.full,
      author: layout.author ?? options.author,
      sections: order.filter(k => (layout.sections || []).includes(k)),
    })
    setThemeWave(true)
    setTimeout(() => setThemeWave(false), 520)
    flash(`Loaded layout “${layout.name}”`)
  }

  function deleteCustomLayout(layoutTitle) {
    const next = customLayouts.filter(l => l.name !== layoutTitle)
    setCustomLayouts(next)
    try { localStorage.setItem(CUSTOM_LAYOUTS_KEY, JSON.stringify(next)) } catch {}
  }

  function selectPage(key, curves) {
    const pages = { ...options.pages }
    if (pages[key]) delete pages[key]
    else pages[key] = curves.map(c => c.id)
    update({ pages })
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
      const disp = result.headers.get('Content-Disposition') || ''
      const filename = disp.includes("UTF-8''")
        ? decodeURIComponent(disp.split("UTF-8''")[1])
        : (config.title.trim() || 'report') + '.pdf'
      const blob = await result.blob()
      if (!controller.signal.aborted) {
        setPdf({ url: URL.createObjectURL(blob), filename, options: config, image, name })
        setDeskMode('pdf')
        flash('Live PDF ready for download')
      }
    } catch (e) {
      if (!controller.signal.aborted) setError(e.message)
    } finally {
      if (pending.current === controller) setBusy(false)
    }
  }

  const telemetry = useMemo(() => {
    const pageKeys = Object.keys(options.pages)
    let curveCount = 0
    let pointCount = 0
    let calibrated = false
    const selectedCurves = []
    for (const pk of pageKeys) {
      const page = image.pages[pk]
      if (!page) continue
      if (page.systems?.some(s => s.points?.length >= 2)) calibrated = true
      const selIds = options.pages[pk] || []
      for (const c of page.history?.current?.curves || []) {
        if (selIds.includes(c.id)) {
          curveCount += 1
          pointCount += c.points?.length || 0
          selectedCurves.push(c)
        }
      }
    }
    const estPages = Math.max(
      1,
      Math.ceil(
        0.7 +
        options.sections.length * 0.34 +
        (options.sections.includes('data') ? (options.full ? pointCount / 65 : curveCount * 0.3) : 0),
      ),
    )
    return { pageCount: pageKeys.length, curveCount, pointCount, calibrated, estPages, selectedCurves }
  }, [image, options])

  const valid = Boolean(
    options.title.trim() &&
    options.sections.length &&
    Object.keys(options.pages).length &&
    Number.isInteger(options.precision) &&
    options.precision >= 1 &&
    options.precision <= 17,
  )

  const safeSlug = (options.title.trim() || 'report').replace(/[^a-zA-Z0-9._-]+/g, '_')

  const keyFindings = useMemo(() => {
    const densest = telemetry.selectedCurves.reduce(
      (best, c) => (!best || (c.points?.length || 0) > (best.points?.length || 0) ? c : best),
      null,
    )
    return [
      `${telemetry.curveCount} curve${telemetry.curveCount === 1 ? '' : 's'} digitized with ${telemetry.pointCount.toLocaleString()} total points` +
        (densest ? ` — densest series: “${densest.name}” (${densest.points.length} pts).` : '.'),
      telemetry.calibrated
        ? 'Coordinate axes are calibrated and ready for physical units.'
        : 'Axes are not calibrated yet — pixel coordinates will be reported.',
      `Configured for ${options.sections.length} sections at ${options.precision} significant digits (${options.orientation === 'landscape' ? 'A4 Landscape' : 'A4 Portrait'}).`,
    ]
  }, [telemetry, options.sections.length, options.precision, options.orientation])

  const codePreviewText = useMemo(() => {
    if (!codeModal) return ''
    if (codeModal === 'latex') return buildLatex(options, image, name)
    if (codeModal === 'markdown') return buildMarkdown(options, image, name)
    if (codeModal === 'html') return buildInteractiveHtml(options, image, name, telemetry, keyFindings)
    return buildBibtex(options, name)
  }, [codeModal, options, image, name, telemetry, keyFindings])

  async function copyCodeToClipboard() {
    try {
      await navigator.clipboard.writeText(codePreviewText)
      setCopiedCode(true)
      setTimeout(() => setCopiedCode(false), 1800)
      flash(`Copied ${codeModal.toUpperCase()} to clipboard`)
    } catch {
      flash('Could not access clipboard')
    }
  }

  function downloadActiveCode() {
    if (codeModal === 'latex') downloadText(codePreviewText, `${safeSlug}.tex`, 'application/x-tex;charset=utf-8')
    else if (codeModal === 'markdown') downloadText(codePreviewText, `${safeSlug}.md`, 'text/markdown;charset=utf-8')
    else if (codeModal === 'html') downloadText(codePreviewText, `${safeSlug}_interactive.html`, 'text/html;charset=utf-8')
    else downloadText(codePreviewText, `${safeSlug}.bib`, 'application/x-bibtex;charset=utf-8')
    const ext = codeModal === 'latex' ? 'tex' : codeModal === 'markdown' ? 'md' : codeModal === 'html' ? 'html' : 'bib'
    flash(`Downloaded ${safeSlug}.${ext}`)
  }

  const precisionSample = (Math.PI * 10).toPrecision(Math.max(1, Math.min(17, options.precision)))

  return (
    <div className={`rep-studio${focusDesk ? ' is-focus-desk' : ''}`}>
      {/* Top Publishing Studio Bar */}
      <section className="rep-pub-bar" aria-label="Publishing controls">
        <div className="rep-pub-left">
          <button
            type="button"
            className="rep-btn rep-btn-sm"
            onClick={onBackToHub}
            title="Back to Reports start screen"
          >
            <ArrowLeft size={14} aria-hidden="true" />
            <span>Projects</span>
          </button>

          <div className="rep-picker-wrap" ref={pickerRef}>
            <button
              type="button"
              className={`rep-btn rep-picker-btn${pickerOpen ? ' is-active' : ''}`}
              disabled={switchingProject}
              onClick={() => setPickerOpen(o => !o)}
              title="Switch source project from Library"
            >
              <FolderOpen size={14} aria-hidden="true" />
              <span className="rep-picker-name">{switchingProject ? 'Loading…' : name}</span>
              <ChevronDown size={13} aria-hidden="true" />
            </button>
            {pickerOpen && (
              <div className="rep-picker-menu" role="menu">
                <div className="rep-picker-head">Switch from Project Library</div>
                {libraryItems.length === 0 ? (
                  <div className="rep-picker-empty">No saved projects in library</div>
                ) : (
                  libraryItems.map(item => (
                    <button
                      key={item.id}
                      type="button"
                      role="menuitem"
                      className={`rep-picker-item${item.id === project.record?.id ? ' is-current' : ''}`}
                      onClick={() => { setPickerOpen(false); onSelectLibraryProject(item.id) }}
                    >
                      <strong>{item.name}</strong>
                      <span>{item.curves ?? 0} curves · {item.points ?? 0} pts</span>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
        </div>

        <div className="rep-pub-right">
          <div className="rep-export-cluster" role="group" aria-label="Export source formats">
            <button
              type="button"
              className="rep-cluster-btn"
              disabled={!valid}
              title="Download self-contained Interactive HTML report"
              onClick={() => {
                downloadText(buildInteractiveHtml(options, image, name, telemetry, keyFindings), `${safeSlug}_interactive.html`, 'text/html;charset=utf-8')
                flash(`Downloaded ${safeSlug}_interactive.html`)
              }}
            >
              <Globe size={13} /><span>HTML</span>
            </button>
            <button
              type="button"
              className="rep-cluster-btn"
              disabled={!valid}
              title="Preview, copy or download LaTeX (.tex)"
              onClick={() => { setCopiedCode(false); setCodeModal('latex') }}
            >
              <FileCode2 size={13} /><span>LaTeX</span>
            </button>
            <button
              type="button"
              className="rep-cluster-btn"
              disabled={!valid}
              title="Preview, copy or download Markdown (.md)"
              onClick={() => { setCopiedCode(false); setCodeModal('markdown') }}
            >
              <FileText size={13} /><span>MD</span>
            </button>
            <button
              type="button"
              className="rep-cluster-btn"
              disabled={!valid}
              title="Generate BibTeX citation (@misc) for Overleaf"
              onClick={() => { setCopiedCode(false); setCodeModal('bibtex') }}
            >
              <Quote size={12} /><span>BibTeX</span>
            </button>
          </div>
          <button
            type="button"
            className="rep-btn rep-btn-primary rep-btn-sheen"
            disabled={busy || !valid}
            onClick={() => generate()}
          >
            <Printer size={14} />
            <span>{busy ? 'Rendering PDF…' : url ? 'Refresh PDF' : 'Generate PDF'}</span>
          </button>
          {url && (
            <a className="rep-btn rep-btn-success" download={pdf.filename} href={url}>
              <Download size={14} /><span>Download PDF</span>
            </a>
          )}
        </div>
      </section>

      {/* Pre-Flight Quality Check Strip */}
      <div className="rep-preflight" role="status" aria-label="Pre-flight report check">
        <span className={`rep-pf-pill ${telemetry.calibrated ? 'is-ok' : 'is-warn'}`}>
          {telemetry.calibrated ? <CheckCircle2 size={12} /> : <AlertTriangle size={12} />}
          {telemetry.calibrated ? 'Axes calibrated' : 'Axes uncalibrated'}
        </span>
        <span className={`rep-pf-pill ${telemetry.curveCount > 0 ? 'is-ok' : 'is-warn'}`}>
          {telemetry.curveCount > 0 ? <CheckCircle2 size={12} /> : <AlertTriangle size={12} />}
          {telemetry.curveCount} curves · {telemetry.pointCount} pts
        </span>
        <span className={`rep-pf-pill ${options.sections.length > 0 ? 'is-ok' : 'is-warn'}`}>
          {options.sections.length > 0 ? <CheckCircle2 size={12} /> : <AlertTriangle size={12} />}
          {options.sections.length} sections
        </span>
        {!options.author.trim() && (
          <button
            type="button"
            className="rep-pf-pill is-hint"
            onClick={() => {
              setComposerTab('meta')
              setTimeout(() => authorInputRef.current?.focus(), 60)
            }}
          >
            <Pencil size={11} /> Add author (optional)
          </button>
        )}
      </div>

      {error && <p className="rep-alert" role="alert">{error}</p>}

      {/* Two-Column Print Studio Workspace */}
      <div className="rep-workspace">
        {!focusDesk && (
          <aside className="rep-composer" aria-label="Report composer">
            <div className="rep-composer-tabs" role="tablist">
              <button type="button" role="tab" aria-selected={composerTab === 'outline'} className={`rep-ctab${composerTab === 'outline' ? ' is-active' : ''}`} onClick={() => setComposerTab('outline')}>
                <ListOrdered size={14} /><span>Outline</span>
              </button>
              <button type="button" role="tab" aria-selected={composerTab === 'meta'} className={`rep-ctab${composerTab === 'meta' ? ' is-active' : ''}`} onClick={() => setComposerTab('meta')}>
                <Sliders size={14} /><span>Details</span>
              </button>
              <button type="button" role="tab" aria-selected={composerTab === 'curves'} className={`rep-ctab${composerTab === 'curves' ? ' is-active' : ''}`} onClick={() => setComposerTab('curves')}>
                <Layers size={14} /><span>Curves</span>
              </button>
            </div>

            <div className="rep-composer-body">
              {composerTab === 'outline' && (
                <>
                  <div className="rep-block">
                    <div className="rep-block-head">
                      <span className="rep-block-title"><Palette size={13} /> PDF Page Style</span>
                    </div>
                    <div className="rep-theme-grid" role="radiogroup" aria-label="PDF page style">
                      {PRINT_THEMES.map(pt => {
                        const active = options.theme === pt.id
                        return (
                          <button
                            key={pt.id}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            className={`rep-theme-card is-${pt.id}${active ? ' is-active' : ''}`}
                            onClick={() => pickTheme(pt.id)}
                          >
                            {active && <span className="rep-theme-check" aria-hidden="true"><Check size={11} /></span>}
                            <div className={`rep-mini-sheet mini-${pt.id}`} aria-hidden="true">
                              <span className="ms-top" />
                              <span className="ms-title" />
                              <span className="ms-line" />
                              <span className="ms-line short" />
                              <span className="ms-box" />
                            </div>
                            <strong>{pt.name}</strong>
                            <small>{pt.desc}</small>
                          </button>
                        )
                      })}
                    </div>
                  </div>

                  <div className="rep-block">
                    <div className="rep-block-head">
                      <span className="rep-block-title">Sections ({options.sections.length}/{ALL_SECTIONS.length})</span>
                      <div className="rep-mini-actions">
                        <button type="button" className="rep-mini-btn" onClick={() => update({ sections: [...sectionOrder] })}>All</button>
                        <button type="button" className="rep-mini-btn" onClick={() => update({ sections: [] })}>None</button>
                        <button type="button" className="rep-mini-btn" title="Reset section order" onClick={() => { setSectionOrder(DEFAULT_ORDER); update({ sections: DEFAULT_ORDER.filter(k => options.sections.includes(k)) }) }}>
                          <RotateCcw size={11} />
                        </button>
                      </div>
                    </div>
                    <div className="rep-outline-list">
                      {sectionOrder.map((key, idx) => {
                        const info = SECTION_MAP[key]
                        const checked = options.sections.includes(key)
                        const activeIdx = checked ? options.sections.indexOf(key) + 1 : null
                        return (
                          <div
                            key={key}
                            draggable
                            onDragStart={() => setDragKey(key)}
                            onDragEnd={() => { setDragKey(null); setDragOverKey(null) }}
                            onDragOver={e => { e.preventDefault(); if (dragOverKey !== key) setDragOverKey(key) }}
                            onDrop={e => { e.preventDefault(); dropSection(dragKey, key); setDragKey(null); setDragOverKey(null) }}
                            className={`rep-outline-row${checked ? ' is-checked' : ''}${dragKey === key ? ' is-dragging' : ''}${dragOverKey === key && dragKey !== key ? ' is-drag-over' : ''}`}
                          >
                            <span className="rep-drag-grip" title="Drag to reorder" aria-hidden="true">
                              <GripVertical size={13} />
                            </span>
                            <label className="rep-outline-check">
                              <input type="checkbox" checked={checked} onChange={() => toggleSection(key)} />
                              <span className="rep-outline-num" style={checked ? { '--sec-tone': info.tone } : undefined}>
                                {activeIdx ? String(activeIdx).padStart(2, '0') : '—'}
                              </span>
                              <span className="rep-outline-text">
                                <strong>{info.label}</strong>
                                <small>{info.desc}</small>
                              </span>
                            </label>
                            <div className="rep-order-btns">
                              <button type="button" disabled={idx === 0} title="Move section up" aria-label={`Move ${info.label} up`} onClick={() => moveSection(key, -1)}>
                                <ArrowUp size={12} />
                              </button>
                              <button type="button" disabled={idx === sectionOrder.length - 1} title="Move section down" aria-label={`Move ${info.label} down`} onClick={() => moveSection(key, 1)}>
                                <ArrowDown size={12} />
                              </button>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                </>
              )}

              {composerTab === 'meta' && (
                <>
                  <div className="rep-block">
                    <label className="rep-field">
                      <span>Report Title</span>
                      <input
                        type="text"
                        maxLength={160}
                        value={options.title}
                        onChange={e => update({ title: e.target.value })}
                      />
                    </label>
                    <label className="rep-field">
                      <span>Author / Lab Group</span>
                      <input
                        ref={authorInputRef}
                        type="text"
                        placeholder="e.g. Dr. A. Yılmaz — Photonics Lab"
                        maxLength={120}
                        value={options.author}
                        onChange={e => update({ author: e.target.value })}
                      />
                    </label>
                    <label className="rep-field">
                      <span>Abstract / Description</span>
                      <textarea
                        rows={4}
                        placeholder="Optional experimental summary printed on page 1…"
                        maxLength={1600}
                        value={options.description}
                        onChange={e => update({ description: e.target.value })}
                      />
                    </label>
                    <div className="rep-precision-box">
                      <div className="rep-precision-head">
                        <span>Significant Digits ({options.precision})</span>
                        <code className="rep-precision-sample" title="Live number formatting preview">e.g. {precisionSample}</code>
                      </div>
                      <input
                        type="range"
                        min={1}
                        max={17}
                        value={options.precision}
                        onChange={e => update({ precision: Number(e.target.value) })}
                      />
                    </div>
                    <label className="rep-field">
                      <span>Data Tables</span>
                      <select value={options.full ? 'full' : 'compact'} onChange={e => update({ full: e.target.value === 'full' })}>
                        <option value="compact">Compact (first &amp; last 5 rows)</option>
                        <option value="full">Full numeric tables</option>
                      </select>
                    </label>
                    <label className="rep-toggle-row">
                      <input type="checkbox" checked={options.keyFindings} onChange={e => update({ keyFindings: e.target.checked })} />
                      <span>
                        <strong>Auto Key Findings</strong>
                        <small>Include automatic scientific summary box on page 1</small>
                      </span>
                    </label>
                    <label className="rep-toggle-row">
                      <input type="checkbox" checked={options.watermark} onChange={e => update({ watermark: e.target.checked })} />
                      <span>
                        <strong>DRAFT Watermark</strong>
                        <small>Stamp subtle diagonal DRAFT mark across pages</small>
                      </span>
                    </label>
                  </div>

                  {/* Save My Custom Report Layout */}
                  <div className="rep-block rep-saved-layouts">
                    <div className="rep-block-head">
                      <span className="rep-block-title"><BookmarkPlus size={13} /> Saved Layouts</span>
                    </div>
                    <form className="rep-layout-form" onSubmit={e => { e.preventDefault(); saveCustomLayout() }}>
                      <input
                        type="text"
                        placeholder="Save current setup (e.g. Thesis)…"
                        maxLength={32}
                        value={layoutName}
                        onChange={e => setLayoutName(e.target.value)}
                      />
                      <button type="submit" className="rep-btn rep-btn-sm" disabled={!layoutName.trim()}>Save</button>
                    </form>
                    {customLayouts.length > 0 && (
                      <div className="rep-layout-chips">
                        {customLayouts.map(l => (
                          <div key={l.name} className="rep-layout-chip">
                            <button type="button" className="rep-layout-apply" onClick={() => applyCustomLayout(l)}>
                              <strong>{l.name}</strong>
                              <span>{l.sections?.length || 0} sec · {l.theme}</span>
                            </button>
                            <button type="button" className="rep-layout-del" aria-label={`Delete ${l.name}`} onClick={() => deleteCustomLayout(l.name)}>
                              <Trash2 size={11} />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}

              {composerTab === 'curves' && (
                <div className="rep-block">
                  {Object.entries(image.pages).map(([key, page]) => {
                    const curves = page.history?.current?.curves || []
                    const selected = options.pages[key]
                    return (
                      <div key={key} className="rep-page-box">
                        <label className="rep-page-head">
                          <input type="checkbox" checked={!!selected} onChange={() => selectPage(key, curves)} />
                          <strong>Page {key}</strong>
                          <span>{curves.length} curves · {page.systems.length} systems</span>
                        </label>
                        {selected && (
                          <div className="rep-curve-list">
                            {curves.map(curve => (
                              <label key={curve.id} className="rep-curve-check">
                                <input
                                  type="checkbox"
                                  checked={selected.includes(curve.id)}
                                  onChange={() => update({
                                    pages: {
                                      ...options.pages,
                                      [key]: selected.includes(curve.id)
                                        ? selected.filter(x => x !== curve.id)
                                        : [...selected, curve.id],
                                    },
                                  })}
                                />
                                <span className="rep-curve-dot" style={{ background: curve.color || 'var(--rep-accent)' }} />
                                <span className="rep-curve-name">{curve.name}</span>
                                <small>{curve.points.length} pts</small>
                              </label>
                            ))}
                            {page.systems.map(s => (
                              <div key={s.id} className="rep-unit-box">
                                <div className="rep-unit-title">{s.name} ({s.mode})</div>
                                <div className="rep-unit-inputs">
                                  {(s.mode === 'polar' ? ['Radius'] : ['X', 'Y']).map((axis, i) => {
                                    if (['date', 'dms'].includes(i ? s.sy : s.sx)) return null
                                    const units = options.units[s.id] || [s.xUnit || '', s.yUnit || '']
                                    return (
                                      <label key={axis}>
                                        <span>{axis} unit</span>
                                        <input
                                          placeholder="Optional"
                                          maxLength={28}
                                          value={units[i]}
                                          onChange={e => update({
                                            units: {
                                              ...options.units,
                                              [s.id]: units.map((u, j) => (i === j ? e.target.value : u)),
                                            },
                                          })}
                                        />
                                      </label>
                                    )
                                  })}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </aside>
        )}

        {/* Right Live A4 Paper Desk */}
        <section className="rep-desk" aria-label="Live A4 print desk">
          <div className="rep-desk-bar">
            <div className="rep-desk-toggle" role="tablist">
              <button type="button" role="tab" aria-selected={deskMode === 'blueprint'} className={`rep-dtab${deskMode === 'blueprint' ? ' is-active' : ''}`} onClick={() => setDeskMode('blueprint')}>
                <Eye size={13} /><span>Live Blueprint</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={deskMode === 'pdf'}
                className={`rep-dtab${deskMode === 'pdf' ? ' is-active' : ''}`}
                onClick={() => { if (url) setDeskMode('pdf'); else if (valid) generate() }}
              >
                <BookOpen size={13} /><span>Rendered PDF</span>
                {url && <span className="rep-ready-dot" />}
              </button>
            </div>

            <div className="rep-desk-right-tools">
              <span className="rep-desk-telemetry">
                ~{telemetry.estPages}p · {options.sections.length} sec
              </span>
              <div className="rep-zoom-group" role="group" aria-label="Page orientation">
                <button
                  type="button"
                  className={options.orientation === 'portrait' ? 'is-active' : undefined}
                  title="A4 Portrait"
                  onClick={() => update({ orientation: 'portrait' })}
                >
                  <RectangleVertical size={13} />
                </button>
                <button
                  type="button"
                  className={options.orientation === 'landscape' ? 'is-active' : undefined}
                  title="A4 Landscape (wide plots)"
                  onClick={() => update({ orientation: 'landscape' })}
                >
                  <RectangleHorizontal size={13} />
                </button>
              </div>
              <button
                type="button"
                className={`rep-btn rep-btn-sm${options.watermark ? ' is-active' : ''}`}
                title="Toggle DRAFT watermark"
                onClick={() => update({ watermark: !options.watermark })}
              >
                <Stamp size={13} /><span>DRAFT</span>
              </button>
              {deskMode === 'blueprint' && (
                <div className="rep-zoom-group" role="group" aria-label="Paper zoom">
                  <button type="button" title="Zoom out" disabled={zoom <= 80} onClick={() => setZoom(z => Math.max(80, z - 10))}>
                    <ZoomOut size={13} />
                  </button>
                  <button type="button" className="rep-zoom-val" title="Reset zoom" onClick={() => setZoom(100)}>
                    {zoom}%
                  </button>
                  <button type="button" title="Zoom in" disabled={zoom >= 120} onClick={() => setZoom(z => Math.min(120, z + 10))}>
                    <ZoomIn size={13} />
                  </button>
                </div>
              )}
              <button
                type="button"
                className={`rep-btn rep-btn-sm${focusDesk ? ' is-active' : ''}`}
                title={focusDesk ? 'Exit focus mode (Esc)' : 'Expand A4 desk to full width'}
                onClick={() => setFocusDesk(f => !f)}
              >
                {focusDesk ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
              </button>
            </div>
          </div>

          <div className="rep-desk-stage">
            {deskMode === 'pdf' && url ? (
              <div className="rep-pdf-frame">
                <iframe title="Rendered PDF preview" src={url} />
              </div>
            ) : (
              <div
                className={`rep-a4-sheet theme-${options.theme}${options.orientation === 'landscape' ? ' is-landscape' : ''}${telemetry.estPages > 1 ? ' is-stacked' : ''}${themeWave ? ' is-theme-wave' : ''}`}
                style={{ '--paper-scale': zoom / 100 }}
              >
                {options.watermark && <span className="rep-a4-watermark" aria-hidden="true">DRAFT</span>}
                {/* Printer Crop Marks */}
                <span className="rep-crop tl" aria-hidden="true" />
                <span className="rep-crop tr" aria-hidden="true" />
                <span className="rep-crop bl" aria-hidden="true" />
                <span className="rep-crop br" aria-hidden="true" />

                <div className="rep-a4-header">
                  <div>
                    <span className="rep-a4-brand">Flowing <em>Graphia</em></span>
                    <span className="rep-a4-sub">
                      {options.theme === 'monochrome'
                        ? 'Academic Digitization Report'
                        : options.theme === 'technical'
                          ? 'TECHNICAL SPECIFICATION & DATA REPORT'
                          : 'From curves to clarity.'}
                    </span>
                  </div>
                  <span className="rep-a4-date">{new Date().toLocaleDateString()}</span>
                </div>

                <div className="rep-a4-title-wrap">
                  <input
                    className="rep-a4-title-input"
                    value={options.title}
                    maxLength={160}
                    aria-label="Edit report title on paper"
                    placeholder="Click to enter report title…"
                    onChange={e => update({ title: e.target.value })}
                  />
                  <Pencil size={13} className="rep-a4-edit-hint" aria-hidden="true" />
                </div>

                <input
                  className="rep-a4-inline-author"
                  value={options.author}
                  maxLength={120}
                  aria-label="Edit author on paper"
                  placeholder="Click to add author or lab name…"
                  onChange={e => update({ author: e.target.value })}
                />
                <textarea
                  className="rep-a4-inline-desc"
                  rows={options.description ? 2 : 1}
                  value={options.description}
                  maxLength={1600}
                  aria-label="Edit abstract on paper"
                  placeholder="Click to add optional report abstract…"
                  onChange={e => update({ description: e.target.value })}
                />

                {options.keyFindings && (
                  <div className="rep-a4-findings">
                    <strong>Key Findings</strong>
                    <ul>
                      {keyFindings.map((line, idx) => <li key={idx}>{line}</li>)}
                    </ul>
                  </div>
                )}

                <div className="rep-a4-sections">
                  {options.sections.length === 0 ? (
                    <div className="rep-a4-empty">Select at least one section from the Outline panel on the left.</div>
                  ) : (
                    options.sections.map((key, i) => {
                      const info = SECTION_MAP[key]
                      return (
                        <div className="rep-a4-sec" key={key} ref={el => { sectionRefs.current[key] = el }} style={{ '--sec-tone': info.tone }}>
                          <div className="rep-a4-sec-head">
                            <span className="rep-a4-sec-num">{String(i + 1).padStart(2, '0')}</span>
                            <h3>{info.label}</h3>
                          </div>
                          {key === 'overview' && (
                            <div className="rep-a4-metrics">
                              <div><span>Source</span><strong>{image.width}×{image.height} px</strong></div>
                              <div><span>Curves</span><strong>{telemetry.curveCount}</strong></div>
                              <div><span>Data Points</span><strong>{telemetry.pointCount}</strong></div>
                              <div><span>Precision</span><strong>{options.precision} digits</strong></div>
                            </div>
                          )}
                          {key === 'image' && image.url && (
                            <div className="rep-a4-img-wrap">
                              <img src={image.url} alt="Source graph preview" />
                            </div>
                          )}
                          {key === 'graphs' && (
                            <>
                              <LiveBlueprintChart curves={telemetry.selectedCurves} theme={options.theme} />
                              <div className="rep-a4-curve-chips">
                                {telemetry.selectedCurves.map(c => (
                                  <span key={c.id} className="rep-a4-chip">
                                    <span style={{ background: c.color || '#4c3b99' }} />
                                    {c.name} ({c.points.length} pts)
                                  </span>
                                ))}
                              </div>
                            </>
                          )}
                          {key === 'stats' && telemetry.selectedCurves.length > 0 && (
                            <div className="rep-a4-stats-table">
                              {telemetry.selectedCurves.slice(0, 4).map(c => {
                                const ys = c.points.map(p => p[1])
                                const minY = ys.length ? Math.min(...ys).toPrecision(Math.min(5, options.precision)) : '—'
                                const maxY = ys.length ? Math.max(...ys).toPrecision(Math.min(5, options.precision)) : '—'
                                const meanY = ys.length ? (ys.reduce((a, b) => a + b, 0) / ys.length).toPrecision(Math.min(5, options.precision)) : '—'
                                return (
                                  <div className="rep-a4-stat-row" key={c.id}>
                                    <span className="rep-a4-stat-name"><i style={{ background: c.color || '#4c3b99' }} />{c.name}</span>
                                    <span>min {minY}</span>
                                    <span>mean {meanY}</span>
                                    <span>max {maxY}</span>
                                  </div>
                                )
                              })}
                            </div>
                          )}
                          {!['overview', 'image', 'graphs', 'stats'].includes(key) && (
                            <p className="rep-a4-muted">{info.desc}</p>
                          )}
                        </div>
                      )
                    })
                  )}
                </div>

                <div className="rep-a4-footer">
                  <span>Flowing Graphia · {PRINT_THEMES.find(t => t.id === options.theme)?.name}</span>
                  <span>Page 1 of ~{telemetry.estPages}</span>
                </div>

                {busy && (
                  <div className="rep-a4-rendering" role="status">
                    <RefreshCw size={24} className="rep-spin" />
                    <strong>Rendering A4 PDF…</strong>
                    <div className="rep-render-steps">
                      {RENDER_STEPS.map((label, idx) => (
                        <div key={idx} className={`rep-rstep${idx < renderStep ? ' is-done' : idx === renderStep ? ' is-active' : ''}`}>
                          <span>{idx < renderStep ? '✓' : idx + 1}</span>
                          <em>{label}</em>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Right Linear/Notion-Style Section TOC Rail */}
            {deskMode === 'blueprint' && options.sections.length > 0 && (
              <nav className="rep-filmstrip" aria-label="Jump to report section">
                <div className="rep-film-label">On this page</div>
                <div className="rep-film-track">
                  {options.sections.map((key, idx) => {
                    const isCurrent = activeFilmKey === key || (!options.sections.includes(activeFilmKey) && idx === 0)
                    return (
                      <button
                        key={key}
                        type="button"
                        style={{ '--sec-tone': SECTION_MAP[key]?.tone }}
                        className={`rep-film-card${isCurrent ? ' is-current' : ''}`}
                        title={SECTION_MAP[key]?.label}
                        onClick={() => {
                          setActiveFilmKey(key)
                          sectionRefs.current[key]?.scrollIntoView({ behavior: 'smooth', block: 'center' })
                        }}
                      >
                        <i className="rep-film-dot" aria-hidden="true" />
                        <span>{String(idx + 1).padStart(2, '0')}</span>
                        <strong>{SECTION_MAP[key]?.label}</strong>
                      </button>
                    )
                  })}
                </div>
              </nav>
            )}
          </div>
        </section>
      </div>

      {/* LaTeX / Markdown / BibTeX Live Code Preview Modal */}
      {codeModal && (
        <div className="rep-modal-backdrop" onClick={() => setCodeModal(null)}>
          <div className="rep-code-modal" role="dialog" aria-modal="true" aria-label="Export academic source" onClick={e => e.stopPropagation()}>
            <div className="rep-code-head">
              <div className="rep-code-tabs" role="tablist">
                <button type="button" role="tab" aria-selected={codeModal === 'latex'} className={`rep-ctab-sm${codeModal === 'latex' ? ' is-active' : ''}`} onClick={() => { setCopiedCode(false); setCodeModal('latex') }}>
                  <FileCode2 size={13} /> LaTeX (.tex)
                </button>
                <button type="button" role="tab" aria-selected={codeModal === 'markdown'} className={`rep-ctab-sm${codeModal === 'markdown' ? ' is-active' : ''}`} onClick={() => { setCopiedCode(false); setCodeModal('markdown') }}>
                  <FileText size={13} /> Markdown (.md)
                </button>
                <button type="button" role="tab" aria-selected={codeModal === 'bibtex'} className={`rep-ctab-sm${codeModal === 'bibtex' ? ' is-active' : ''}`} onClick={() => { setCopiedCode(false); setCodeModal('bibtex') }}>
                  <Quote size={13} /> BibTeX (.bib)
                </button>
                <button type="button" role="tab" aria-selected={codeModal === 'html'} className={`rep-ctab-sm${codeModal === 'html' ? ' is-active' : ''}`} onClick={() => { setCopiedCode(false); setCodeModal('html') }}>
                  <Globe size={13} /> Interactive HTML
                </button>
              </div>
              <button type="button" className="rep-btn rep-btn-sm" aria-label="Close" onClick={() => setCodeModal(null)}>
                <X size={15} />
              </button>
            </div>
            <pre className="rep-code-pre"><code>{codePreviewText}</code></pre>
            <div className="rep-code-foot">
              <span className="rep-code-hint"><Code2 size={13} /> Ready to paste into Overleaf, Notion or GitHub</span>
              <div className="rep-code-actions">
                <button type="button" className="rep-btn rep-btn-sm" onClick={downloadActiveCode}>
                  <Download size={13} /><span>Download</span>
                </button>
                <button type="button" className="rep-btn rep-btn-sm rep-btn-primary rep-btn-sheen" onClick={copyCodeToClipboard}>
                  {copiedCode ? <Check size={13} /> : <Copy size={13} />}
                  <span>{copiedCode ? 'Copied!' : 'Copy Code'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className="rep-toast" role="status" aria-live="polite">
          <CheckCircle2 size={15} />
          <span>{toast}</span>
        </div>
      )}
    </div>
  )
}

export default function Reports({ image, setImage, project }) {
  const [searchParams, setSearchParams] = useSearchParams()
  const [libraryItems, setLibraryItems] = useState([])
  const [hubQuery, setHubQuery] = useState('')
  const [hubFilter, setHubFilter] = useState('all')
  const [hubSort, setHubSort] = useState('recent')
  const [switching, setSwitching] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [showHub, setShowHub] = useState(!image && !searchParams.get('project'))

  useEffect(() => {
    request('projects')
      .then(r => r.json())
      .then(list => setLibraryItems(Array.isArray(list) ? list : []))
      .catch(() => {})
  }, [])

  // Auto-open project passed via /reports?project=<id> from Library
  useEffect(() => {
    const targetId = searchParams.get('project')
    if (!targetId) return
    setSearchParams({}, { replace: true })
    if (project.record?.id === targetId && image) {
      setShowHub(false)
      return
    }
    loadProjectHere(targetId)
  }, [searchParams])

  async function loadProjectHere(id) {
    if (!setImage || switching) return
    setSwitching(true)
    setLoadError('')
    try {
      const data = await (await request('projects/' + id)).json()
      const bytes = Uint8Array.from(atob(data.source), c => c.charCodeAt(0))
      const source = new File([bytes], data.filename)
      const pages = Object.fromEntries(
        Object.entries(data.pages).map(([num, page]) => [num, restorePage(page)]),
      )
      const restored = { ...await previewFile(source, data.number), pages }
      setImage(restored)
      project.setRecord({ id, name: data.name })
      setShowHub(false)
    } catch (e) {
      setLoadError(e.message)
    } finally {
      setSwitching(false)
    }
  }

  const hubCounts = useMemo(() => {
    const ready = libraryItems.filter(it => (it.points || 0) > 0).length
    const multi = libraryItems.filter(it => (it.curves || 0) >= 2).length
    return { all: libraryItems.length, ready, multi, empty: libraryItems.length - ready }
  }, [libraryItems])

  const filteredHub = useMemo(() => {
    const q = hubQuery.trim().toLowerCase()
    return libraryItems
      .filter(it => {
        if (hubFilter === 'ready' && (it.points || 0) <= 0) return false
        if (hubFilter === 'multi' && (it.curves || 0) < 2) return false
        if (hubFilter === 'empty' && (it.points || 0) > 0) return false
        if (q && !it.name.toLowerCase().includes(q) && !it.filename.toLowerCase().includes(q)) return false
        return true
      })
      .sort((a, b) => {
        if (hubSort === 'points') return (b.points || 0) - (a.points || 0)
        if (hubSort === 'curves') return (b.curves || 0) - (a.curves || 0)
        if (hubSort === 'name') return a.name.localeCompare(b.name)
        return (b.modified || 0) - (a.modified || 0)
      })
  }, [libraryItems, hubQuery, hubFilter, hubSort])

  return (
    <main className="reports-page">
      {image && !showHub ? (
        <ReportStudio
          image={image}
          project={project}
          libraryItems={libraryItems}
          onSelectLibraryProject={loadProjectHere}
          onBackToHub={() => setShowHub(true)}
          switchingProject={switching}
        />
      ) : (
        <section className="rep-empty-studio" aria-label="Choose a project for reporting">
          <div className="rep-empty-hero">
            <div className="rep-empty-copy">
              <span className="rep-empty-kicker"><Sparkles size={13} /> Publication Print Studio</span>
              <h1>Generate Publication-Ready Scientific Reports</h1>
              <p>
                Pick any saved project below to compose a live A4 PDF, Overleaf-ready LaTeX (<code>.tex</code>), Markdown (<code>.md</code>), or BibTeX citation — without leaving this page.
              </p>
              <div className="rep-empty-cta">
                {image && (
                  <button type="button" className="rep-btn rep-btn-primary rep-btn-sheen" onClick={() => setShowHub(false)}>
                    <ArrowRight size={15} /><span>Resume “{project.record?.name || image.filename}”</span>
                  </button>
                )}
                <Link className={`rep-btn${image ? '' : ' rep-btn-primary rep-btn-sheen'}`} to="/studio">
                  <Wand2 size={15} /><span>Open Studio &amp; Import Image</span>
                </Link>
                <Link className="rep-btn" to="/projects">
                  <FolderOpen size={15} /><span>Browse Full Library</span>
                </Link>
              </div>
              {loadError && <p className="rep-alert" role="alert">{loadError}</p>}
            </div>
            <FloatingA4Art />
          </div>

          {libraryItems.length > 0 && (
            <div className="rep-pick-shelf">
              <div className="rep-pick-shelf-head">
                <div className="rep-hub-tabs" role="group" aria-label="Filter projects">
                  {[
                    ['all', 'All Projects', hubCounts.all],
                    ['ready', 'Print Ready', hubCounts.ready],
                    ['multi', 'Multi-Curve', hubCounts.multi],
                    ['empty', 'Drafts', hubCounts.empty],
                  ].map(([id, label, count]) => (
                    <button
                      key={id}
                      type="button"
                      className={`rep-hub-tab${hubFilter === id ? ' is-active' : ''}`}
                      onClick={() => setHubFilter(id)}
                    >
                      <span>{label}</span>
                      <em>{count}</em>
                    </button>
                  ))}
                </div>
                <div className="rep-hub-tools">
                  <div className="rep-hub-search">
                    <Search size={14} aria-hidden="true" />
                    <input
                      type="text"
                      placeholder="Filter projects…"
                      value={hubQuery}
                      onChange={e => setHubQuery(e.target.value)}
                    />
                  </div>
                  <select className="rep-hub-sort" value={hubSort} onChange={e => setHubSort(e.target.value)} aria-label="Sort projects">
                    <option value="recent">Newest first</option>
                    <option value="points">Most points</option>
                    <option value="curves">Most curves</option>
                    <option value="name">Name A–Z</option>
                  </select>
                </div>
              </div>
              <div className="rep-pick-grid">
                {filteredHub.map((item, idx) => (
                  <button
                    key={item.id}
                    type="button"
                    className="rep-pick-card"
                    style={{ '--stagger': `${Math.min(idx, 10) * 35}ms` }}
                    disabled={switching}
                    onClick={() => loadProjectHere(item.id)}
                  >
                    <div className="rep-pick-thumb">
                      <img src={`/api/projects/${item.id}/thumbnail?v=${Math.floor(item.modified || 0)}`} alt={item.name} loading="lazy" />
                    </div>
                    <div className="rep-pick-info">
                      <strong>{item.name}</strong>
                      <span>{item.curves ?? 0} curves · {item.points ?? 0} pts</span>
                    </div>
                    <ArrowRight size={14} className="rep-pick-arrow" aria-hidden="true" />
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>
      )}
    </main>
  )
}
