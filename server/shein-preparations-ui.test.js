import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {parseHTML} from 'linkedom'
import {Module,createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'

test('après le dépôt, Alicia reste sur le même compte et retrouve la fiche dans les photos déposées',async()=>{
 const file=fileURLToPath(import.meta.url),require=createRequire(file)
 const {window}=parseHTML('<html><body><main id="root"></main></body></html>')
 globalThis.window=window;globalThis.document=window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true
 const product={title:'Robe bleue',sizes:[{size:'L',availability:'available'}],last_checked_at:new Date().toISOString()}
 const row={id:'robe-b',sku:'SKU-B',account:'b',size_label:'L',product}
 let saved=false
 globalThis.preparationRequest=async(method,body,query)=>{
   if(method==='POST'){assert.equal(body.id,row.id);saved=true;return {status:'prepared'}}
   const q=new URLSearchParams(query)
   if(q.get('view')==='task')return {product,price:42,measures:[{name:'Buste',value:'98 cm'}]}
   const account=q.get('account')||'a',submitted=q.get('stage')==='submitted'
   const rows=account==='b'&&submitted===saved?[{...row,submitted_at:saved?'2026-12-01':null,draft_status:saved?'review':null}]:[]
   return {account,groups:[{remote_id:'a',login:'Alpha',count:2},{remote_id:'b',login:'Beta',count:saved?0:1}],rows,total:rows.length,submitted:saved?1:0}
 }
 const {act,createElement}=require('react'),{createRoot}=require('react-dom/client'),root=createRoot(document.getElementById('root'))
 const props=e=>e[Object.keys(e).find(k=>k.startsWith('__reactProps$'))]
 const button=name=>[...document.querySelectorAll('button')].find(e=>e.textContent.startsWith(name))
 try{
   const compiled=await build({entryPoints:[fileURLToPath(new URL('../src/components/SheinPreparations.jsx',import.meta.url))],
     bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',packages:'external',loader:{'.css':'empty'},
     plugins:[{name:'api-fixture',setup(b){
       b.onResolve({filter:/\.\.\/lib\/api$/},()=>({path:'api',namespace:'fixture'}))
       b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const catalogRequest=globalThis.preparationRequest;export const uploadListingPhoto=async()=>({path:"photo.jpg"})'}))
     }}]})
   const mod=new Module(file);mod.paths=Module._nodeModulePaths(fileURLToPath(new URL('..',import.meta.url)));mod._compile(compiled.outputFiles[0].text,file)
   await act(async()=>root.render(createElement(mod.exports.default)))
   await act(async()=>props(document.querySelector('select')).onChange({target:{value:'b'}}))
   await act(async()=>button('Préparer les photos').click())
   assert.match(document.body.textContent,/Beta · Taille L · SKU-B/)
   assert.match(document.body.textContent,/Buste 98 cm/)
   const target={files:[{name:'robe.jpg',type:'image/jpeg',size:150}],value:''}
   await act(async()=>props(document.querySelector('input[type=file]')).onChange({target}))
   await act(async()=>props(document.querySelector('form')).onSubmit({preventDefault(){}}))
   assert.equal(saved,true)
   assert.equal(props(document.querySelector('select')).value,'b')
   assert.match(document.body.textContent,/Toutes les tâches de ce compte sont à jour/)
   await act(async()=>button('Photos déposées').click())
   assert.match(document.body.textContent,/SKU-B/)
   assert.match(document.body.textContent,/Brouillon à compléter/)
   await act(async()=>button('Voir la fiche').click())
   assert.equal(document.querySelector('input[type=file]'),null)
 }finally{
   await act(async()=>root.unmount())
   delete globalThis.window;delete globalThis.document;delete globalThis.preparationRequest;delete globalThis.IS_REACT_ACT_ENVIRONMENT
 }
})
