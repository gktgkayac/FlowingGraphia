import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import {
  ArrowRight, Check, CornerDownLeft, Download, FileBarChart2, FolderKanban,
  Home, LineChart, Moon, Palette, QrCode, ScanLine, Search, SlidersHorizontal, Smartphone, Sun, Wand2, X,
} from 'lucide-react'
import QrModal from './QrModal'
import './topnav.css'

const THEME_KEY = 'flowing.settings.theme'

const THEMES = [
  { id: 'light', group: 'Day', name: 'Porcelain', swatches: ['#f6f6f3', '#ffffff', '#4c3b99'] },
  { id: 'sage', group: 'Day', name: 'Paper Sage', swatches: ['#f3f5f1', '#fcfdf9', '#2c6e49'] },
  { id: 'obsidian', group: 'Night', name: 'Obsidian', swatches: ['#0e1017', '#151823', '#8b7cf6'] },
  { id: 'forest', group: 'Night', name: 'Midnight Forest', swatches: ['#0b1310', '#111d18', '#34d399'] },
  { id: 'espresso', group: 'Night', name: 'Warm Espresso', swatches: ['#15110e', '#1f1915', '#e09f5a'] },
  { id: 'amoled', group: 'Night', name: 'AMOLED Pitch', swatches: ['#000000', '#0a0a0d', '#38bdf8'] },
]

const NAV_ITEMS = [
  { label: 'Studio', to: '/studio', match: ['/studio', '/diagrams', '/new'], icon: ScanLine, desc: 'Calibrate axes & extract curves' },
  { label: 'Smart', to: '/smart', match: ['/smart'], icon: Wand2, desc: 'Auto-recommend digitization method' },
  { label: 'Explorer', to: '/data', match: ['/data', '/charts', '/exports'], icon: LineChart, desc: 'Inspect tables, fits & exports' },
  { label: 'Reports', to: '/reports', match: ['/reports'], icon: FileBarChart2, desc: 'Generate publication PDF reports' },
  { label: 'Library', to: '/projects', match: ['/projects', '/open'], icon: FolderKanban, desc: 'Browse saved .fgp & .dig projects' },
  { label: 'Settings', to: '/settings', match: ['/settings', '/templates', '/palettes'], icon: SlidersHorizontal, desc: 'Configure preferences & themes' },
  { label: 'Download', to: '/download', match: ['/download'], icon: Download, desc: 'Desktop app launchers & Mobile PWA' },
]

function readSavedTheme() {
  try {
    const saved = localStorage.getItem(THEME_KEY) || 'light'
    return saved === 'dark' ? 'obsidian' : saved
  } catch {
    return 'light'
  }
}

export default function TopNav({ image, project }) {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const route = pathname.toLowerCase().replace(/\/$/, '')
  const [theme, setTheme] = useState(readSavedTheme)
  const [menuOpen, setMenuOpen] = useState(false)
  const [cmdOpen, setCmdOpen] = useState(false)
  const [cmdQuery, setCmdQuery] = useState('')
  const [cmdIndex, setCmdIndex] = useState(0)
  const [cmdProjects, setCmdProjects] = useState([])
  const [qrOpen, setQrOpen] = useState(false)
  const [indicator, setIndicator] = useState({ left: 0, width: 0, visible: false })

  const menuRef = useRef(null)
  const navRef = useRef(null)
  const linkRefs = useRef({})
  const cmdInputRef = useRef(null)

  useEffect(() => {
    const observer = new MutationObserver(() => {
      const current = document.documentElement.getAttribute('data-theme') || 'light'
      setTheme(current === 'dark' ? 'obsidian' : current)
    })
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => observer.disconnect()
  }, [])

  // Measure active link for smooth sliding underline
  useLayoutEffect(() => {
    function updateIndicator() {
      const activeItem = NAV_ITEMS.find(item => item.match.includes(route))
      const el = activeItem ? linkRefs.current[activeItem.to] : null
      const nav = navRef.current
      if (!el || !nav) {
        setIndicator(prev => prev.visible ? { ...prev, visible: false } : prev)
        return
      }
      const left = el.offsetLeft + 10
      const width = Math.max(0, el.offsetWidth - 20)
      setIndicator({ left, width, visible: true })
    }
    updateIndicator()
    window.addEventListener('resize', updateIndicator)
    return () => window.removeEventListener('resize', updateIndicator)
  }, [route, image])

  // Close theme menu on outside click / Escape
  useEffect(() => {
    if (!menuOpen) return
    function onDown(e) {
      if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false)
    }
    function onKey(e) {
      if (e.key === 'Escape') setMenuOpen(false)
    }
    window.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [menuOpen])

  // Global Ctrl+K / Cmd+K Command Palette shortcut
  useEffect(() => {
    function onKey(e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setCmdOpen(prev => !prev)
        setMenuOpen(false)
      } else if (e.key === 'Escape' && cmdOpen) {
        setCmdOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [cmdOpen])

  // Load saved projects lazily when Command Palette opens
  useEffect(() => {
    if (!cmdOpen) return
    setCmdQuery('')
    setCmdIndex(0)
    requestAnimationFrame(() => cmdInputRef.current?.focus())
    fetch('/api/projects')
      .then(r => r.ok ? r.json() : [])
      .then(list => setCmdProjects(Array.isArray(list) ? list : []))
      .catch(() => {})
  }, [cmdOpen])

  function selectTheme(id) {
    setTheme(id)
    document.documentElement.setAttribute('data-theme', id)
    try { localStorage.setItem(THEME_KEY, id) } catch {}
    window.dispatchEvent(new CustomEvent('fg-theme-changed', { detail: id }))
    setMenuOpen(false)
  }

  const commandActions = useMemo(() => {
    const q = cmdQuery.trim().toLowerCase()
    const pages = [
      { id: 'nav-home', group: 'Navigate', label: 'Dashboard', hint: 'Home', icon: Home, run: () => navigate('/') },
      ...NAV_ITEMS.map(item => ({
        id: 'nav-' + item.to,
        group: 'Navigate',
        label: item.label,
        hint: item.desc,
        icon: item.icon,
        run: () => navigate(item.to),
      })),
    ]
    const projects = cmdProjects.slice(0, 12).map(p => ({
      id: 'proj-' + p.id,
      group: 'Projects',
      label: p.name,
      hint: `${p.curves ?? 0} curves · ${p.points ?? 0} pts`,
      icon: FolderKanban,
      run: () => {
        if (!project?.open) return navigate('/projects')
        const keepHere = ['/studio', '/smart', '/data', '/reports', '/exports'].includes(route)
        project.open(p.id, null, keepHere ? null : '/studio')
      },
    }))
    const themes = THEMES.map(t => ({
      id: 'theme-' + t.id,
      group: 'Appearance',
      label: `${t.name} Theme`,
      hint: t.group,
      icon: Palette,
      swatches: t.swatches,
      run: () => selectTheme(t.id),
    }))
    const all = [...pages, ...projects, ...themes]
    if (!q) return all.slice(0, 12)
    return all.filter(item =>
      item.label.toLowerCase().includes(q) ||
      item.hint.toLowerCase().includes(q) ||
      item.group.toLowerCase().includes(q),
    ).slice(0, 12)
  }, [cmdQuery, cmdProjects, navigate, project])

  useEffect(() => {
    setCmdIndex(0)
  }, [cmdQuery])

  function executeCommand(action) {
    if (!action) return
    setCmdOpen(false)
    action.run()
  }

  const activeTheme = THEMES.find(t => t.id === theme) || THEMES[0]
  const isNight = activeTheme.group === 'Night'

  return (
    <>
      <header className="fg-topnav" role="banner">
        <div className="fg-topnav-inner">
          <Link to="/" className="fg-brand" title="Return to Dashboard" aria-label="Flowing Graphia — Return to Dashboard">
            <span className="fg-logo-mark" aria-hidden="true">
              <svg width="28" height="28" viewBox="0 0 32 32" fill="none">
                <defs>
                  <linearGradient id="fgWaveGrad" x1="3" y1="26" x2="29" y2="6" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stopColor="currentColor" stopOpacity="0.45" />
                    <stop offset="55%" stopColor="currentColor" stopOpacity="1" />
                    <stop offset="100%" stopColor="var(--tn-accent-2)" stopOpacity="1" />
                  </linearGradient>
                </defs>
                <path d="M4 24.5H28" stroke="currentColor" strokeOpacity="0.22" strokeWidth="1.25" strokeLinecap="round" />
                <path
                  d="M4.5 22C9.5 22 10.5 14 15.5 14C20.5 14 21.5 19.5 27.5 11.5"
                  stroke="currentColor"
                  strokeOpacity="0.24"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                />
                <path
                  className="fg-logo-curve"
                  d="M4.5 23.5C9.2 23.5 10.2 8 15.8 8C20.4 8 21.2 19 27.5 7.5"
                  stroke="url(#fgWaveGrad)"
                  strokeWidth="2.6"
                  strokeLinecap="round"
                />
                <circle cx="15.8" cy="8" r="2.6" fill="var(--tn-surface)" stroke="currentColor" strokeWidth="2" />
                <circle cx="27.5" cy="7.5" r="2.2" fill="var(--tn-accent-2)" />
              </svg>
            </span>
            <span className="fg-brand-text">
              Flowing <em>Graphia</em>
            </span>
          </Link>

          <nav className="fg-nav-links" ref={navRef} aria-label="Primary navigation">
            {NAV_ITEMS.map(({ label, to, match }) => {
              const active = match.includes(route)
              const hasSession = to === '/studio' && !!image
              return (
                <Link
                  key={to}
                  to={to}
                  ref={el => { linkRefs.current[to] = el }}
                  className={`fg-nav-link${active ? ' is-active' : ''}`}
                  aria-current={active ? 'page' : undefined}
                >
                  <span>{label}</span>
                  {hasSession && (
                    <span
                      className={`fg-nav-dot${project?.dirty ? ' is-dirty' : ''}`}
                      title={project?.dirty ? 'Active session (unsaved)' : 'Active session'}
                    />
                  )}
                </Link>
              )
            })}
            <span
              className={`fg-nav-indicator${indicator.visible ? ' is-visible' : ''}`}
              style={{ transform: `translateX(${indicator.left}px)`, width: `${indicator.width}px` }}
              aria-hidden="true"
            />
          </nav>

          <div className="fg-topnav-right" ref={menuRef}>
            <button
              type="button"
              className="fg-cmd-trigger"
              title="Open synced Mobile App preview window (390×844)"
              aria-label="Open Mobile App preview"
              onClick={() => window.open(window.location.href, 'flowing-graphia-mobile', 'width=396,height=844,resizable=yes,scrollbars=yes')}
            >
              <Smartphone size={13} aria-hidden="true" />
              <span>Mobile</span>
            </button>
            <button
              type="button"
              className="fg-cmd-trigger"
              title="Canlı 5 sn yenilenen QR Kod (Ekran görüntüsü korumalı)"
              aria-label="Live QR Code"
              onClick={() => { setQrOpen(true); setMenuOpen(false) }}
            >
              <QrCode size={13} aria-hidden="true" />
              <span>QR</span>
            </button>
            <button
              type="button"
              className="fg-cmd-trigger"
              title="Command Palette (Ctrl+K)"
              aria-label="Open command palette (Ctrl+K)"
              onClick={() => { setCmdOpen(true); setMenuOpen(false) }}
            >
              <Search size={12} aria-hidden="true" />
              <span>Ctrl K</span>
            </button>
            <button
              type="button"
              className={`fg-theme-trigger${menuOpen ? ' is-open' : ''}`}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              title={`Theme: ${activeTheme.name} — Click to switch`}
              onClick={() => setMenuOpen(o => !o)}
            >
              <span className="fg-theme-orb" aria-hidden="true">
                <span style={{ background: activeTheme.swatches[0] }} />
                <span style={{ background: activeTheme.swatches[2] }} />
              </span>
              <span className="fg-theme-label">{activeTheme.name}</span>
              {isNight ? <Moon size={13} aria-hidden="true" className="fg-theme-ico" /> : <Sun size={13} aria-hidden="true" className="fg-theme-ico" />}
            </button>

            {menuOpen && (
              <div className="fg-theme-menu" role="menu" aria-label="Appearance themes">
                {['Day', 'Night'].map(group => (
                  <div key={group} className="fg-theme-group">
                    <div className="fg-theme-group-label">{group}</div>
                    {THEMES.filter(t => t.group === group).map(t => (
                      <button
                        key={t.id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={theme === t.id}
                        className={`fg-theme-option${theme === t.id ? ' is-selected' : ''}`}
                        onClick={() => selectTheme(t.id)}
                      >
                        <span className="fg-theme-swatches" aria-hidden="true">
                          {t.swatches.map((hex, i) => (
                            <span key={i} className="fg-theme-swatch" style={{ background: hex }} />
                          ))}
                        </span>
                        <span className="fg-theme-name">{t.name}</span>
                        {theme === t.id && <Check size={14} className="fg-theme-check" />}
                      </button>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </header>

      {cmdOpen && (
        <div className="fg-cmd-backdrop" onClick={() => setCmdOpen(false)}>
          <div className="fg-cmd-dialog" role="dialog" aria-modal="true" aria-label="Command palette" onClick={e => e.stopPropagation()}>
            <div className="fg-cmd-input-row">
              <Search size={16} aria-hidden="true" />
              <input
                ref={cmdInputRef}
                type="text"
                placeholder="Jump to page, open a project, or switch theme…"
                value={cmdQuery}
                onChange={e => setCmdQuery(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault()
                    setCmdIndex(i => (i + 1) % Math.max(1, commandActions.length))
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault()
                    setCmdIndex(i => (i - 1 + Math.max(1, commandActions.length)) % Math.max(1, commandActions.length))
                  } else if (e.key === 'Enter') {
                    e.preventDefault()
                    executeCommand(commandActions[cmdIndex])
                  }
                }}
              />
              <button type="button" className="fg-cmd-close" aria-label="Close" onClick={() => setCmdOpen(false)}>
                <X size={15} />
              </button>
            </div>
            <div className="fg-cmd-list" role="listbox">
              {commandActions.length === 0 ? (
                <div className="fg-cmd-empty">No matching commands or projects</div>
              ) : (
                commandActions.map((item, idx) => {
                  const Icon = item.icon
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="option"
                      aria-selected={idx === cmdIndex}
                      className={`fg-cmd-item${idx === cmdIndex ? ' is-focused' : ''}`}
                      onMouseEnter={() => setCmdIndex(idx)}
                      onClick={() => executeCommand(item)}
                    >
                      <span className="fg-cmd-item-icon"><Icon size={15} /></span>
                      <span className="fg-cmd-item-main">
                        <strong>{item.label}</strong>
                        <span>{item.hint}</span>
                      </span>
                      {item.swatches ? (
                        <span className="fg-theme-swatches">
                          {item.swatches.map((hex, i) => <span key={i} className="fg-theme-swatch" style={{ background: hex }} />)}
                        </span>
                      ) : (
                        <span className="fg-cmd-group-pill">{item.group}</span>
                      )}
                      {idx === cmdIndex && <ArrowRight size={13} className="fg-cmd-arrow" />}
                    </button>
                  )
                })
              )}
            </div>
            <div className="fg-cmd-foot">
              <span><CornerDownLeft size={11} /> Select</span>
              <span>↑↓ Navigate</span>
              <span>Esc Close</span>
            </div>
          </div>
        </div>
      )}
      <QrModal open={qrOpen} onClose={() => setQrOpen(false)} />
    </>
  )
}
