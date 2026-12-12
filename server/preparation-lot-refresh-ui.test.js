import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {parseHTML} from 'linkedom'
import {Module,createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'

test('ouvrir un lot demande une seule relecture SHEIN de ses prix, jamais à chaque actualisation ni hors lot',async()=>{
 const file=fileURLToPath(import.meta.url),require=createRequire(file)
 const {window}=parseHTML('<html><body><main id="root"></main></body></html>')
 globalThis.window=window;globalThis.document=window.document;globalThis.CustomEvent=window.CustomEvent;globalThis.IS_REACT_ACT_ENVIRONMENT=true
 const lot='12345678-1234-4234-8234-123456789012',other='87654321-4321-4321-8321-210987654321'
 const product={title:'Robe bleue',sizes:[{size:'L',availability:'available'}]}
 const row={id:'robe-b',sku:'SKU-B',account:'b',size_label:'L',product}
 const refreshes=[],lists=[]
 let pending=1
 globalThis.preparationRequest=async(method,body,query)=>{
   if(method==='POST'){
     assert.equal(body.action,'refresh-preparation-lot')
     refreshes.push([body.account,body.lot])
     return {watching:{}}
   }
   const q=new URLSearchParams(query)
   if(q.get('view')==='task')return {product,sku:row.sku,size:row.size_label,price:42,draft:null,measures:[]}
   assert.equal(q.get('view'),'tasks')
   lists.push(q.get('lot')||'')
   const inLot=!!q.get('lot'),left=q.get('lot')===other?0:pending
   const rows=q.get('stage')==='pending'&&left?[row]:[]
   return {account:'b',groups:[{remote_id:'b',login:'Beta',count:1}],rows,pendingIds:rows.map(r=>r.id),total:rows.length,blocked:0,submitted:0,fix:0,waitingLots:[],
     order:inLot?{id:q.get('lot'),requested:1,found:1,missing:0,assigned:1,pending:left,blocked:0}:null}
 }
 const {act,createElement}=require('react'),{createRoot}=require('react-dom/client'),root=createRoot(document.getElementById('root'))
 const button=name=>[...document.querySelectorAll('button')].find(e=>e.textContent.startsWith(name))
 const settle=()=>act(async()=>{await new Promise(r=>setTimeout(r,160))})
 try{
   const compiled=await build({entryPoints:[fileURLToPath(new URL('../src/components/SheinPreparations.jsx',import.meta.url))],
     bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',packages:'external',loader:{'.css':'empty'},
     plugins:[{name:'fixtures',setup(b){
       b.onResolve({filter:/^(\.\.\/lib|\.)\/api$/},()=>({path:'api',namespace:'fixture'}))
       b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const catalogRequest=globalThis.preparationRequest;export const uploadListingPhoto=async()=>({path:"photo.jpg"});export const authenticatedFetch=async()=>{throw Error("unexpected image proxy request") }'}))
       // The photo robot has its own tests: it is left out so this one only watches the lot requests.
       b.onResolve({filter:/^\.\/PhotoRobot$/},()=>({path:'robot',namespace:'robot'}))
       b.onLoad({filter:/.*/,namespace:'robot'},()=>({contents:'export default function PhotoRobot(){return null}\nexport function forgetChainTried(){}'}))
     }}]})
   const mod=new Module(file);mod.paths=Module._nodeModulePaths(fileURLToPath(new URL('..',import.meta.url)));mod._compile(compiled.outputFiles[0].text,file)
   const view=props=>act(async()=>root.render(createElement(mod.exports.default,props)))
   // The whole queue of an account: no lot, no request.
   await view({initialAccount:'b'});await settle()
   assert.match(document.querySelector('.sh-product').textContent,/Beta.*SKU-B/)
   assert.deepEqual(refreshes,[])
   // The lot opens: one request, with the account and the lot.
   await view({initialAccount:'b',initialOrder:lot});await settle()
   assert.match(document.body.textContent,/Articles de cette répartition/)
   assert.deepEqual(refreshes,[['b',lot]])
   // Refreshing the list, coming back to the window, changing tab and coming back: the lot is still the same opening.
   const before=lists.length
   await act(async()=>button('Actualiser').click());await settle()
   await act(async()=>{window.dispatchEvent(new window.Event('focus'))});await settle()
   await act(async()=>button('Photos déposées').click());await settle()
   await act(async()=>button('À préparer').click());await settle()
   await view({initialAccount:'b',initialOrder:lot});await settle()
   assert.ok(lists.length>=before+4)
   assert.deepEqual(refreshes,[['b',lot]])
   // A lot with nothing left to prepare asks for nothing.
   await view({initialAccount:'b',initialOrder:other});await settle()
   assert.match(document.body.textContent,/Tous les articles de cette répartition ont été traités/)
   assert.deepEqual(refreshes,[['b',lot]])
   // Leaving the lot then opening it again is a new opening: one more request, not more.
   await view({initialAccount:'b',initialOrder:lot});await settle()
   await act(async()=>button('Actualiser').click());await settle()
   assert.deepEqual(refreshes,[['b',lot],['b',lot]])
 }finally{
   await act(async()=>root.unmount())
   delete globalThis.window;delete globalThis.document;delete globalThis.CustomEvent;delete globalThis.preparationRequest;delete globalThis.IS_REACT_ACT_ENVIRONMENT
 }
})
