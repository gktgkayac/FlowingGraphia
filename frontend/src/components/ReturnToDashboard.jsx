import { Link } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'

export default function ReturnToDashboard() {
  return <Link className="return" to="/"><ArrowLeft size={18} />Return to Dashboard</Link>
}

export function ReturnToStudio() {
  return <Link className="return" to="/studio"><ArrowLeft size={18} />Return to Studio</Link>
}
