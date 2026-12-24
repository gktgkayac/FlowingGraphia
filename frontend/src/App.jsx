import { useEffect } from 'react'
import { Link, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import Studio from './pages/Studio'
import Preferences from './pages/Preferences'
import Projects, { useDocument, useProject } from './pages/Projects'
import Explorer from './pages/Explorer'
import Smart from './pages/Smart'
import Reports from './pages/Reports'
import { FilePlus2, FolderOpen, ScanLine, ChartSpline, Wand, FileChartColumn, Library, Settings2, Download } from 'lucide-react'
import ReturnToDashboard from './components/ReturnToDashboard'

const sections = [
  ['New Project','/new','#e7e1ff', FilePlus2],
  ['Open Project','/open','#d4f1e7', FolderOpen],
  ['Digitization Studio','/studio','#ffe3d2', ScanLine],
  ['Data Explorer','/data','#dcecff', ChartSpline],
  ['Smart Method Selection','/smart','#ffdfeb', Wand],
  ['Report Generator','/reports','#fff0c7', FileChartColumn],
  ['Project Library','/projects','#def0ce', Library],
  ['Settings','/settings','#e3e6f4', Settings2],
]

function Dashboard({ project }) {
  const navigate = useNavigate()
  function create(e) {
    e.preventDefault()
    if (project.discard()) { project.clear(); navigate('/studio') }
  }
  return <>
    <div className="utilities">
      <Link className="smart-link" to="/exports"><Download size={16}/>Export data</Link>
    </div>
    <div className="welcome">
      <h1>Flowing <em>Graphia</em></h1>
      <p>From curves to clarity.</p>
    </div>
    <nav aria-label="Workspace">
      {sections.map(([title,path,color,Icon]) => (
        <Link className="card" key={path} to={path} onClick={path==='/new'?create:undefined} style={{ '--tint': color }}>
          <span className="card-content">
            <Icon className="symbol" aria-hidden="true"/>
            <span>{title}</span>
          </span>
        </Link>
      ))}
    </nav>
  </>
}

export default function App() {
  const [image, setImage, travel] = useDocument()
  const project = useProject(image, setImage)
  project.travel = direction => travel(direction).catch(e=>project.setError(e.message))
  const { pathname } = useLocation()
  useEffect(() => {
    function shortcut(e) {
      if (!(e.ctrlKey || e.metaKey) || e.target.matches('input,select,textarea,[contenteditable]')) return
      if (!['/studio','/smart','/data','/exports'].includes(pathname)) return
      if (['z','y'].includes(e.key.toLowerCase())) {
        e.preventDefault()
        project.travel(e.shiftKey || e.key.toLowerCase()==='y'?'redo':'undo')
      }
    }
    window.addEventListener('keydown',shortcut)
    return () => window.removeEventListener('keydown',shortcut)
  })
  const url = image?.url
  useEffect(() => () => {
    if (url) URL.revokeObjectURL(url)
  }, [url])
  const route = pathname.toLowerCase().replace(/\/$/, '')
  if (route === '/reports') return <Reports image={image} project={project} />
  if (route === '/smart') return <Smart image={image} setImage={setImage} project={project} />
  if (['/settings','/templates','/palettes'].includes(route)) return <Preferences focus={route.slice(1)} />
  if (['/studio','/diagrams','/new'].includes(route)) return <Studio image={image} setImage={setImage} project={project} />
  if (route === '/projects' || route === '/open') return <Projects opening={route==='/open'} project={project} image={image} />
  if (['/data','/charts','/exports'].includes(route)) return <Explorer key={route} image={image}
    setImage={setImage} project={project} exporting={route === '/exports'} />
  return <>
    <main className="dashboard">
      <Routes>
        <Route path="/" element={<Dashboard project={project} />} />
        <Route path="/dashboard" element={<Dashboard project={project} />} />

        <Route path="*" element={<ReturnToDashboard/>} />
      </Routes>
    </main>
  </>
}
