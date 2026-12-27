import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App'
import './tokens.css'
import './styles.css'
import './controls.css'

createRoot(document.getElementById('root')).render(
  <BrowserRouter><App /></BrowserRouter>
)
