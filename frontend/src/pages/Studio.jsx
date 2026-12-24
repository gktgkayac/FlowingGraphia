import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Hand, ImagePlus, Minus, Plus, Scan, Trash2 } from 'lucide-react'
import { Link, useLocation } from 'react-router-dom'
import ReturnToDashboard from '../components/ReturnToDashboard'
import './studio.css'
import Calibration, { emptyPage, pointLimit, useCalibration } from './Calibration'
import Manual, { Overlay, useManual } from './Manual'
import Automatic, { ExtractionOverlay, useAutomatic } from './Automatic'
import { ProjectBar, previewFile, changePage, WorkspaceHistory, pageData, restorePage, post } from './Projects'
import { useWorkspace, WorkspaceLayer, WorkspaceTools } from './Workspace'

function Viewport({ image, choose, loading, page, save, calibrating, digitizing, automatic, setTool }) {
  const auto = useAutomatic(image, automatic, page, save)
  function sourcePosition(e) {
    const rect = area.current.getBoundingClientRect()
    return [(e.clientX - rect.left - view.x) / view.scale, (e.clientY - rect.top - view.y) / view.scale]
  }
  const manual = useManual(page, image, digitizing, save)
  const system = digitizing && manual.curve ? manual.system : page?.systems[page.active]
  const workspace = useWorkspace(image,page,system,save,auto.settings)
  const [moving, setMoving] = useState(null)
  function edit(changes) {
    save({ systems: page.systems.map((s,i) => i === page.active ? { ...s, ...changes } : s) }, moving?.group)
  }
  const area = useRef(null)
  const drag = useRef(null)
  const [view, setView] = useState({ x: 0, y: 0, scale: 1 })
  const [cursor, setCursor] = useState(null)

  function center(fit) {
    const { clientWidth: w, clientHeight: h } = area.current
    const scale = fit ? Math.min((w - 32) / image.width, (h - 32) / image.height) : 1
    setView({ x: (w - image.width * scale) / 2, y: (h - image.height * scale) / 2, scale })
    setCursor(null)
  }

  useLayoutEffect(() => {
    if (!image) return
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
    function wheel(event) {
      if (!image) return
      event.preventDefault()
      if (manual.gesture.current || auto.drag.current || workspace.drag.current) return
      const rect = node.getBoundingClientRect()
      zoom(event.deltaY < 0 ? 1.2 : 1 / 1.2, event.clientX - rect.left, event.clientY - rect.top)
    }
    node.addEventListener('wheel', wheel, { passive: false })
    return () => node.removeEventListener('wheel', wheel)
  }, [image?.url])

  function move(event) {
    if (!image) return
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
  const px = cursor && Math.floor((cursor.x - view.x) / view.scale)
  const py = cursor && Math.floor((cursor.y - view.y) / view.scale)
  const inside = cursor && image && px >= 0 && py >= 0 && px < image.width && py < image.height
  const status = useCalibration(system, image, inside ? (cursor.x - view.x) / view.scale : null,
    inside ? (cursor.y - view.y) / view.scale : null)
  function step(factor) {
    zoom(factor, area.current.clientWidth / 2, area.current.clientHeight / 2)
  }

  return <><div className="viewer">
    <fieldset disabled={!image}>
      <button aria-label="Zoom out" onClick={() => step(0.8)}><Minus /></button>
      <span>{image ? Number((view.scale * 100).toFixed(2)) + '%' : '—'}</span>
      <button aria-label="Zoom in" onClick={() => step(1.25)}><Plus /></button>
      <button onClick={() => center(true)}><Scan />Fit</button>
      <button onClick={() => center(false)}>Reset 1:1</button>
      {image && <details className="layers">
        <summary>Layers & guides</summary>
        <WorkspaceTools workspace={workspace} image={image}/>
      </details>}
      {workspace.capture && <>
        <small>{workspace.capture.kind} · {workspace.capture.points.length} vertices</small>
        {workspace.capture.kind==='area' && <button disabled={workspace.capture.points.length<3}
          onClick={()=>workspace.commit(workspace.capture.points)}>Finish area</button>}
        <button onClick={()=>workspace.measure(null)}>Cancel measurement</button>
      </>}
      {workspace.message && <button onClick={()=>workspace.setMessage('')}>{workspace.message}</button>}
      {workspace.tool && <button onClick={()=>workspace.arm('')}>Cancel guide</button>}
    </fieldset>
    <div className={calibrating || digitizing || auto.action || workspace.capture || workspace.tool ? 'surface placing' : 'surface'} ref={area}
      onPointerDown={e => {
        if (!image || loading || e.button !== 0 || !e.isPrimary) return
        e.currentTarget.setPointerCapture(e.pointerId)
        if (workspace.capture && !e.shiftKey) {
          const [x,y]=sourcePosition(e)
          if (x>=0 && y>=0 && x<image.width && y<image.height) workspace.vertex([x,y],view.scale)
          return
        }
        if (!e.shiftKey && workspace.start(e,sourcePosition(e))) return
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
          const marker = e.target.dataset.marker
          const rect = area.current.getBoundingClientRect()
          const x = e.clientX - rect.left
          const y = e.clientY - rect.top
          if (marker !== undefined) {
            const point = system.points[marker]
            setMoving({ group:crypto.randomUUID(), index: Number(marker), dx: x - view.x - point.x * view.scale,
              dy: y - view.y - point.y * view.scale })
          } else if (workspace.grid.snap) {
            workspace.snap(sourcePosition(e),view.scale).then(([a,b])=>place(view.x+a*view.scale,view.y+b*view.scale))
              .catch(err=>workspace.setMessage(err.message))
          } else place(x, y)
          return
        }
        drag.current = { x: e.clientX, y: e.clientY }
      }}
      onPointerUp={e => workspace.drag.current ? workspace.move(sourcePosition(e),true) :
        auto.drag.current ? auto.move(...sourcePosition(e), true) : manual.finish(e, view.scale,workspace.snap)}
      onLostPointerCapture={() => { drag.current = null; setMoving(null); manual.cancel(); auto.stop(); workspace.cancel() }}
      onPointerMove={move} onPointerLeave={() => setCursor(null)}>
      {image ? <img hidden={!auto.draft && workspace.background==='hidden'} src={auto.displayURL} alt={image.filename} draggable={false}
        width={image.width} height={image.height}
        style={{ transform: `translate(${view.x}px,${view.y}px) scale(${view.scale})` }} />
        : <button className="drop" disabled={loading} onClick={choose}>
          <ImagePlus />Drop an image here
          <small>Choose a file or paste with Ctrl+V</small>
          <small>PNG · JPEG · BMP · TIFF · PDF</small>
        </button>}
      {image && <WorkspaceLayer workspace={auto.draft ? {...workspace,mask:null} : workspace} view={view} image={image} editable={!automatic && !digitizing && !calibrating}/>}
      {!automatic && system?.points.map((p,i) => <span key={p.slot} className="marker" data-marker={i}
        style={{ left: view.x + p.x * view.scale, top: view.y + p.y * view.scale }}>{p.slot + 1}</span>)}
      {automatic ? <ExtractionOverlay auto={auto} view={view} /> : <Overlay manual={manual} view={view} />}
      {workspace.grid.checker && !!workspace.geometry?.warnings.length &&
        <small className="axis-note">{workspace.geometry.warnings.join(' ')}</small>}
      {loading && <strong role="status">Loading image…</strong>}
    </div>
    <footer><span>{status.labels ? (system.mode === 'polar' ? 'R, θ' : 'X, Y') + ' · ' + status.labels.join('  /  ')
      : calibrating || digitizing ? 'Click to place · Shift-drag to pan' : 'Drag to pan · Scroll to zoom'}</span>
      <output>{inside ? `X ${px}  Y ${py} px` : 'X —  Y — px'}</output>
    </footer>
  </div>
    {calibrating && <Calibration image={image} page={page} save={save} edit={edit} status={status} />}
    {digitizing && <Manual manual={manual} page={page} />}
    {automatic && <Automatic auto={auto} mode={automatic} setTool={setTool} page={page} manual={manual} />}
  </>
}

export default function Studio({ image, setImage, project }) {
  const { state } = useLocation()
  const [tool, setTool] = useState(state?.tool || 'pan')
  const calibrating = !!image && tool === 'calibration'
  const digitizing = !!image && tool === 'manual'
  const automatic = image && ['auto', 'processing'].includes(tool) ? tool : null
  function save(page,group) {
    if (page.travel) return project.travel(page.travel)
    setImage(old => old?.url !== image.url ? old : ({ ...old,
      pages: { ...old.pages, [old.number]: changePage(old.pages[old.number],page,group) } }))
  }
  const [preserve,setPreserve] = useState(false)
  const input = useRef(null)
  const pending = useRef(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const choose = () => input.current.click()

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
          if (image.count!==source.count) throw new Error('Page counts differ. Use a matching source or disable preservation.')
          if (!window.confirm('Confirm the same full-frame plot on every page, in the same order, with no crop, padding, shift or rotation. Scale all references and captured points to the new resolution?')) return
          const pages = {}
          for (const [key,page] of Object.entries(image.pages)) {
            const current = Number(key)===image.number
            const active = Number(key)===source.number
            let oldPage,newPage
            try {
              oldPage = current ? image : await previewFile(image.file,Number(key),controller.signal)
              newPage = active ? source : await previewFile(file,Number(key),controller.signal)
              const response = await post('projects/remap/page',{
                before:[oldPage.width,oldPage.height],after:[newPage.width,newPage.height],page:pageData(page)
              },controller.signal)
              pages[key] = restorePage(await response.json())
            } finally {
              if (!current && oldPage) URL.revokeObjectURL(oldPage.url)
              if (!active && newPage) URL.revokeObjectURL(newPage.url)
            }
          }
          setImage({...source,pages,replacement:true})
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

  return <main className={calibrating ? 'studio calibrating' : digitizing || automatic ? 'studio digitizing' : 'studio'} onDragOver={e => e.preventDefault()}
    onDrop={e => { e.preventDefault(); open(e.dataTransfer.files[0]) }}>
    <div className="studio-head">
      <ReturnToDashboard /><h1>Digitization Studio</h1>
      {image && <WorkspaceHistory image={image} save={save} disabled={loading}/>}
      <ProjectBar project={project} image={image} showExplorer={false} />
      {error && <span role="alert">{error}</span>}
    </div>
    <input hidden ref={input} type="file" accept=".png,.jpg,.jpeg,.bmp,.tif,.tiff,.pdf"
      onChange={e => { open(e.target.files[0]); e.target.value = '' }} />
    <aside className="studio-tools">
      <h2>Source image</h2>
      <button className="primary" disabled={loading} onClick={choose}><ImagePlus />{image ? 'Replace' : 'Import image'}</button>
      {image && <label className="keep"><input type="checkbox" checked={preserve}
        onChange={e=>setPreserve(e.target.checked)}/>Keep calibration and points on replace</label>}
      <button className="danger" disabled={!image || loading} onClick={() => { if (project.discard()) { project.clear(); setPreserve(false); setError('') } }}><Trash2 />Remove</button>
      <h2>Tools</h2>
      <button className={!calibrating && !digitizing && !automatic ? 'mode' : ''} onClick={() => setTool('pan')}><Hand />Pan</button>
      <button disabled={!image} className={calibrating ? 'mode' : ''} onClick={() => setTool('calibration')}>Calibration</button>
      <button disabled={!image} className={digitizing ? 'mode' : ''} onClick={() => setTool('manual')}>Manual Digitization</button>
      <button disabled={!image} className={automatic === 'processing' ? 'mode' : ''} onClick={() => setTool('processing')}>Image Processing</button>
      <button disabled={!image} className={automatic === 'auto' ? 'mode' : ''} onClick={() => setTool('auto')}>Automatic Extraction</button>
      <Link className="smart-link" to="/smart">Smart Method Selection</Link>
      <Link className="explorer-link" to="/data">Data Explorer</Link>
    </aside>
    <Viewport key={image?.url} image={image} choose={choose} loading={loading}
      page={image?.pages[image.number]} save={save} calibrating={calibrating} digitizing={digitizing}
      automatic={automatic} setTool={setTool} />
    {!calibrating && !digitizing && !automatic && <aside>
      <h2>Image properties</h2>
      {image ? <>
        <dl>
          <dt>Filename</dt><dd>{image.filename}</dd>
          <dt>Format</dt><dd>{image.format}{image.format === 'PDF' && ' · 144 dpi'}</dd>
          <dt>Dimensions</dt><dd>{image.width} × {image.height} px</dd>
          <dt>File size</dt><dd>{image.size.toLocaleString()} bytes</dd>
        </dl>
        {image.count > 1 && <label>{image.format === 'PDF' ? 'Page' : 'Frame'}{' '}
          <select disabled={loading} value={image.number} onChange={e => open(image.file, Number(e.target.value), true)}>
            {Array.from({ length: image.count }, (_, i) => <option key={i}>{i + 1}</option>)}
          </select> of {image.count}
        </label>}
        <p>Pixel (0, 0) is at the top left.</p>
      </> : <p>No image loaded.</p>}
      <p>Local only. Save before closing this tab.</p>
    </aside>}
  </main>
}
