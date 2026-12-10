import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {parseHTML} from 'linkedom'
import {Module,createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {parisDay} from '../src/lib/publications.js'

test('après le dépôt, Alicia reste sur le même compte et retrouve la fiche dans les photos déposées',async()=>{
 const file=fileURLToPath(import.meta.url),require=createRequire(file)
 const {window}=parseHTML('<html><body><main id="root"></main></body></html>')
 globalThis.window=window;globalThis.document=window.document;globalThis.CustomEvent=window.CustomEvent;globalThis.IS_REACT_ACT_ENVIRONMENT=true
 const product={title:'Robe bleue',sizes:[{size:'L',availability:'available'}],last_checked_at:new Date().toISOString()}
 const row={id:'robe-b',sku:'SKU-B',account:'b',size_label:'L',product}
 const clearIds=Array.from({length:25},(_,i)=>'article-'+i)
 let clearingFixture=false,cleared=false
 let saved=false,blocked=false,retrying=false,categorySaved=false
 const pendingId='22222222-2222-4222-8222-222222222222'
 const bio='Taille : L | État : Neuf | Mesures : Buste 98 cm'
 const draft={status:'review',title:'Robe bleue taille L',description:bio,missing:['Catégorie Vinted']}
 globalThis.preparationRequest=async(method,body,query)=>{
   if(body?.action==='distribute-preview'){
     assert.equal(body.day,parisDay());assert.equal(body.scope,undefined)
     if(retrying)return [{account:'b',size:'L',quantity:5,items:[],missing:5,skipped:{max_price:20},reasons:{}}]
     assert.deepEqual(body.accounts,[{account:'b',request_id:'11111111-1111-4111-8111-111111111111'}])
     return [{account:'b',size:'L',quantity:14,missing:0,skipped:{},reasons:{},items:Array.from({length:14},(_,i)=>({product_id:'p'+i,sku:'SKU-'+i,title:'Robe '+i,size:'L',photo:null,shared:false}))}]
   }
   if(body?.action==='distribute-today'){
     assert.equal(body.day,parisDay())
     if(retrying){
       assert.deepEqual(body.accounts,[{account:'b',request_id:pendingId,size:'L',cap:5,plan:[]}])
       return [{account:'b',assigned:0,missing:5,lot:pendingId,skipped:{max_price:20}}]
     }
     assert.deepEqual(body.accounts,[{account:'b',request_id:'11111111-1111-4111-8111-111111111111',size:'L',cap:14,plan:Array.from({length:14},(_,i)=>'p'+i)}])
     return [{account:'b',assigned:14,quantity:14,missing:0,lot:body.accounts[0].request_id}]
   }
   if(body?.action==='account-category'){
     assert.deepEqual(body,{action:'account-category',account:'b',category:'robe'})
     categorySaved=true;return {account:'b',category:'robe'}
   }
   if(body?.action==='clear-preparations'){
     assert.equal(body.account,'b');assert.equal(body.lot,null);assert.deepEqual(body.ids,clearIds)
     cleared=true;return {removed:clearIds.length}
   }
   if(method==='POST'){assert.equal(body.id,row.id);saved=true;return draft}
   const q=new URLSearchParams(query)
   if(retrying&&q.get('view')==='daily-goals')return {day:parisDay(),accounts:[
     {account:'b',login:'Beta',size:'L',needed:5,pending:1,drafts:0,waiting:0,shortage:[],request_id:pendingId}]}
   if(q.get('view')==='daily-goals')return {day:parisDay(),accounts:[
     {account:'a',login:'Alpha',size:'S',needed:0,pending:1,drafts:0,waiting:0},
     {account:'b',login:'Beta',size:'L',needed:14,pending:0,drafts:0,waiting:0,request_id:'11111111-1111-4111-8111-111111111111'}]}
   if(q.get('view')==='task')return {product,sku:row.sku,size:row.size_label,price:42,verified_purchase_price:blocked?null:25,rule_reason:blocked?'ceiling':null,rule_warning:blocked?'Prix de 26 € supérieur au plafond de 25 €':null,draft:saved?draft:null,measures:[{name:'Buste',value:'98 cm'}]}
   const account=q.get('account')||'a',submitted=q.get('stage')==='submitted'
   if(clearingFixture&&account==='b'&&!submitted){
     return {account,groups:[{remote_id:'b',login:'Beta',count:cleared?0:25}],rows:cleared?[]:[{...row,id:clearIds[0]}],pendingIds:cleared?[]:clearIds,
       total:cleared?0:25,blocked:0,submitted:1,waitingLots:[]}
   }
   const rows=account==='b'&&submitted===saved&&(submitted||!blocked)?[{...row,submitted_at:saved?'2026-12-01':null,draft_status:saved?'review':null}]:[]
   return {account,groups:[{remote_id:'a',login:'Alpha',count:0},{remote_id:'b',login:'Beta',count:saved||blocked?0:1}],rows,blocked:account==='a'?2:Number(blocked),total:rows.length,submitted:saved?1:0,waitingLots:[]}
 }
 const {act,createElement}=require('react'),{createRoot}=require('react-dom/client'),root=createRoot(document.getElementById('root'))
 const props=e=>e[Object.keys(e).find(k=>k.startsWith('__reactProps$'))]
 const button=name=>[...document.querySelectorAll('button')].find(e=>e.textContent.startsWith(name))
 try{
   const compiled=await build({entryPoints:[fileURLToPath(new URL('../src/components/SheinPreparations.jsx',import.meta.url))],
     bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',packages:'external',loader:{'.css':'empty'},
     plugins:[{name:'api-fixture',setup(b){
       b.onResolve({filter:/^(\.\.\/lib|\.)\/api$/},()=>({path:'api',namespace:'fixture'}))
       b.onResolve({filter:/^\.\/scalency$/},()=>({path:'scalency',namespace:'unused'}))
       b.onLoad({filter:/.*/,namespace:'unused'},()=>({contents:'export const act=()=>{};export const query=()=>{}'}))
       b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const catalogRequest=globalThis.preparationRequest;export const uploadListingPhoto=async()=>({path:"photo.jpg"});export const authenticatedFetch=async()=>{throw Error("unexpected image proxy request") }'}))
     }}]})
   const mod=new Module(file);mod.paths=Module._nodeModulePaths(fileURLToPath(new URL('..',import.meta.url)));mod._compile(compiled.outputFiles[0].text,file)
   await act(async()=>root.render(createElement(mod.exports.default,{owner:'fixture-user'})))
   assert.match(document.body.textContent,/Aucun article éligible/)
   assert.equal(document.querySelector('.sh-focus'),null)
   await act(async()=>props(document.querySelector('select')).onChange({target:{value:'b'}}))
   assert.match(document.querySelector('.sh-product').textContent,/Beta.*Taille L.*SKU-B/)
   assert.doesNotMatch(document.body.textContent,/Glisser vers ChatGPT|Voir le prompt et la planche|Enregistrer les photos en fichiers séparés/)
   assert.match(document.body.textContent,/Télécharger l’extension photo/)
   assert.equal(document.querySelector('.sh-measures'),null)
   assert.doesNotMatch(document.querySelector('form').textContent,/Buste|98 cm|Mesures pour la bio/)
   const frontFile=new File([new Uint8Array(150)],'robe.jpg',{type:'image/jpeg'})
   const file2=new File([new Uint8Array(150)],'dos.jpg',{type:'image/jpeg'})
   await act(async()=>props(document.querySelector('input[type=file]')).onChange({target:{files:[frontFile,file2],value:''}}))
   assert.equal(document.querySelectorAll('.sh-film li').length,2)
   await act(async()=>document.querySelector('[aria-label="Avancer la photo 2"]').click())
   assert.equal(document.querySelector('.sh-film img').getAttribute('alt'),'dos.jpg')
   assert.equal(button('Enregistrer et passer au suivant').disabled,false)
   blocked=true
   await act(async()=>{window.dispatchEvent(new window.Event('focus'));await new Promise(r=>setTimeout(r,150))})
   assert.equal(saved,false)
   assert.equal(button('Enregistrer et passer au suivant').disabled,true)
   assert.equal(document.querySelectorAll('.sh-queue-item').length,0)
   assert.match(document.querySelector('.sh-focus').textContent,/sortie de la file/)
   assert.equal(document.querySelectorAll('.sh-film li').length,2)
   blocked=false
   await act(async()=>{window.dispatchEvent(new window.Event('focus'));await new Promise(r=>setTimeout(r,150))})
   assert.equal(button('Enregistrer et passer au suivant').disabled,false)
   assert.equal(document.querySelectorAll('.sh-queue-item').length,1)
   assert.equal(document.querySelector('.sh-film img').getAttribute('alt'),'dos.jpg')
   await act(async()=>props(document.querySelector('form')).onSubmit({preventDefault(){}}))
   for(let i=0;i<20&&!saved;i++)await act(async()=>{await new Promise(r=>setTimeout(r,15))})
   assert.equal(saved,true)
   assert.equal(props(document.querySelector('select')).value,'b')
   assert.match(document.body.textContent,/Tous les articles de ce compte sont à jour/)
   await act(async()=>button('Photos déposées').click())
   assert.equal(document.querySelector('.sh-bio').textContent,bio)
   assert.match(document.body.textContent,/Brouillon à compléter/)
   assert.equal(document.querySelector('input[type=file]'),null)
   await act(async()=>button('Article suivant').click())
   assert.match(document.body.textContent,/Tous les articles de ce compte sont à jour/)
   await act(async()=>button('Photos déposées').click())
   assert.match(document.body.textContent,/SKU-B/)
   await act(async()=>root.render(createElement(mod.exports.PreparationGoals)))
   // Only the account that still needs articles gets a quantity, prefilled with the need of the day.
   assert.equal(document.querySelectorAll('input[type=number]').length,1)
   assert.equal(document.querySelector('input[type=number]').value,'14')
   assert.match(document.body.textContent,/1 compte prêt · 1 compte complet/)
   assert.match(button('Aperçu pour tous').textContent,/14/)
   await act(async()=>button('Aperçu pour tous').click())
   assert.match(document.body.textContent,/Aperçu · 14 articles/)
   assert.match(document.body.textContent,/Rien n’est encore attribué/)
   await act(async()=>button('Valider la répartition').click())
   assert.match(document.body.textContent,/14 articles attribués sur 14/)
   assert.match([...document.querySelectorAll('a')].find(a=>a.textContent==='Ouvrir le lot →').getAttribute('href'),/^#alicia\/preparations\?account=b&lot=[a-f0-9-]{36}$/)
   retrying=true
   await act(async()=>button('Actualiser').click())
   assert.equal(button('Aperçu pour tous').disabled,false)
   await act(async()=>button('Aperçu pour tous').click())
   assert.match(document.body.textContent,/5 places non pourvues/)
   assert.match(document.body.textContent,/Prix maximum dépassé/)
   // An empty result is still recorded, so the shortage stays visible after the preview is closed.
   await act(async()=>button('Enregistrer le bilan').click())
   assert.match(document.body.textContent,/5 places non pourvues/)
   // A category fixed on the account is saved at once and stays selected.
   const fixed=document.querySelector('select[aria-label="Catégorie fixe pour Beta"]')
   await act(async()=>props(fixed).onChange({target:{value:'robe'}}))
   assert.equal(categorySaved,true)
   assert.equal(document.querySelector('select[aria-label="Catégorie fixe pour Beta"]').value,'robe')
   await act(async()=>root.render(createElement(mod.exports.default,{owner:'fixture-user',initialAccount:'b'})))
   assert.doesNotMatch(document.body.textContent,/Répartitions en attente/)
   clearingFixture=true
   await act(async()=>button('Actualiser').click())
   window.confirm=message=>{assert.match(message,/25 articles.*compte Beta/);return false}
   await act(async()=>button('Tout supprimer').click())
   assert.equal(cleared,false)
   window.confirm=()=>true
   await act(async()=>button('Tout supprimer').click())
   assert.equal(cleared,true)
   assert.match(document.body.textContent,/25 articles supprimés de la file de Beta/)
   assert.ok(button('Tout supprimer').disabled)
   await act(async()=>button('Photos déposées').click())
   assert.equal(button('Tout supprimer'),undefined)
   assert.equal(document.querySelector('.sh-bio').textContent,bio)
 }finally{
   await act(async()=>root.unmount())
   delete globalThis.window;delete globalThis.document;delete globalThis.preparationRequest;delete globalThis.IS_REACT_ACT_ENVIRONMENT
 }
})
