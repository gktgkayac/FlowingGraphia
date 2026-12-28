import { useEffect, useRef, useState } from 'react'
import { Maximize2, Minimize2, QrCode, ShieldAlert, X } from 'lucide-react'

export default function QrModal({ open, onClose }) {
  const [qr, setQr] = useState(null)
  const [secsLeft, setSecsLeft] = useState(5)
  const [pct, setPct] = useState(100)
  const [fullscreen, setFullscreen] = useState(false)
  const deadlineRef = useRef(0)

  useEffect(() => {
    if (!open) {
      setFullscreen(false)
      return
    }
    let cancelled = false
    let refreshTimer = 0
    let tickTimer = 0

    async function fetchLiveQr() {
      try {
        const origin = window.location.origin
        const res = await fetch('/api/qr/live?base_url=' + encodeURIComponent(origin), { cache: 'no-store' })
        if (!res.ok || cancelled) return
        const data = await res.json()
        if (cancelled) return
        setQr(data)
        const rem = Math.max(400, Number(data.remaining_ms) || 5000)
        deadlineRef.current = Date.now() + rem
        refreshTimer = setTimeout(fetchLiveQr, rem + 80)
      } catch {
        if (!cancelled) refreshTimer = setTimeout(fetchLiveQr, 2000)
      }
    }

    fetchLiveQr()
    tickTimer = setInterval(() => {
      const left = Math.max(0, deadlineRef.current - Date.now())
      setSecsLeft(Math.max(1, Math.ceil(left / 1000)))
      setPct(Math.max(0, Math.min(100, (left / 5000) * 100)))
    }, 100)

    function onKey(e) {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)

    return () => {
      cancelled = true
      clearTimeout(refreshTimer)
      clearInterval(tickTimer)
      window.removeEventListener('keydown', onKey)
    }
  }, [open, onClose])

  if (!open) return null

  return (
    <div
      className={`fg-qr-backdrop${fullscreen ? ' is-full' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label="Live Dynamic QR Code"
      onClick={onClose}
    >
      <div className={`fg-qr-card${fullscreen ? ' is-full' : ''}`} onClick={e => e.stopPropagation()}>
        <div className="fg-qr-top">
          <div className="fg-qr-heading">
            <QrCode size={18} />
            <div>
              <strong>Canlı Mobil QR Bağlantısı</strong>
              <span>Telefonla okut → doğrudan canlı mobil görünüm açılır</span>
            </div>
          </div>
          <div className="fg-qr-top-btns">
            <button
              type="button"
              className="fg-qr-icon-btn"
              onClick={() => setFullscreen(v => !v)}
              title={fullscreen ? 'Tam ekrandan çık' : 'Tam ekran göster'}
              aria-label={fullscreen ? 'Exit fullscreen' : 'Fullscreen QR'}
            >
              {fullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
            </button>
            <button type="button" className="fg-qr-icon-btn" onClick={onClose} aria-label="Close">
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="fg-qr-frame">
          {qr?.qr_svg ? (
            <div className="fg-qr-svg" dangerouslySetInnerHTML={{ __html: qr.qr_svg }} />
          ) : (
            <div className="fg-qr-wait">Canlı QR oluşturuluyor…</div>
          )}
        </div>

        <div className="fg-qr-timer-wrap">
          <div className="fg-qr-timer-row">
            <span className="fg-qr-live-dot"><i /> CANLI · {secsLeft} sn sonra yenilenir</span>
            {qr?.token && <code>#{qr.token.slice(0, 6).toUpperCase()}</code>}
          </div>
          <div className="fg-qr-bar">
            <div className="fg-qr-bar-fill" style={{ width: `${pct}%` }} />
          </div>
        </div>

        <div className="fg-qr-shield">
          <ShieldAlert size={14} />
          <span>Ekran görüntüsü korumalı: Süresi dolan veya paylaşılan eski QR kodlar otomatik reddedilir.</span>
        </div>
      </div>
    </div>
  )
}
