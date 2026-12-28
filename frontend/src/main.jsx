import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App'
import './tokens.css'
import './styles.css'
import './controls.css'
import './mobile.css'
import { registerPwa } from './syncClient'

registerPwa()

createRoot(document.getElementById('root')).render(
  <BrowserRouter><App /></BrowserRouter>
)
