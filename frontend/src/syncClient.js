// Real-Time Desktop <-> Mobile Sync Client (Backed by 100% Python /api/sync/state + BroadcastChannel)
const CLIENT_ID = typeof crypto !== 'undefined' && crypto.randomUUID
  ? crypto.randomUUID().slice(0, 12)
  : String(Math.random()).slice(2, 14)

const THEME_KEY = 'flowing.settings.theme'
const PREFS_KEY = 'flowing.preferences'
const PINNED_KEY = 'flowing.pinnedProjects.v1'
const TAGS_KEY = 'flowing.projectTags.v1'

let lastVersion = 0
let lastLibraryVersion = 0
let channel = null
try {
  if (typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel('flowing-graphia-sync')
  }
} catch {}

export function broadcastProjectEvent(type, projectId = null, extra = {}) {
  const event = { type, project_id: projectId, ...extra, client_id: CLIENT_ID, at: Date.now() }
  try { channel?.postMessage({ type: 'project-event', event }) } catch {}
  window.dispatchEvent(new CustomEvent('fg-library-changed', { detail: event }))
  if (type === 'cleared') {
    pushSyncPatch({ active_project_id: '' })
  }
}

export function pushSyncPatch(patch) {
  const payload = { ...patch, client_id: CLIENT_ID }
  try { channel?.postMessage({ type: 'sync-patch', payload }) } catch {}
  return fetch('/api/sync/state', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
    .then(r => (r.ok ? r.json() : null))
    .then(data => {
      if (data?.version) lastVersion = Math.max(lastVersion, data.version)
      return data
    })
    .catch(() => null)
}

export function applyRemoteState(state, onProjectSync) {
  if (!state) return
  if (state.theme) {
    const cur = document.documentElement.getAttribute('data-theme') || 'light'
    if (cur !== state.theme) {
      document.documentElement.setAttribute('data-theme', state.theme)
      try { localStorage.setItem(THEME_KEY, state.theme) } catch {}
      window.dispatchEvent(new CustomEvent('fg-theme-changed', { detail: state.theme }))
    }
  }
  if (state.preferences && Object.keys(state.preferences).length > 0) {
    try {
      const cur = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}')
      const merged = { ...cur, ...state.preferences }
      if (JSON.stringify(cur) !== JSON.stringify(merged)) {
        localStorage.setItem(PREFS_KEY, JSON.stringify(merged))
        if ('uiDensity' in merged) document.documentElement.setAttribute('data-density', merged.uiDensity || 'default')
        if ('reduceMotion' in merged) document.documentElement.setAttribute('data-reduce-motion', merged.reduceMotion ? 'true' : 'false')
        window.dispatchEvent(new CustomEvent('fg-prefs-changed', { detail: merged }))
      }
    } catch {}
  }
  if (Array.isArray(state.pinned)) {
    try {
      const prev = localStorage.getItem(PINNED_KEY)
      const next = JSON.stringify(state.pinned)
      if (prev !== next) localStorage.setItem(PINNED_KEY, next)
    } catch {}
  }
  if (state.tags && typeof state.tags === 'object') {
    try {
      const prev = localStorage.getItem(TAGS_KEY)
      const next = JSON.stringify(state.tags)
      if (prev !== next) localStorage.setItem(TAGS_KEY, next)
    } catch {}
  }
  if (state.active_project_id && onProjectSync) {
    onProjectSync(state.active_project_id)
  } else if (state.active_project_id === '' && onProjectSync) {
    onProjectSync(null)
  }
}

export function startRealtimeSync({ onProjectSync, onProjectEvent, onSyncStatus }) {
  let stopped = false

  async function pull(force = false) {
    if (stopped) return
    try {
      const res = await fetch('/api/sync/state', { cache: 'no-store' })
      if (!res.ok) return
      const data = await res.json()
      if (stopped) return
      onSyncStatus?.('synced')
      if (force) {
        lastVersion = Math.max(lastVersion, data.version || 0)
        lastLibraryVersion = Math.max(lastLibraryVersion, data.library_version || 0)
        applyRemoteState(data, onProjectSync)
        return
      }
      if ((data.library_version || 0) > lastLibraryVersion) {
        lastLibraryVersion = data.library_version
        const ev = data.last_event || { type: 'changed', project_id: null }
        window.dispatchEvent(new CustomEvent('fg-library-changed', { detail: ev }))
        onProjectEvent?.(ev)
      }
      if (data.version > lastVersion && data.last_client !== CLIENT_ID) {
        lastVersion = Math.max(lastVersion, data.version || 0)
        applyRemoteState(data, onProjectSync)
      }
    } catch {
      onSyncStatus?.('offline')
    }
  }

  pull(true)
  const timer = setInterval(() => pull(false), 1500)

  function onFocus() { pull(false) }
  function onThemeChange(e) { if (e.detail) pushSyncPatch({ theme: e.detail }) }
  function onPrefsChange(e) { if (e.detail && typeof e.detail === 'object') pushSyncPatch({ preferences: e.detail }) }
  function onBroadcast(ev) {
    if (ev.data?.type === 'sync-patch' && ev.data.payload?.client_id !== CLIENT_ID) {
      applyRemoteState(ev.data.payload, onProjectSync)
    } else if (ev.data?.type === 'project-event' && ev.data.event?.client_id !== CLIENT_ID) {
      window.dispatchEvent(new CustomEvent('fg-library-changed', { detail: ev.data.event }))
      onProjectEvent?.(ev.data.event)
    }
  }

  window.addEventListener('focus', onFocus)
  window.addEventListener('fg-theme-changed', onThemeChange)
  window.addEventListener('fg-prefs-changed', onPrefsChange)
  channel?.addEventListener('message', onBroadcast)

  return () => {
    stopped = true
    clearInterval(timer)
    window.removeEventListener('focus', onFocus)
    window.removeEventListener('fg-theme-changed', onThemeChange)
    window.removeEventListener('fg-prefs-changed', onPrefsChange)
    channel?.removeEventListener('message', onBroadcast)
  }
}

export function registerPwa() {
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {})
    })
  }
}
