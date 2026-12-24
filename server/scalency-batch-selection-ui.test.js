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
  assert.match(document.body.textContent,/140 brouillons prêts sur ce compte\. Un lot est plafonné à 100 annonces : les 100 plus anciennes seront sélectionnées\. 7 place\(s\)/)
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

test('poster tous les comptes : places du jour, doublons et comptes bloqués', async()=>{
  const {planAllAccounts,allAccountsSummary}=await import('../src/lib/batchSelection.js')
  const r=(id)=>({id,version:1})
  const plan=planAllAccounts({
    accounts:[{id:'1',login:'anna'},{id:'2',login:'bea'},{id:'3',login:'cleo'},{id:'4',login:'dina'},{id:'5',login:'eva'}],
    cadence:[{account:'1',remaining:2},{account:'2',remaining:0},{account:'3',remaining:5},{account:'4',remaining:4}],
    ready:{'1':[r('a'),r('b'),r('c')],'2':[r('d')],'3':[r('e'),r('f')],'4':[],'5':[r('g')]},
    duplicates:{'3':{e:[{label:'Déjà en ligne'}]}},
    blockOf:id=>id==='3'?'':''
  })
  assert.deepEqual(plan.map(p=>[p.login,p.send.map(x=>x.id),p.waiting,p.duplicates,p.reason]),[
    ['anna',['a','b'],1,0,''],
    ['bea',[],1,0,'Plus de place aujourd’hui'],
    ['cleo',['f'],0,1,''],
    ['dina',[],0,0,'Aucune fiche prête'],
    ['eva',[],1,0,'Plafond du jour indisponible']
  ])
  assert.equal(allAccountsSummary(plan),'3 annonces sur 2 comptes partiront dans la file Scalency.')
  const blocked=planAllAccounts({accounts:[{id:'1',login:'anna'}],cadence:[{account:'1',remaining:3}],ready:{'1':[r('a')]},blockOf:()=>'Compte restreint'})
  assert.deepEqual([blocked[0].send.length,blocked[0].reason,blocked[0].waiting],[0,'Compte restreint',1])
  assert.equal(allAccountsSummary(blocked),'Aucune fiche ne peut partir maintenant.')
  const f=(id,sku,size)=>({id,version:1,fields:{sku,size_text:size}})
  const same=planAllAccounts({accounts:[{id:'1',login:'anna'},{id:'2',login:'bea'}],cadence:[{account:'1',remaining:5},{account:'2',remaining:5}],
    ready:{'1':[f('a','SZ1','M'),f('b','sz1 ','m'),f('c','SZ1','L')]},errors:{'2':'Connexion interrompue.'}})
  assert.deepEqual(same[0].send.map(x=>x.id),['a','c']);assert.equal(same[0].duplicates,1)
  assert.equal(same[1].reason,'Lecture impossible : Connexion interrompue.')
})
