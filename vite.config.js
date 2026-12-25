import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// The application module is loaded on demand by the entry point. Announcing it (and what it imports) in the page
// lets the browser fetch everything together instead of discovering it after the first script has run.
const preloadApp={name:'preload-app',transformIndexHtml:{order:'post',handler(html,ctx){
  if(!ctx.bundle||!/(^|[\\/])index\.html$/.test(ctx.filename))return html
  // L'accueil s'ouvre presque toujours en premier : son écran et celui qui le porte sont annoncés avec l'application,
  // au lieu d'être découverts l'un après l'autre (trois allers-retours avant la première lecture).
  const chunk=name=>Object.values(ctx.bundle).find(c=>c.type==='chunk'&&c.isDynamicEntry&&c.moduleIds.some(id=>id.replace(/\\/g,'/').endsWith(name)))
  const app=chunk('/src/App.jsx')
  if(!app)return html
  const first=[app,chunk('/src/components/ScalencyWorkspace.jsx'),chunk('/src/components/TodayHome.jsx')].filter(Boolean)
  return [...new Set(first.flatMap(c=>[c.fileName,...c.imports]))].filter(file=>file.endsWith('.js')&&!html.includes(file))
    .map(file=>({tag:'link',attrs:{rel:'modulepreload',crossorigin:true,href:'/'+file},injectTo:'head'}))
}}}

export default defineConfig({
  plugins: [react(),preloadApp],
  build: {
    rollupOptions: {
      input: {main:'index.html', preview:'preview.html', ylavint:'ylavint.html'},
      output: {
        manualChunks(id) {
          if (/\/node_modules\/(react|react-dom|scheduler)\//.test(id)) return 'react-vendor'
        },
      },
    },
  },
})
