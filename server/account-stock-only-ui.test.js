import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {parseHTML} from 'linkedom'
import {Module,createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {parisDay} from '../src/lib/publications.js'

test('répartition : la case « Stock seulement » montre le réglage du compte, l’enregistre, et revient en arrière si l’enregistrement échoue',async()=>{
 const file=fileURLToPath(import.meta.url),require=createRequire(file)
 const {window}=parseHTML('<html><body><main id="root"></main></body></html>')
 globalThis.window=window;globalThis.document=window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true
 const lot=n=>'20000000-0000-4000-8000-'+String(n).padStart(12,'0')
 const accounts=[{account:'c1',login:'Compte 1',size:'',needed:1,pending:0,drafts:0,request_id:lot(1),stock_only:true},{account:'c2',login:'Compte 2',size:'M',needed:1,pending:0,drafts:0,request_id:lot(2),stock_only:false}]
 const calls=[];let fail=false
 globalThis.preparationRequest=async(method,body)=>{
   if(body?.action==='warm-listings')return {ready:true}
   if(body?.action==='account-stock'){
     calls.push(JSON.parse(JSON.stringify(body)))
     if(fail)throw new Error('Enregistrement impossible.')
     accounts.find(a=>a.account===body.account).stock_only=body.only
     return {account:body.account,stock_only:body.only}
   }
   assert.equal(method,'GET')
   return {day:parisDay(),accounts:accounts.map(a=>({...a}))}
 }
 const {act,createElement}=require('react'),{createRoot}=require('react-dom/client'),root=createRoot(document.getElementById('root'))
 const boxes=()=>[...document.querySelectorAll('input[type=checkbox]')].filter(e=>e.closest('label')?.textContent.includes('Stock seulement'))
 const wait=async()=>{for(let i=0;i<10;i++)await act(async()=>{await new Promise(r=>setTimeout(r,5))})}
 // Comme dans un navigateur : la case change d'état, puis l'écran en est prévenu.
 const tick=async box=>{await act(async()=>{box.checked=!box.checked;box.dispatchEvent(new window.Event('click',{bubbles:true}))});await wait()}
 try{
   const compiled=await build({entryPoints:[fileURLToPath(new URL('../src/components/PreparationGoals.jsx',import.meta.url))],
     bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',packages:'external',loader:{'.css':'empty'},
     plugins:[{name:'api-fixture',setup(b){
       b.onResolve({filter:/^(\.\.\/lib|\.)\/api$/},()=>({path:'api',namespace:'fixture'}))
       b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const catalogRequest=globalThis.preparationRequest'}))
     }}]})
   const mod=new Module(file);mod.paths=Module._nodeModulePaths(fileURLToPath(new URL('..',import.meta.url)));mod._compile(compiled.outputFiles[0].text,file)
   await act(async()=>root.render(createElement(mod.exports.default)))
   await wait()
   assert.deepEqual(boxes().map(b=>b.checked),[true,false],'une case par compte, cochée selon le réglage gardé')
   // Un compte « stock seulement » sans taille n'est pas signalé : il prend toutes les tailles du rayon.
   const text=()=>document.body.textContent
   assert.ok(!text().includes('Taille à renseigner')&&!text().includes('pas de taille'));assert.ok(text().includes('Toutes'))
   await tick(boxes()[1])
   assert.deepEqual(calls,[{action:'account-stock',account:'c2',only:true}])
   assert.deepEqual(boxes().map(b=>b.checked),[true,true])
   await tick(boxes()[0])
   assert.deepEqual(calls[1],{action:'account-stock',account:'c1',only:false})
   assert.deepEqual(boxes().map(b=>b.checked),[false,true])
   assert.ok(text().includes('Taille à renseigner'),'décoché, le compte a de nouveau besoin d’une taille')
   // Échec : la case revient à son état d'avant et le compte affiche l'erreur.
   fail=true
   await tick(boxes()[0])
   assert.deepEqual(calls[2],{action:'account-stock',account:'c1',only:true})
   assert.deepEqual(boxes().map(b=>b.checked),[false,true])
   assert.match([...document.querySelectorAll('[role=alert]')].map(e=>e.textContent).join(' | '),/Enregistrement impossible/)
 }finally{
   await act(async()=>root.unmount())
   delete globalThis.window;delete globalThis.document;delete globalThis.preparationRequest;delete globalThis.IS_REACT_ACT_ENVIRONMENT
 }
})
