import { useEffect, useMemo, useState } from 'react'
import { Activity, Download, Sliders, TrendingUp, Waves } from 'lucide-react'
import { post } from '../pages/Projects'

const VIEWS = [
  { id: 'fft', label: 'FFT Spectrum' },
  { id: 'smooth', label: 'Savitzky-Golay' },
  { id: 'd1', label: '1st Derivative' },
  { id: 'd2', label: '2nd Derivative' },
  { id: 'integral', label: 'Cumulative AUC' },
  { id: 'baseline', label: 'Baseline Removal' },
]

function fmtNum(v) {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—'
  const a = Math.abs(v)
  if (a === 0) return '0'
  if (a >= 1e4 || a < 1e-3) return v.toExponential(3)
  return Number(v.toPrecision(5)).toString()
}

function buildPolyline(xs, ys, xMin, xMax, yMin, yMax) {
  const dx = xMax - xMin || 1
  const dy = yMax - yMin || 1
  return xs.map((x, i) => {
    const px = 72 + ((x - xMin) / dx) * 576
    const py = 266 - ((ys[i] - yMin) / dy) * 236
    return `${px.toFixed(1)},${py.toFixed(1)}`
  }).join(' ')
}

export default function SignalLabPanel({ result, curve, system, axes }) {
  const [view, setView] = useState('fft')
  const [win, setWin] = useState(11)
  const [poly, setPoly] = useState(3)
  const [baseDeg, setBaseDeg] = useState(1)
  const [data, setData] = useState(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const xy = useMemo(() => {
    const vals = result?.values || []
    const xs = []
    const ys = []
    for (const pair of vals) {
      if (Number.isFinite(pair[0]) && Number.isFinite(pair[1])) {
        xs.push(pair[0])
        ys.push(pair[1])
      }
    }
    return { xs, ys }
  }, [result?.values])

  useEffect(() => {
    if (xy.xs.length < 5) {
      setData(null)
      setErr(xy.xs.length ? 'Need at least 5 calibrated points for Signal Lab.' : '')
      return
    }
    const ctrl = new AbortController()
    setBusy(true)
    setErr('')
    const timer = setTimeout(async () => {
      try {
        const res = await post('signal-lab', {
          x: xy.xs,
          y: xy.ys,
          window: win,
          polyorder: poly,
          baseline_deg: baseDeg,
          curve_name: curve?.name || 'Curve',
          x_unit: system?.xUnit || '',
          y_unit: system?.yUnit || '',
        }, ctrl.signal)
        const json = await res.json()
        if (!ctrl.signal.aborted) setData(json)
      } catch (e) {
        if (!ctrl.signal.aborted) setErr(e.message)
      } finally {
        if (!ctrl.signal.aborted) setBusy(false)
      }
    }, 90)
    return () => { clearTimeout(timer); ctrl.abort() }
  }, [xy, win, poly, baseDeg, curve?.name, system?.xUnit, system?.yUnit])

  const series = useMemo(() => {
    if (!data) return null
    if (view === 'fft') {
      return {
        xLabel: system?.xUnit ? `Frequency (1/${system.xUnit})` : 'Frequency (cycles / X)',
        yLabel: 'Amplitude',
        xs: data.fft.freqs,
        ys: data.fft.mags,
        primaryColor: '#6366f1',
        secondary: null,
        peakX: data.fft.dominant_freq,
        peakY: data.fft.peak_mag,
      }
    }
    if (view === 'smooth') {
      return {
        xLabel: axes?.[0] || 'X',
        yLabel: axes?.[1] || 'Y',
        xs: data.smoothed.x,
        ys: data.smoothed.y,
        primaryColor: '#10b981',
        secondary: { xs: data.raw.x, ys: data.raw.y, label: 'Raw' },
      }
    }
    if (view === 'd1') {
      return {
        xLabel: axes?.[0] || 'X',
        yLabel: 'dy / dx',
        xs: data.derivative1.x,
        ys: data.derivative1.y,
        primaryColor: '#0284c7',
        secondary: null,
        zeroLine: true,
      }
    }
    if (view === 'd2') {
      return {
        xLabel: axes?.[0] || 'X',
        yLabel: 'd²y / dx²',
        xs: data.derivative2.x,
        ys: data.derivative2.y,
        primaryColor: '#9333ea',
        secondary: null,
        zeroLine: true,
      }
    }
    if (view === 'integral') {
      return {
        xLabel: axes?.[0] || 'X',
        yLabel: '∫ y dx (Cumulative AUC)',
        xs: data.integral.x,
        ys: data.integral.y,
        primaryColor: '#f59e0b',
        secondary: null,
        zeroLine: true,
      }
    }
    return {
      xLabel: axes?.[0] || 'X',
      yLabel: 'Baseline-Corrected Y',
      xs: data.baseline.x,
      ys: data.baseline.corrected_y,
      primaryColor: '#e11d48',
      secondary: { xs: data.raw.x, ys: data.raw.y, label: 'Raw' },
      zeroLine: true,
    }
  }, [data, view, axes, system?.xUnit])

  function downloadCsv() {
    if (!series) return
    const rows = [`"${series.xLabel}","${series.yLabel}"`]
    for (let i = 0; i < series.xs.length; i++) {
      rows.push(`${series.xs[i]},${series.ys[i]}`)
    }
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${(curve?.name || 'signal').replace(/\s+/g, '_')}_${view}.csv`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const plotBounds = useMemo(() => {
    if (!series || !series.xs.length) return null
    const allX = series.secondary ? [...series.xs, ...series.secondary.xs] : series.xs
    const allY = series.secondary ? [...series.ys, ...series.secondary.ys] : series.ys
    let xMin = Math.min(...allX), xMax = Math.max(...allX)
    let yMin = Math.min(...allY), yMax = Math.max(...allY)
    if (xMin === xMax) { xMin -= 1; xMax += 1 }
    if (yMin === yMax) { yMin -= 1; yMax += 1 }
    const padY = (yMax - yMin) * 0.08
    return { xMin, xMax, yMin: yMin - padY, yMax: yMax + padY }
  }, [series])

  return (
    <section className="siglab-wrap" aria-label="Signal Processing & Spectral Lab">
      {/* KPI Telemetry Strip */}
      <div className="siglab-kpis">
        <div className="siglab-kpi">
          <span>Dominant Freq (f₀)</span>
          <strong>{data ? fmtNum(data.fft.dominant_freq) : '—'}</strong>
          <small>{data?.fft.dominant_period ? `Period T = ${fmtNum(data.fft.dominant_period)}` : 'Spectral peak'}</small>
        </div>
        <div className="siglab-kpi">
          <span>Signal Quality (SNR)</span>
          <strong>{data ? `${data.smoothed.snr_db} dB` : '—'}</strong>
          <small>{data ? `RMS noise: ${fmtNum(data.smoothed.rms_noise)}` : 'Savitzky-Golay'}</small>
        </div>
        <div className="siglab-kpi">
          <span>Total Integral (AUC)</span>
          <strong>{data ? fmtNum(data.integral.total_auc) : '—'}</strong>
          <small>{data ? `|AUC| = ${fmtNum(data.integral.abs_auc)}` : 'Trapezoidal'}</small>
        </div>
        <div className="siglab-kpi">
          <span>Slope Range (dy/dx)</span>
          <strong>{data ? fmtNum(data.derivative1.max_slope) : '—'}</strong>
          <small>{data ? `Min: ${fmtNum(data.derivative1.min_slope)}` : 'Max rate'}</small>
        </div>
      </div>

      {/* Controls & Sub-View Switcher */}
      <div className="siglab-toolbar">
        <div className="siglab-tabs" role="tablist">
          {VIEWS.map(v => (
            <button
              key={v.id}
              type="button"
              role="tab"
              aria-selected={view === v.id}
              className={`siglab-tab${view === v.id ? ' is-active' : ''}`}
              onClick={() => setView(v.id)}
            >
              {v.label}
            </button>
          ))}
        </div>

        <div className="siglab-params">
          <label title="Savitzky-Golay odd window size">
            <Sliders size={12} /> Window
            <input type="range" min="5" max="41" step="2" value={win} onChange={e => setWin(Number(e.target.value))} />
            <em>{win}</em>
          </label>
          <label title="Savitzky-Golay polynomial order">
            Order
            <select value={poly} onChange={e => setPoly(Number(e.target.value))}>
              {[1, 2, 3, 4].map(o => <option key={o} value={o}>{o}</option>)}
            </select>
          </label>
          {view === 'baseline' && (
            <label title="Polynomial baseline degree">
              Baseline
              <select value={baseDeg} onChange={e => setBaseDeg(Number(e.target.value))}>
                <option value={0}>Constant (0)</option>
                <option value={1}>Linear (1)</option>
                <option value={2}>Quadratic (2)</option>
                <option value={3}>Cubic (3)</option>
              </select>
            </label>
          )}
          <button type="button" className="exp-btn exp-btn-sm" disabled={!series} onClick={downloadCsv}>
            <Download size={13} /> CSV
          </button>
        </div>
      </div>

      {err && <p className="exp-error" role="alert">{err}</p>}

      {/* Interactive SVG Plot */}
      <div className="siglab-stage">
        {busy && !data ? (
          <div className="siglab-empty"><Activity size={18} /> Computing spectral &amp; calculus transforms…</div>
        ) : series && plotBounds ? (
          <svg viewBox="0 0 680 315" role="img" aria-label={`Signal Lab ${view} chart`}>
            {/* Grid */}
            {[0, 0.25, 0.5, 0.75, 1].map(t => {
              const gx = 72 + 576 * t
              const gy = 266 - 236 * t
              const xv = plotBounds.xMin + (plotBounds.xMax - plotBounds.xMin) * t
              const yv = plotBounds.yMin + (plotBounds.yMax - plotBounds.yMin) * t
              return (
                <g key={t}>
                  <line x1={gx} y1="30" x2={gx} y2="266" className="exp-grid-line" />
                  <text x={gx} y="284" textAnchor="middle" className="exp-axis-tick">{fmtNum(xv)}</text>
                  <line x1="72" y1={gy} x2="648" y2={gy} className="exp-grid-line" />
                  <text x="64" y={gy + 4} textAnchor="end" className="exp-axis-tick">{fmtNum(yv)}</text>
                </g>
              )
            })}
            <path d="M72 30V266H648" fill="none" className="exp-axis-frame" />

            {/* Optional zero line */}
            {series.zeroLine && plotBounds.yMin < 0 && plotBounds.yMax > 0 && (() => {
              const zy = 266 - ((0 - plotBounds.yMin) / (plotBounds.yMax - plotBounds.yMin)) * 236
              return <line x1="72" y1={zy} x2="648" y2={zy} stroke="var(--fg-muted, #64748b)" strokeDasharray="4 4" strokeOpacity="0.6" />
            })()}

            {/* Secondary raw curve */}
            {series.secondary && (
              <polyline
                fill="none"
                stroke="var(--fg-muted, #94a3b8)"
                strokeOpacity="0.45"
                strokeWidth="1.5"
                points={buildPolyline(series.secondary.xs, series.secondary.ys, plotBounds.xMin, plotBounds.xMax, plotBounds.yMin, plotBounds.yMax)}
              />
            )}

            {/* Primary processed curve */}
            <polyline
              fill="none"
              stroke={series.primaryColor}
              strokeWidth="2.3"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={buildPolyline(series.xs, series.ys, plotBounds.xMin, plotBounds.xMax, plotBounds.yMin, plotBounds.yMax)}
            />

            {/* FFT Dominant Peak Marker */}
            {view === 'fft' && series.peakX > 0 && (() => {
              const px = 72 + ((series.peakX - plotBounds.xMin) / (plotBounds.xMax - plotBounds.xMin || 1)) * 576
              const py = 266 - ((series.peakY - plotBounds.yMin) / (plotBounds.yMax - plotBounds.yMin || 1)) * 236
              return (
                <g>
                  <line x1={px} y1={py} x2={px} y2="266" stroke="#e11d48" strokeDasharray="3 3" strokeWidth="1.4" />
                  <circle cx={px} cy={py} r="4.8" fill="#e11d48" stroke="#fff" strokeWidth="1.5" />
                  <text x={Math.min(585, Math.max(115, px))} y={Math.max(20, py - 10)} textAnchor="middle" className="exp-peak-label">
                    f₀ = {fmtNum(series.peakX)}
                  </text>
                </g>
              )
            })()}

            <text x="360" y="305" textAnchor="middle" className="exp-axis-title">{series.xLabel}</text>
            <text transform="translate(16 148) rotate(-90)" textAnchor="middle" className="exp-axis-title">{series.yLabel}</text>
          </svg>
        ) : (
          <div className="siglab-empty"><Waves size={18} /> Calibrate and digitize at least 5 points to analyze in Signal Lab.</div>
        )}
      </div>
    </section>
  )
}
