import React from 'react'
import ReactDOM from 'react-dom/client'
import {lazy, Suspense} from 'react'
import {PageBoundary,reloadStaleScreen} from './components/WorkspaceUI'
import './index.css'
import './workspace.css'
import './menu.css'
import './motion.css'

import {startPhotoCache} from './lib/photoCache'
import {connectPhotoBridge} from './lib/chatPhotoExtension'
connectPhotoBridge()
// Des photos d'annonces « Poster » en cours de création dans ChatGPT : leur suivi reprend, quelle que soit la page ouverte.
try{if(localStorage.getItem('stock-vinted:rival-jobs'))import('./lib/rivalPhotos').then(m=>m.resumeRivalPhotos()).catch(()=>{})}catch{}
if(import.meta.env.PROD)startPhotoCache()
window.addEventListener('vite:preloadError',event=>{if(reloadStaleScreen(event.payload))event.preventDefault()})

const App=lazy(()=>import('./App'))

function Entry() {
  return <PageBoundary>
    <Suspense fallback={<p role="status" className="app-loading p-8 text-center text-gray-500">Chargement de Stock Vinted…</p>}>
      <App/>
    </Suspense>
  </PageBoundary>
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <Entry />
  </React.StrictMode>
)
