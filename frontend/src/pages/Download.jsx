import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Apple, ArrowLeft, Check, Copy, Cpu, Download as DownloadIcon, HardDrive,
  Laptop, Monitor, ShieldCheck, Smartphone, Sparkles, Terminal,
} from 'lucide-react'
import './download.css'

function detectOS() {
  if (typeof navigator === 'undefined') return 'windows'
  const ua = navigator.userAgent.toLowerCase()
  if (/iphone|ipad|android/.test(ua)) return 'mobile'
  if (ua.includes('mac')) return 'macos'
  if (ua.includes('linux')) return 'linux'
  return 'windows'
}

const PLATFORMS = {
  windows: {
    id: 'windows',
    label: 'Windows',
    arch: 'Windows 10 / 11 (64-bit)',
    file: 'FlowingGraphia-Windows-Launcher.bat',
    url: '/api/download/launcher?platform=windows',
    size: 'Native App Launcher · Chromeless Window',
    reqs: 'Python 3.12+ (64-bit) · Node.js 22+ · Chrome or Edge',
    steps: [
      'Download FlowingGraphia-Windows-Launcher.bat into your project folder (or desktop).',
      'First-time setup in PowerShell: python -m venv .venv && .\\.venv\\Scripts\\python.exe -m pip install -r backend\\requirements.txt && npm.cmd --prefix frontend ci',
      'Double-click the launcher — Flowing Graphia opens in a native chromeless desktop window with local Python API.',
    ],
    cmd: 'python -m venv .venv; .\\.venv\\Scripts\\python.exe -m pip install -r backend\\requirements.txt; npm.cmd --prefix frontend ci',
  },
  macos: {
    id: 'macos',
    label: 'macOS',
    arch: 'Apple Silicon (M1–M4) & Intel',
    file: 'FlowingGraphia-macOS.command',
    url: '/api/download/launcher?platform=macos',
    size: 'Universal Desktop Launcher (.command)',
    reqs: 'macOS 13+ · Python 3.12+ · Node.js 22+',
    steps: [
      'Download FlowingGraphia-macOS.command into the FlowingGraphia directory.',
      'Make it executable once in Terminal: chmod +x FlowingGraphia-macOS.command',
      'Double-click to start the Python backend and open Flowing Graphia in native Desktop App mode.',
    ],
    cmd: 'chmod +x FlowingGraphia-macOS.command && ./FlowingGraphia-macOS.command',
  },
  linux: {
    id: 'linux',
    label: 'Linux',
    arch: 'x86_64 & ARM64 (Ubuntu, Fedora, Arch)',
    file: 'FlowingGraphia-Linux.sh',
    url: '/api/download/launcher?platform=linux',
    size: 'Portable Shell Launcher (.sh)',
    reqs: 'Python 3.12+ · Node.js 22+ · Chromium / Chrome',
    steps: [
      'Download FlowingGraphia-Linux.sh into the FlowingGraphia repository folder.',
      'Run chmod +x FlowingGraphia-Linux.sh && ./FlowingGraphia-Linux.sh in your terminal.',
      'The launcher creates .venv automatically on first run and opens Flowing Graphia in app mode.',
    ],
    cmd: 'chmod +x FlowingGraphia-Linux.sh && ./FlowingGraphia-Linux.sh',
  },
  mobile: {
    id: 'mobile',
    label: 'Mobile PWA',
    arch: 'iOS Safari & Android Chrome',
    file: 'Installable Progressive Web App',
    url: null,
    size: 'Synced Live with Desktop via Python /api/sync',
    reqs: 'Same Wi-Fi network or local Mobile Preview',
    steps: [
      'On Android Chrome: tap the browser menu (⋮) → "Install app" / "Add to Home screen".',
      'On iOS Safari: tap Share (↑) → "Add to Home Screen" for full-screen native mobile chrome.',
      'All projects, themes, edits, and deletions sync bidirectionally with Desktop in real time.',
    ],
    cmd: 'http://127.0.0.1:5173/',
  },
}

export default function Download() {
  const [plat, setPlat] = useState(detectOS)
  const [copied, setCopied] = useState(false)
  const [pwaPrompt, setPwaPrompt] = useState(null)
  const [installed, setInstalled] = useState(false)

  useEffect(() => {
    const onPrompt = e => { e.preventDefault(); setPwaPrompt(e) }
    window.addEventListener('beforeinstallprompt', onPrompt)
    return () => window.removeEventListener('beforeinstallprompt', onPrompt)
  }, [])

  const current = PLATFORMS[plat] || PLATFORMS.windows

  function copyCmd() {
    navigator.clipboard?.writeText(current.cmd).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    }).catch(() => {})
  }

  async function installPwa() {
    if (!pwaPrompt) return
    pwaPrompt.prompt()
    const choice = await pwaPrompt.userChoice.catch(() => ({ outcome: 'dismissed' }))
    if (choice.outcome === 'accepted') setInstalled(true)
    setPwaPrompt(null)
  }

  return (
    <main className="dl-page">
      <div className="dl-shell">
        <div className="dl-top-crumb">
          <Link to="/" className="dl-back"><ArrowLeft size={14} /> Back to Dashboard</Link>
          <span className="dl-ver-pill"><Sparkles size={12} /> Release v2.4.0 · 100% Python Backend</span>
        </div>

        <header className="dl-hero">
          <div className="dl-hero-copy">
            <h1>Download Flowing <em>Graphia</em></h1>
            <p>
              Run locally as a native chromeless desktop app on Windows, macOS, and Linux — or install the synced Mobile PWA. Zero cloud lock-in, full offline privacy.
            </p>
          </div>
          <div className="dl-hero-actions">
            {current.url ? (
              <a className="dl-btn dl-btn-primary" href={current.url} download={current.file}>
                <DownloadIcon size={16} />
                <span>Download for {current.label}</span>
              </a>
            ) : (
              <button
                type="button"
                className="dl-btn dl-btn-primary"
                onClick={() => window.open(window.location.origin, 'flowing-graphia-mobile', 'width=396,height=844,resizable=yes,scrollbars=yes')}
              >
                <Smartphone size={16} />
                <span>Open Synced Mobile Preview</span>
              </button>
            )}
            {pwaPrompt && !installed && (
              <button type="button" className="dl-btn" onClick={installPwa}>
                <Monitor size={15} />
                <span>1-Click Desktop PWA Install</span>
              </button>
            )}
            {installed && (
              <span className="dl-installed-pill"><Check size={14} /> Installed on Desktop</span>
            )}
          </div>
        </header>

        {/* Platform Switcher */}
        <div className="dl-tabs" role="tablist" aria-label="Target platform">
          {[
            ['windows', 'Windows', Monitor],
            ['macos', 'macOS', Apple],
            ['linux', 'Linux', Terminal],
            ['mobile', 'Mobile PWA', Smartphone],
          ].map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={plat === id}
              className={`dl-tab${plat === id ? ' is-active' : ''}`}
              onClick={() => { setPlat(id); setCopied(false) }}
            >
              <Icon size={15} />
              <span>{label}</span>
            </button>
          ))}
        </div>

        {/* Active Platform Card */}
        <section className="dl-card">
          <div className="dl-card-head">
            <div>
              <h2>{current.label} — {current.arch}</h2>
              <p className="dl-meta">{current.size} · Requires {current.reqs}</p>
            </div>
            {current.url && (
              <a className="dl-btn dl-btn-primary" href={current.url} download={current.file}>
                <DownloadIcon size={15} />
                <span>{current.file}</span>
              </a>
            )}
          </div>

          <ol className="dl-steps">
            {current.steps.map((s, idx) => (
              <li key={idx}>
                <span className="dl-step-num">{idx + 1}</span>
                <span>{s}</span>
              </li>
            ))}
          </ol>

          <div className="dl-cmd-box">
            <code>{current.cmd}</code>
            <button type="button" className="dl-copy-btn" onClick={copyCmd}>
              {copied ? <Check size={14} /> : <Copy size={14} />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
        </section>

        {/* Architecture Highlights */}
        <section className="dl-highlights">
          <div className="dl-hl">
            <Cpu size={18} />
            <strong>100% Python Scientific Core</strong>
            <span>FastAPI, OpenCV, PyMuPDF, NumPy, SciPy, Matplotlib &amp; ReportLab running locally.</span>
          </div>
          <div className="dl-hl">
            <Laptop size={18} />
            <strong>Real-Time Desktop ↔ Mobile Sync</strong>
            <span>Edits, curves, deletions, and themes stay synchronized across all windows automatically.</span>
          </div>
          <div className="dl-hl">
            <HardDrive size={18} />
            <strong>Lossless Local .fgp &amp; .xlsx</strong>
            <span>Projects save to .flowing-graphia/ with 3.5 s auto-save and native Excel + Jupyter export.</span>
          </div>
          <div className="dl-hl">
            <ShieldCheck size={18} />
            <strong>100% Private &amp; Offline-First</strong>
            <span>Loopback-only local server (127.0.0.1); your research plots never leave your machine.</span>
          </div>
        </section>
      </div>
    </main>
  )
}
