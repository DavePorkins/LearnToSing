import { createRoot } from 'react-dom/client'
import { App } from './ui/App'
import './ui/styles.css'

const root = document.getElementById('root')
if (!root) throw new Error('Missing application root')
createRoot(root).render(<App />)

const { hostname, protocol } = window.location
const local = hostname === 'localhost' || hostname.endsWith('.localhost') || hostname === '127.0.0.1' || hostname === '[::1]'
if (import.meta.env.PROD && 'serviceWorker' in navigator && (protocol === 'https:' || local)) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(import.meta.env.BASE_URL + 'sw.js', { updateViaCache: 'none' })
      .catch(error => console.error('LearnToSing service worker registration failed', error))
  }, { once: true })
}
