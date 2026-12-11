import React from 'react'
import ReactDOM from 'react-dom/client'
import {lazy, Suspense} from 'react'
import {PageBoundary,reloadStaleScreen} from './components/WorkspaceUI'
import './index.css'
import './workspace.css'

import {connectPhotoBridge} from './lib/chatPhotoExtension'
connectPhotoBridge()
window.addEventListener('vite:preloadError',event=>{if(reloadStaleScreen(event.payload))event.preventDefault()})

const App=lazy(()=>import('./App'))

function Entry() {
  return <PageBoundary>
    <Suspense fallback={<p role="status" className="p-8 text-center text-gray-500">Chargement de Stock Vinted…</p>}>
      <App/>
    </Suspense>
  </PageBoundary>
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <Entry />
  </React.StrictMode>
)
