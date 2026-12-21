import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire,Module} from 'node:module'
import {fileURLToPath} from 'node:url'
import {parseHTML} from 'linkedom'
import {build} from 'esbuild'

test('Annonces : la suivante s’ouvre après un enregistrement, et une correction non enregistrée n’est pas perdue en silence',async t=>{
  const {window}=parseHTML('<html><body><div id="app"></div></body></html>')
  globalThis.window=window;globalThis.document=window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true
  const require=createRequire(import.meta.url),React=require('react')
  const root=require('react-dom/client').createRoot(document.getElementById('app'))
  t.after(async()=>{await React.act(async()=>root.unmount());delete globalThis.requestAnimationFrame;delete globalThis.IS_REACT_ACT_ENVIRONMENT;delete globalThis.document;delete globalThis.window})
  const draft=(i,status='ready')=>({id:'d'+i,version:2,count:1,photos:[],fields:{account_id:'alice',sku:'SKU-'+i,title:'Robe '+i,price:'20',size_text:'M'},batch:{status,missing:[]}})
  const rows=[draft(0),draft(1,'running'),draft(2)]
  const api={formatMoney:p=>p+' €',async act(){return {}},async query(view){
    if(view==='cadence')return []
    if(view==='quick-profiles')return {accounts:[{id:'alice',login:'alice',brand:'Marque'}],owner:'o'}
    if(view==='account-health')return {accounts:[],checkedAt:new Date().toISOString()}
    if(view==='lot-capacity')return {remaining:7}
    if(view==='batch-drafts')return {rows:structuredClone(rows),total:3,page:0,pageSize:36}
    throw Error(view)
  }}
  let shown=null
  const Draft=props=>{shown=props;return React.createElement('div',null,React.createElement('div',{className:'sc-photos'},React.createElement('button',{type:'button',className:'photo'},'←')))}
  const source=fileURLToPath(new URL('../src/components/ScalencyBatchStudio.jsx',import.meta.url))
  const external=['../lib/scalency','../lib/batchIntake','./AccountPhotos','./ScalencyDraft','./BatchEntry']
  const compiled=await build({entryPoints:[source],bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',packages:'external',loader:{'.css':'empty'},external})
  const mod=new Module(source)
  mod.require=id=>{
    if(id==='../lib/scalency')return api
    if(id==='../lib/batchIntake')return {watchIntake:()=>()=>{},retryIntake:async()=>{}}
    if(id==='./AccountPhotos')return {PhotoAccountPanel:()=>null}
    if(id==='./ScalencyDraft')return Draft
    if(external.includes(id))return ()=>null
    return require(id)
  }
  mod._compile(compiled.outputFiles[0].text,source)
  const settle=()=>React.act(async()=>{for(let i=0;i<5;i++)await new Promise(r=>setTimeout(r,5))})
  const click=async el=>{await React.act(async()=>el.click());await settle()}
  const line=i=>document.querySelectorAll('.bs-open')[i]
  const current=()=>[...document.querySelectorAll('.bs-open')].filter(b=>b.getAttribute('aria-current')).map(b=>b.textContent)
  window.location={href:'http://localhost/#annonces',hash:'#annonces'};globalThis.requestAnimationFrame=f=>setTimeout(f,0)
  window.history={state:null,pushState(s){this.state=s},replaceState(s){this.state=s},back(){this.state=null}};window.scrollTo=()=>{}
  let asked=0,answer=false;window.confirm=()=>{asked++;return answer}

  await React.act(async()=>root.render(React.createElement(mod.exports.default,{params:{account:'alice'}})));await settle()
  await click(line(0))
  assert.equal(shown.id,'d0');assert.deepEqual(current(),['Robe 0']);assert.equal(shown.nextAfterSave,true)
  // Sans correction, on passe librement d'une annonce à l'autre.
  await click(line(2));assert.equal(shown.id,'d2');assert.equal(asked,0);assert.equal(shown.nextAfterSave,false)
  const late=shown.onReviewed
  await click(line(0))
  // Une réponse tardive de l'annonce quittée ne ferme pas celle qui est ouverte.
  await React.act(async()=>late({...draft(2),version:3}));await settle()
  assert.deepEqual(current(),['Robe 0'])
  // Une photo déplacée compte comme une correction.
  await click(document.querySelector('.photo'));await click(line(2))
  assert.equal(asked,1);assert.equal(shown.id,'d0','refus : la fiche corrigée reste ouverte')
  // Enregistrer ouvre la suivante en sautant celle que l'IA écrit encore.
  await React.act(async()=>shown.onReviewed({...draft(0),version:3}));await settle()
  assert.equal(shown.id,'d2')
  assert.deepEqual(current(),['Robe 2'])
  // Dernière de la liste : retour à la liste.
  await React.act(async()=>shown.onReviewed({...draft(2),version:3}));await settle()
  assert.deepEqual(current(),[])
})
