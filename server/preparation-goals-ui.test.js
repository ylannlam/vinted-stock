import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {parseHTML} from 'linkedom'
import {Module,createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {parisDay} from '../src/lib/publications.js'

test('« Répartir pour tous » transmet à chaque groupe de trois comptes les robes déjà données aux groupes précédents',async()=>{
 const file=fileURLToPath(import.meta.url),require=createRequire(file)
 const {window}=parseHTML('<html><body><main id="root"></main></body></html>')
 globalThis.window=window;globalThis.document=window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true
 const id=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0'),lot=n=>'20000000-0000-4000-8000-'+String(n).padStart(12,'0')
 const accounts=[1,2,3,4,5,6,7].map(n=>({account:'c'+n,login:'Compte '+n,size:'M',needed:1,pending:0,drafts:0,request_id:lot(n)}))
 // c1 and c3 receive the same dress, c2 fails, c4 receives another one, c5 and c6 nothing.
 const given={c1:[id(1)],c3:[id(1)],c4:[id(2)],c5:[],c7:[id(3)]}
 const calls=[]
 globalThis.preparationRequest=async(method,body)=>{
   if(body?.action==='warm-listings')return {ready:true}
   if(body?.action==='distribute-today'){
     // As sent on the wire: the screen keeps counting in the same object afterwards.
     calls.push(JSON.parse(JSON.stringify(body)))
     return body.accounts.map(({account,request_id})=>account==='c2'?{account,error:'Le planning a changé. Actualise les quantités.'}
       :{account,quantity:1,assigned:(given[account]||[]).length,missing:1-(given[account]||[]).length,lot:request_id,...(given[account]?{product_ids:given[account]}:{})})
   }
   assert.equal(method,'GET')
   return {day:parisDay(),accounts}
 }
 const {act,createElement}=require('react'),{createRoot}=require('react-dom/client'),root=createRoot(document.getElementById('root'))
 const button=name=>[...document.querySelectorAll('button')].find(e=>e.textContent.startsWith(name))
 try{
   const compiled=await build({entryPoints:[fileURLToPath(new URL('../src/components/PreparationGoals.jsx',import.meta.url))],
     bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',packages:'external',loader:{'.css':'empty'},
     plugins:[{name:'api-fixture',setup(b){
       b.onResolve({filter:/^(\.\.\/lib|\.)\/api$/},()=>({path:'api',namespace:'fixture'}))
       b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const catalogRequest=globalThis.preparationRequest'}))
     }}]})
   const mod=new Module(file);mod.paths=Module._nodeModulePaths(fileURLToPath(new URL('..',import.meta.url)));mod._compile(compiled.outputFiles[0].text,file)
   await act(async()=>root.render(createElement(mod.exports.default)))
   assert.match(button('Répartir pour tous').textContent,/7/)
   await act(async()=>button('Répartir pour tous').click())
   for(let i=0;i<40&&(calls.length<3||button('Répartition en cours'));i++)await act(async()=>{await new Promise(r=>setTimeout(r,10))})
   assert.deepEqual(calls.map(c=>c.accounts.map(a=>a.account)),[['c1','c2','c3'],['c4','c5','c6'],['c7']])
   // The first group has nothing to report; the next ones carry the counters of everything given before them.
   assert.equal('taken' in calls[0],false)
   assert.deepEqual(calls[1].taken,{[id(1)]:2})
   assert.deepEqual(calls[2].taken,{[id(1)]:2,[id(2)]:1})
 }finally{
   await act(async()=>root.unmount())
   delete globalThis.window;delete globalThis.document;delete globalThis.preparationRequest;delete globalThis.IS_REACT_ACT_ENVIRONMENT
 }
})
