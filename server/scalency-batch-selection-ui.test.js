import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire,Module} from 'node:module'
import {fileURLToPath} from 'node:url'
import {parseHTML} from 'linkedom'
import {build} from 'esbuild'

test('l’atelier sélectionne la page ou tout le compte, et reprogramme une annonce depuis le suivi',async t=>{
  const {window}=parseHTML('<html><body><div id="app"></div></body></html>')
  globalThis.window=window;globalThis.document=window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true
  const require=createRequire(import.meta.url),React=require('react')
  const root=require('react-dom/client').createRoot(document.getElementById('app'))
  t.after(async()=>{await React.act(async()=>root.unmount());delete globalThis.IS_REACT_ACT_ENVIRONMENT;delete globalThis.document;delete globalThis.window})
  const draft=i=>({id:'d'+i,version:2,count:1,fields:{account_id:'alice',sku:'SKU-'+i,price:'20',size_text:'M'},batch:{status:'ready',missing:[]}})
  const page=Array.from({length:3},(_,i)=>draft(i)),all=Array.from({length:100},(_,i)=>draft(i)),reads=[]
  const api={
    formatMoney:p=>p+' €',
    async query(view,q){
      if(view==='cadence')return [{account:'alice',login:'alice',mode:'normal',normal_limit:10,starter_limit:4,day_limit:10,remaining:7,posted:3,reserved:0,queued:0}]
      if(view==='quick-profiles')return {accounts:[{id:'alice',login:'alice',brand:'Marque'}],owner:'o'}
      if(view==='account-health')return {accounts:[{id:'alice',login:'alice',linked:true,block:null}],checkedAt:new Date().toISOString()}
      if(view==='lot-capacity')return {remaining:7}
      if(view==='batch-drafts'){
        reads.push(q)
        if(q.ready!=='1')return {rows:structuredClone(page),total:3,page:0,pageSize:36}
        if(q.draft)return {rows:q.draft==='d7'?[draft(7)]:[],total:q.draft==='d7'?1:0,page:0,pageSize:100}
        return {rows:structuredClone(all),total:140,page:0,pageSize:100}
      }
      throw Error(view)
    },
    async act(action){if(action==='sync')return;if(action==='lot-duplicates')return {};throw Error(action)}
  }
  const source=fileURLToPath(new URL('../src/components/ScalencyBatchStudio.jsx',import.meta.url))
  const external=['../lib/scalency','../lib/batchIntake','./AccountPhotos','./ScalencyDraft','./BatchEntry']
  const compiled=await build({entryPoints:[source],bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',packages:'external',loader:{'.css':'empty'},external})
  const mod=new Module(source)
  mod.require=id=>{
    if(id==='../lib/scalency')return api
    if(id==='../lib/batchIntake')return {watchIntake:()=>()=>{},retryIntake:async()=>{}}
    if(id==='./AccountPhotos')return {PhotoAccountPanel:()=>null}
    if(external.includes(id))return ()=>null
    return require(id)
  }
  mod._compile(compiled.outputFiles[0].text,source)
  const settle=()=>React.act(async()=>{for(let i=0;i<5;i++)await new Promise(r=>setTimeout(r,5))})
  const button=start=>[...document.querySelectorAll('button')].find(b=>b.textContent.startsWith(start))
  const click=async el=>{await React.act(async()=>el.click());await settle()}
  const checked=()=>[...document.querySelectorAll('.bs-draft-row input')].filter(i=>i.checked).length

  await React.act(async()=>root.render(React.createElement(mod.exports.default,{params:{account:'alice'}})));await settle()
  assert.ok(button('Sélectionner les 3 prêtes de cette page'))
  await click(button('Toutes les prêtes du compte'))
  assert.deepEqual(reads.at(-1),{account:'alice',ready:'1',page:0})
  assert.match(document.body.textContent,/140 brouillons prêts sur ce compte\. Un lot est plafonné à 100 annonces : les 100 plus récentes seront sélectionnées\. 7 place\(s\)/)
  assert.equal(checked(),0,'rien n’est sélectionné avant confirmation')
  await click(button('Sélectionner ces 100 prêtes'))
  assert.equal(checked(),3)
  assert.match(button('Programmer la sélection').textContent,/\(100\)/)
  await click(button('Relire la sélection'))
  assert.match(document.body.textContent,/tu pourras fermer cet onglet/)
  assert.doesNotMatch(document.body.textContent,/Garde cet onglet ouvert/)

  await React.act(async()=>root.render(React.createElement(mod.exports.default,{key:'again',params:{account:'alice',reprogrammer:'d7'}})));await settle()
  assert.deepEqual(reads.find(q=>q.draft),{account:'alice',ready:'1',page:0,draft:'d7'})
  assert.match(document.body.textContent,/Choisis un nouveau créneau pour cette annonce/)
  assert.match(document.body.textContent,/Récapitulatif du lot.*1 sélectionnée\(s\) pour alice/)
  assert.equal(button('Choisir un créneau').getAttribute('aria-pressed'),'true')

  await React.act(async()=>root.render(React.createElement(mod.exports.default,{key:'gone',params:{account:'alice',reprogrammer:'d9'}})));await settle()
  assert.match(document.body.textContent,/Cette annonce n’est plus prête à programmer/)
})
