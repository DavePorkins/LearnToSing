import { createRoot } from 'react-dom/client'
import { App } from './ui/App'
import { initPwaServiceWorker } from './ui/pwaUpdate'
import './ui/styles.css'

const root = document.getElementById('root')
if (!root) throw new Error('Missing application root')
createRoot(root).render(<App />)

initPwaServiceWorker()
