import { useEffect, useRef, useState } from 'react'
import { post } from './Projects'
import { processImage } from './Automatic'
import { gridDefaults, preferences } from './Preferences'
import { Field } from './Manual'

export function useWorkspace(image,page,system,save,settings) {
  const [defaults] = useState(gridDefaults)
  const grid = page?.grid || defaults
  const guides = page?.guides || []
  const background = page?.background || preferences().defaultBackground || 'original'
  const [geometry,setGeometry] = useState(null)
  const [mask,setMask] = useState(null)
  const [tool,arm] = useState('')
  const [draft,setDraft] = useState(null)
  const drag = useRef(null)
  const [capture,setCapture] = useState(null)
  const [message,setMessage] = useState('')
  const [layer,setLayer] = useState(null)
  const measurements = page?.measurements || []
  const active = measurements.filter(m=>m.system===system?.id)
  const parameters = () => ({system:{...system,width:image.width,height:image.height},guides,grid})
  useEffect(()=>{
    setLayer(null)
    if (!system || !active.length) return
    const controller = new AbortController()
    post('layer',{...parameters(),measurements:active},controller.signal)
      .then(r=>r.json()).then(data=>{if (!controller.signal.aborted) setLayer(data)})
      .catch(e=>{if (!controller.signal.aborted) setMessage(e.message)})
    return ()=>controller.abort()
  },[page?.measurements,system])
  useEffect(()=>{setCapture(null);setMessage('');arm('')},[system?.id,page?.revision])
  async function snap(pixel,scale) {
    if (!grid.snap || !system) return pixel
    const tol = preferences().snapTolerance || 8
    const response = await post('layer',{...parameters(),pixel,tolerance:tol/scale})
    return response.json()
  }
  function measure(kind,original=null) {
    arm('')
    setMessage('')
    setCapture(kind ? {kind,original,points:[]} : null)
  }
  async function commit(points) {
    const item={points,kind:capture.kind,visible:true,system:system.id}
    try {
      const response = await post('layer',{...parameters(),measurements:[item]})
      const {labels,errors} = await response.json()
      if (errors[0]) { setMessage(labels[0]); return }
      save({measurements:capture.original ? measurements.map(m=>m===capture.original?item:m) : [...measurements,item]})
      setMessage(labels[0])
      setCapture(null)
    } catch(e) {setMessage(e.message)}
  }
  async function vertex(pixel,scale) {
    try {
      const points=[...capture.points,await snap(pixel,scale)]
      if (points.length===(capture.kind==='distance'?2:capture.kind==='angle'?3:200)) await commit(points)
      else setCapture({...capture,points})
    } catch(e) {setMessage(e.message)}
  }
  useEffect(() => {
    setGeometry(null)
    if (!system || !(grid.visible || grid.checker)) return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const response = await post('overlay',{system:{...system,width:image.width,height:image.height},grid},controller.signal)
        const data = await response.json()
        if (!controller.signal.aborted) setGeometry(data)
      } catch (e) { if (!controller.signal.aborted) setGeometry({warnings:[e.message]}) }
    },100)
    return () => {clearTimeout(timer); controller.abort()}
  },[system,grid])
  useEffect(() => {
    setMask(null)
    if (background !== 'filtered') return
    const controller = new AbortController()
    const timer = setTimeout(() => processImage(image,{...settings,method:'mask'},'extraction',controller.signal)
      .then(data => { if (!controller.signal.aborted) setMask(data) })
      .catch(e => { if (!controller.signal.aborted) setMask({error:e.message}) }),180)
    return () => {clearTimeout(timer); controller.abort()}
  },[background,settings,page?.cleaning])

  function change(index,patch) {
    save({guides:guides.map((g,i) => i===index ? {...g,...patch} : g)})
  }
  function move([x,y],end=false) {
    const {axis,index} = drag.current
    const position = Math.min((axis==='x' ? image.width : image.height)-1,Math.max(0,axis==='x'?x:y))
    const patch = axis==='angle' ? {position,anchor:Math.max(0,Math.min(image.width-1,x)),angle:guides[index]?.angle??45} : {position}
    if (!end) {setDraft({index,...patch}); return}
    if (index === guides.length) save({guides:[...guides,{axis,...patch,visible:true}]})
    else change(index,patch)
    cancel()
    arm('')
  }
  function cancel() {drag.current=null; setDraft(null)}
  function start(event,point) {
    if (point[0]<0 || point[1]<0 || point[0]>=image.width || point[1]>=image.height) return false
    const id = event.target.dataset.guide
    if (!tool && id == null) return false
    const index = id == null ? guides.length : Number(id)
    drag.current = {index,axis:guides[index]?.axis || tool}
    move(point)
    return true
  }
  const display = [...guides]
  if (draft && drag.current) display[draft.index] = {...drag.current,...draft,visible:true}
  return {capture,measure,measurements,active,layer,commit,vertex,snap,message,setMessage,grid,guides,display,geometry,background,mask,tool,arm,drag,start,move,cancel,change,save}
}

export function WorkspaceLayer({ workspace:w, image, view, editable }) {
  const {grid,geometry,mask} = w
  const {width,height} = image
  const {x,y,scale} = view
  return <>
    {mask?.processed && <img alt="Filtered background" src={mask.processed} style={{
      left:x+mask.box[0]*scale,top:y+mask.box[1]*scale,
      width:(mask.box[2]-mask.box[0])*scale,height:(mask.box[3]-mask.box[1])*scale}}/>}
    <svg className="workspace-layer" viewBox={`0 0 ${width} ${height}`}
      style={{left:x,top:y,width:width*scale,height:height*scale}}>
      {[geometry?.lines,geometry?.axes].map((lines,i) => (i ? grid.checker : grid.visible) &&
        lines?.map((points,j) => <polyline key={i+'-'+j} points={points.join(' ')} fill="none"
          stroke={i ? (preferences().checkerColor || '#da4276') : grid.color} opacity={i ? .95 : .55}
          strokeWidth={i ? (preferences().checkerWidth || 2.5) : 1} vectorEffect="non-scaling-stroke" />))}
      {[...w.active,w.capture].map((m,i)=>m && m.visible!==false && <g key={i} stroke="#975086" strokeWidth={2/scale}>
        <polyline points={m.points.map(p=>p.join(',')).join(' ')+(m.kind==='area' && m.points.length>2?' '+m.points[0].join(','):'')} fill={m.kind==='area'?'#d790ca33':'none'}/>
        {m.points.map(([a,b],j)=><circle key={j} cx={a} cy={b} r={3/scale} fill="white"/>)}
        {m.points.length>0 && <text x={m.points[0][0]} y={m.points[0][1]-7/scale} stroke="none" fill="#732959" fontSize={14/scale}>{i+1}</text>}
      </g>)}
      {w.display.map(({axis,position,visible,anchor,angle},i) => visible && (axis==='angle' ?
        <line key={i} data-guide={i} x1={-width-height} x2={width+height} y1="0" y2="0"
          transform={`translate(${anchor} ${position}) rotate(${angle})`}
          vectorEffect="non-scaling-stroke" stroke="#007e81" strokeWidth="2" strokeDasharray="7 3"
          style={{pointerEvents:editable?'stroke':'none',cursor:'move'}}/> :
        <line key={i} data-guide={i} x1={axis==='x'?position:0} x2={axis==='x'?position:width}
          y1={axis==='y'?position:0} y2={axis==='y'?position:height} vectorEffect="non-scaling-stroke"
          stroke="#007e81" strokeWidth="2" strokeDasharray="7 3"
          style={{pointerEvents:editable?'stroke':'none',cursor:axis==='x'?'ew-resize':'ns-resize'}} />))}
    </svg>
  </>
}

export function WorkspaceTools({ workspace:w, image }) {
  const {grid,save} = w
  const change = patch => save({grid:{...grid,...patch}})
  return <div className="workspace-tools">
    <label>Background<select value={w.background} onChange={e => save({background:e.target.value})}>
      <option value="original">Original</option><option value="filtered">Filtered</option>
      <option value="hidden">Hidden</option></select></label>
    {w.background==='filtered' && <small>{w.mask?.error || 'Uses Image Processing settings in the selected region.'}</small>}
    <label><input type="checkbox" checked={grid.checker} onChange={e => change({checker:e.target.checked})}/>Axes Checker</label>
    <label><input type="checkbox" checked={grid.visible} onChange={e => change({visible:e.target.checked})}/>Grid</label>
    {grid.checker && <small>Pink lines show zero or reference axes. Check alignment against known ticks.</small>}
    {w.geometry?.warnings.map(note => <p key={note} role="alert">{note}</p>)}
    <label><input type="checkbox" checked={!!grid.snap} onChange={e=>change({snap:e.target.checked})}/>Snap new points to visible guides and grid (8 px)</label>
    <details><summary>Measurements ({w.active.length})</summary>
      <small>Set matching X and Y units in Calibration. Click vertices in order. Edit replaces the vertices. Area closes the last edge.</small>
      {['distance','angle','area'].map(kind=><button key={kind} disabled={w.measurements.length>=100}
        onClick={()=>w.measure(kind)}>{kind}</button>)}
      {w.active.map((m,i)=><div key={i}>
        <label><input type="checkbox" checked={m.visible} onChange={()=>save({
          measurements:w.measurements.map(v=>v===m?{...v,visible:!v.visible}:v)})}/>
          {i+1} · {m.kind} · {w.layer?.labels[i]}</label>
        <button onClick={()=>w.measure(m.kind,m)}>Edit</button>
        <button className="danger" onClick={()=>save({measurements:w.measurements.filter(v=>v!==m)})}>Delete</button>
      </div>)}
    </details>
    <details><summary>Grid settings</summary>
      {['x','y'].map(axis => <label key={axis}>{axis.toUpperCase()} step
        <Field type="number" step="any" min="0" value={grid[axis]}
          commit={v => Number(v)>0 && change({[axis]:Number(v)})}/></label>)}
      <label>Color<input type="color" value={grid.color} onChange={e => change({color:e.target.value})}/></label>
      <small>Data units, log decades, date seconds or polar radius and angle. Up to 250 per axis.</small>
    </details>
    <details onToggle={e => {if (!e.currentTarget.open) w.arm('')}}><summary>Guidelines ({w.guides.length})</summary>
      <small>Choose a direction and click the image. Drag lines in Pan mode. Positions use image pixels.</small>
      {['x','y','angle'].map(axis => <button key={axis} disabled={w.guides.length>=100}
        className={w.tool===axis?'mode':''} onClick={() => {w.measure(null);w.arm(w.tool===axis?'':axis)}}>
        {axis==='x'?'Vertical':axis==='angle'?'Angled':'Horizontal'}</button>)}
      {w.guides.map((g,i) => <div className="guide-row" key={i}>
        <input type="checkbox" aria-label="Show guide" checked={g.visible} onChange={e=>w.change(i,{visible:e.target.checked})}/>
        {g.axis==='angle' && <label>Degrees<Field type="number" value={g.angle} commit={v=>Math.abs(+v)<=360 && w.change(i,{angle:+v})}/></label>}
        {g.axis==='angle'?'Y':g.axis.toUpperCase()}<Field type="number" aria-label="Pixel position" value={g.position} commit={v => {
          if (+v>=0 && +v<(g.axis==='x'?image.width:image.height)) w.change(i,{position:+v})
        }}/>
        <button className="danger" onClick={()=>save({guides:w.guides.filter((_,j)=>i!==j)})}>Delete</button>
      </div>)}
    </details>
  </div>
}

export function Detect({ image,edit }) {
  const [candidate,set] = useState(null)
  const [bounds,update] = useState(['','','',''])
  const [error,warn] = useState('')
  async function detect() {
    warn('')
    try { set(await processImage(image,{},'axes')) }
    catch(e) { warn(e.message) }
  }
  return <>
    <button onClick={detect}>Detect axes</button>
    {error && <p role="alert">{error}</p>}
    {candidate && <div className="reference">
      <small>Check the proposed intersection, positive X and positive Y pixels. Adjust manually if uncertain. Enter corresponding tick bounds.</small>
      <p>{candidate.map(pair=>'('+pair.join(', ')+')').join(' ')}</p>
      {['Left X','Right X','Bottom Y','Top Y'].map((label,i)=><label key={i}>{label}
        <input value={bounds[i]} onChange={e=>update(bounds.map((v,j)=>i===j?e.target.value:v))}/></label>)}
      <button disabled={bounds.some(v=>!v.trim())} onClick={()=>{
        edit({points:candidate.map(([x,y],slot)=>({slot,x,y,a:bounds[slot===1?1:0],b:bounds[slot===2?3:2]}))})
        set(null)
      }}>Confirm and replace references</button>
      <button onClick={()=>set(null)}>Cancel</button>
    </div>}
  </>
}
