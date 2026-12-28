import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import {
  Camera, Check, Cloud, CloudOff, Download, FileBarChart2, FolderKanban,
  Home, LineChart, Moon, ScanLine, SlidersHorizontal, Sun, Wand2,
} from 'lucide-react'
import { previewFile } from '../pages/Projects'
import { emptyPage } from '../pages/Calibration'

const THEME_KEY = 'flowing.settings.theme'
const THEMES = [
  { id: 'light', group: 'Day', name: 'Porcelain', bg: '#f6f6f3', dot: '#4c3b99' },
  { id: 'sage', group: 'Day', name: 'Paper Sage', bg: '#f3f5f1', dot: '#2c6e49' },
  { id: 'obsidian', group: 'Night', name: 'Obsidian', bg: '#0e1017', dot: '#8b7cf6' },
  { id: 'forest', group: 'Night', name: 'Midnight Forest', bg: '#0b1310', dot: '#34d399' },
  { id: 'espresso', group: 'Night', name: 'Warm Espresso', bg: '#15110e', dot: '#e09f5a' },
  { id: 'amoled', group: 'Night', name: 'AMOLED Pitch', bg: '#000000', dot: '#38bdf8' },
]

const BOTTOM_TABS = [
  { label: 'Studio', to: '/studio', match: ['/studio', '/diagrams', '/new'], icon: ScanLine },
  { label: 'Smart', to: '/smart', match: ['/smart'], icon: Wand2 },
  { label: 'Explorer', to: '/data', match: ['/data', '/charts', '/exports'], icon: LineChart },
  { label: 'Reports', to: '/reports', match: ['/reports'], icon: FileBarChart2 },
  { label: 'Library', to: '/projects', match: ['/projects', '/open'], icon: FolderKanban },
]

const ROUTE_TITLES = {
  '': 'Flowing Graphia',
  '/dashboard': 'Flowing Graphia',
  '/studio': 'Studio',
  '/diagrams': 'Studio',
  '/new': 'Studio',
  '/smart': 'Smart Method',
  '/data': 'Data Explorer',
  '/charts': 'Data Explorer',
  '/exports': 'Export Studio',
  '/reports': 'Reports',
  '/projects': 'Library',
  '/open': 'Library',
  '/settings': 'Settings',
  '/download': 'Download App',
}

export default function MobileNav({ image, setImage, project, syncStatus = 'synced' }) {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const route = pathname.toLowerCase().replace(/\/$/, '')
  const [theme, setTheme] = useState(() => document.documentElement.getAttribute('data-theme') || 'light')
  const [themeOpen, setThemeOpen] = useState(false)
  const [installPrompt, setInstallPrompt] = useState(null)
  const camInput = useRef(null)
  const sheetRef = useRef(null)

  useEffect(() => {
    const obs = new MutationObserver(() => {
      setTheme(document.documentElement.getAttribute('data-theme') || 'light')
    })
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => obs.disconnect()
  }, [])

  useEffect(() => {
    function onBeforeInstall(e) {
      e.preventDefault()
      setInstallPrompt(e)
    }
    window.addEventListener('beforeinstallprompt', onBeforeInstall)
    return () => window.removeEventListener('beforeinstallprompt', onBeforeInstall)
  }, [])

  useEffect(() => {
    if (!themeOpen) return
    function onDown(e) {
      if (sheetRef.current && !sheetRef.current.contains(e.target)) setThemeOpen(false)
    }
    window.addEventListener('pointerdown', onDown)
    return () => window.removeEventListener('pointerdown', onDown)
  }, [themeOpen])

  function pickTheme(id) {
    setTheme(id)
    document.documentElement.setAttribute('data-theme', id)
    try { localStorage.setItem(THEME_KEY, id) } catch {}
    window.dispatchEvent(new CustomEvent('fg-theme-changed', { detail: id }))
    setThemeOpen(false)
  }

  async function onCameraCapture(file) {
    if (!file || !setImage) return
    try {
      const source = await previewFile(file, 1)
      project?.setRecord?.(null)
      setImage({ ...source, pages: { 1: emptyPage() } })
      navigate('/studio')
    } catch {}
  }

  async function triggerInstall() {
    if (!installPrompt) return
    installPrompt.prompt()
    await installPrompt.userChoice.catch(() => {})
    setInstallPrompt(null)
  }

  const activeTheme = THEMES.find(t => t.id === theme) || THEMES[0]
  const isNight = activeTheme.group === 'Night'
  const title = ROUTE_TITLES[route] || 'Flowing Graphia'

  return (
    <>
      {/* Native Mobile Top App Bar */}
      <header className="fg-mob-topbar" role="banner">
        <div className="fg-mob-top-left">
          <Link to="/" className="fg-mob-brand" aria-label="Home">
            <svg width="24" height="24" viewBox="0 0 32 32" fill="none" aria-hidden="true">
              <path d="M4 24.5H28" stroke="currentColor" strokeOpacity="0.22" strokeWidth="1.4" strokeLinecap="round" />
              <path d="M4.5 23.5C9.2 23.5 10.2 8 15.8 8C20.4 8 21.2 19 27.5 7.5" stroke="currentColor" strokeWidth="2.7" strokeLinecap="round" />
              <circle cx="15.8" cy="8" r="2.6" fill="var(--fg-surface)" stroke="currentColor" strokeWidth="2" />
              <circle cx="27.5" cy="7.5" r="2.2" fill="var(--fg-accent)" />
            </svg>
          </Link>
          <div className="fg-mob-title-wrap">
            <strong>{title}</strong>
            <span className={`fg-mob-sync ${syncStatus === 'synced' ? 'is-ok' : 'is-off'}`}>
              {syncStatus === 'synced' ? <Cloud size={10} /> : <CloudOff size={10} />}
              <span>{syncStatus === 'synced' ? 'Synced' : 'Local'}</span>
            </span>
          </div>
        </div>

        <div className="fg-mob-top-right">
          <input
            hidden
            ref={camInput}
            type="file"
            accept="image/*,.pdf"
            capture="environment"
            onChange={e => { onCameraCapture(e.target.files?.[0]); e.target.value = '' }}
          />
          {installPrompt && (
            <button type="button" className="fg-mob-icon-btn is-accent" onClick={triggerInstall} aria-label="Install App" title="Install App">
              <Download size={16} />
            </button>
          )}
          <button
            type="button"
            className="fg-mob-icon-btn"
            onClick={() => camInput.current?.click()}
            aria-label="Scan plot with camera"
            title="Camera Scan / Import"
          >
            <Camera size={17} />
          </button>
          <button
            type="button"
            className="fg-mob-icon-btn"
            onClick={() => setThemeOpen(v => !v)}
            aria-label="Switch theme"
            title={`Theme: ${activeTheme.name}`}
          >
            {isNight ? <Moon size={16} /> : <Sun size={16} />}
          </button>
          <Link
            to="/settings"
            className={`fg-mob-icon-btn${route === '/settings' ? ' is-active' : ''}`}
            aria-label="Settings"
          >
            <SlidersHorizontal size={16} />
          </Link>
        </div>
      </header>

      {/* Mobile Theme Bottom Sheet — Categorized Day / Night */}
      {themeOpen && (
        <div className="fg-mob-sheet-backdrop" onClick={() => setThemeOpen(false)}>
          <div className="fg-mob-sheet" ref={sheetRef} onClick={e => e.stopPropagation()}>
            <div className="fg-mob-handle" />
            <h3>Appearance Theme</h3>
            {['Day', 'Night'].map(group => (
              <div key={group} className="fg-mob-theme-group">
                <div className="fg-mob-theme-label">
                  {group === 'Day' ? <Sun size={12} aria-hidden="true" /> : <Moon size={12} aria-hidden="true" />}
                  <span>{group} Themes</span>
                </div>
                <div className="fg-mob-theme-grid">
                  {THEMES.filter(t => t.group === group).map(t => (
                    <button
                      key={t.id}
                      type="button"
                      className={`fg-mob-theme-pill${theme === t.id ? ' is-selected' : ''}`}
                      onClick={() => pickTheme(t.id)}
                    >
                      <span className="fg-mob-swatch" aria-hidden="true">
                        <i style={{ background: t.bg }} />
                        <i style={{ background: t.dot }} />
                      </span>
                      <span>{t.name}</span>
                      {theme === t.id && <Check size={14} />}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Floating Glass Mobile Bottom Tab Bar */}
      <nav className="fg-mob-tabbar" aria-label="Mobile navigation">
        {BOTTOM_TABS.map(({ label, to, match, icon: Icon }) => {
          const active = match.includes(route)
          const hasSession = to === '/studio' && !!image
          return (
            <Link key={to} to={to} className={`fg-mob-tab${active ? ' is-active' : ''}`} aria-current={active ? 'page' : undefined}>
              <span className="fg-mob-tab-ico">
                <Icon size={19} strokeWidth={active ? 2.25 : 1.85} />
                {hasSession && <i className={`fg-mob-tab-dot${project?.dirty ? ' is-dirty' : ''}`} />}
              </span>
              <span>{label}</span>
            </Link>
          )
        })}
      </nav>
    </>
  )
}
