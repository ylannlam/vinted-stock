import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire,Module} from 'node:module'
import {fileURLToPath} from 'node:url'
import {parseHTML} from 'linkedom'
import {build} from 'esbuild'

test('accueil, annuaire et cadence suivent les comptes actuels et isolent les anciens profils',async t=>{
  const {window}=parseHTML('<html><body><div id="root"></div></body></html>')
  const require=createRequire(import.meta.url),React=require('react')
  const {Simulate}=require('react-dom/test-utils')
  globalThis.window=window
  globalThis.document=window.document
  globalThis.IS_REACT_ACT_ENVIRONMENT=true
  window.location={hash:''}
  const root=require('react-dom/client').createRoot(document.getElementById('root'))
  t.after(async()=>{
    await React.act(async()=>root.unmount())
    delete globalThis.window
    delete globalThis.document
    delete globalThis.IS_REACT_ACT_ENVIRONMENT
  })
  const profiles=[
    {id:'a',login:'Active',linked:true},{id:'new',login:'Nouvelle',linked:true},
    {id:'restricted',login:'Limitée',linked:true,block:{kind:'restricted',label:'Compte restreint'}},
    {id:'ban',login:'Retirée',linked:true,block:{kind:'banned',label:'Compte banni'}},
    {id:'off',login:'Déliée',linked:false}
  ]
  const cached=[...profiles.filter(a=>a.id!=='new'),{id:'old',login:'Ancien profil',linked:true}]
  const stored=cached.map(a=>({remote_id:a.id,account:'',payload:a}))
  let offline=false
  const api={
    async query(view){
      if(view==='account-health'){if(offline)throw Error('Service indisponible');return {accounts:profiles,checkedAt:new Date().toISOString()}}
      if(view==='cadence')return cached.map(a=>({account:a.id,login:a.login,mode:'normal',day_limit:5,queued:0,posted:0,remaining:5}))
      if(view==='home')return {groups:{accounts:{total:78},orders:{total:4},items:{total:0},jobs:{total:1}}}
      if(view==='day')return {sales:{late:1,lateReady:1,pack:2,risk:0,label:0,coming:3,buy:0,drop:0,next:[]},cart:{pay:0,sku:0,failed:0},missing:[]}
      if(view==='accounts')return {rows:stored,total:78,page:0,pageSize:36}
      if(view==='connection')return {webhook:true}
      throw Error(view)
    },
    async act(){},formatDate(){return ''}
  }
  const source=fileURLToPath(new URL('../src/components/ScalencyWorkspace.jsx',import.meta.url))
  const external=['../lib/scalency','./ScalencyDraft','./ScalencyBatchStudio','./ScalencyQuickAccount','./ScalencyRelations','./PublicationTracker','./DailyPublicationCount','./Wardrobe','./SalesDesk']
  const result=await build({entryPoints:[source],bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',packages:'external',loader:{'.css':'empty'},external})
  const mod=new Module(source)
  mod.require=id=>id==='../lib/scalency'?api:external.includes(id)?()=>null:require(id)
  mod._compile(result.outputFiles[0].text,source)
  let revision=0
  async function show(kind,params={}){
    await React.act(async()=>root.render(React.createElement(mod.exports.default,{key:++revision,kind,admin:true,params})))
    await React.act(async()=>new Promise(resolve=>setTimeout(resolve,5)))
  }
  await show('home')
  const line=text=>Array.from(document.querySelectorAll('.day-line')).find(a=>a.textContent.includes(text))
  assert.match(line('colis à envoyer en premier').textContent,/^1colis à envoyer en premierDate limite d’envoi dépassée · La robe est là/)
  assert.equal(line('colis à envoyer en premier').getAttribute('href'),'#ventes?etape=retard')
  assert.doesNotMatch(document.querySelector('.day').textContent,/en retard/i,'accueil épuré : la date limite se dit sans « en retard »')
  assert.match(line('attendent leur robe').textContent,/^3/)
  assert.match(document.querySelector('.day-robots').textContent,/Comptes Scalency3 reliés/)
  await show('accounts')
  const names=()=>Array.from(document.querySelectorAll('.sc-panel .sc-row b'),e=>e.textContent)
  assert.deepEqual(names(),[],'une seule liste : le tableau du jour')
  assert.deepEqual(Array.from(document.querySelectorAll('tbody th'),c=>c.textContent),['Active','Nouvelle','Limitée'])
  assert.equal(document.querySelectorAll('tbody th a[href^="#comptes/scalency?id="]').length,3,'chaque compte ouvre sa fiche')
  assert.equal(document.querySelectorAll('tbody td a[href^="#annonces?account="]').length,2,'un compte limité n’ouvre pas ses annonces')
  assert.doesNotMatch(document.body.textContent,/Ancien profil|Retirée|Déliée/)
  await show('accounts',{filter:'history'})
  assert.ok(names().includes('Ancien profil'))
  assert.ok(names().includes('Retirée'))
  assert.equal(document.querySelector('.cadence-overview'),null)
  await React.act(async()=>Simulate.click(Array.from(document.querySelectorAll('.sc-row')).find(b=>b.textContent.includes('Retirée'))))
  assert.match(document.body.textContent,/Dernier état enregistré/)
  assert.equal(document.querySelector('a[href*="fonds?account="]'),null)
  offline=true
  await show('accounts')
  assert.equal(names().length,0)
  assert.match(document.body.textContent,/Comptes de publication indisponibles/)
  await show('home')
  assert.match(document.querySelector('.day-robots').textContent,/Comptes ScalencyÉtat illisible/)
  assert.match(document.body.textContent,/Pas pu être lu cette fois : comptes/)
})

test('une liste qui a raccourci ramène à la dernière page qui existe au lieu de rester sur une page vide',async t=>{
  const {window}=parseHTML('<html><body><div id="root"></div></body></html>')
  const require=createRequire(import.meta.url),React=require('react')
  const {Simulate}=require('react-dom/test-utils')
  globalThis.window=window;globalThis.document=window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true
  window.location={hash:''}
  const root=require('react-dom/client').createRoot(document.getElementById('root'))
  t.after(async()=>{
    await React.act(async()=>root.unmount())
    delete globalThis.window;delete globalThis.document;delete globalThis.IS_REACT_ACT_ENVIRONMENT
  })
  // 40 conversations au départ ; pendant que l’écran passe à la page 2, il n’en reste que 3.
  let total=40
  const asked=[]
  const job=i=>({remote_id:'j'+i,account:'a',payload:{id:'j'+i,title:'Robe '+i,buyer:'Acheteuse '+i,unread:false}})
  const api={
    async query(view,q={}){
      if(view!=='conversations')throw Error(view)
      asked.push(q.page)
      const from=q.page*36
      // Réponse du serveur pour une page qui n’existe plus : vide, total inconnu (0).
      if(from&&from>=total)return {rows:[],total:0,page:q.page,pageSize:36}
      return {rows:Array.from({length:Math.min(36,total-from)},(_,i)=>job(from+i)),total,page:q.page,pageSize:36}
    },
    async act(){},formatDate(){return ''}
  }
  const source=fileURLToPath(new URL('../src/components/ScalencyWorkspace.jsx',import.meta.url))
  const external=['../lib/scalency','./ScalencyDraft','./ScalencyBatchStudio','./ScalencyQuickAccount','./ScalencyRelations','./PublicationTracker','./DailyPublicationCount','./Wardrobe','./SalesDesk']
  const result=await build({entryPoints:[source],bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',packages:'external',loader:{'.css':'empty'},external})
  const mod=new Module(source)
  mod.require=id=>id==='../lib/scalency'?api:external.includes(id)?()=>null:require(id)
  mod._compile(result.outputFiles[0].text,source)
  const settle=()=>React.act(async()=>new Promise(resolve=>setTimeout(resolve,15)))
  // On attend l’état voulu plutôt qu’un délai fixe : la machine peut être chargée par les autres tests.
  const until=async ok=>{for(let i=0;i<200&&!ok();i++)await settle()}
  await React.act(async()=>root.render(React.createElement(mod.exports.default,{kind:'conversations',admin:true,params:{}})))
  await until(()=>document.querySelectorAll('.sc-panel .sc-row').length===36)
  const pages=()=>document.querySelector('.sc-pages span').textContent
  const rows=()=>document.querySelectorAll('.sc-panel .sc-row').length
  assert.equal(pages(),'1 / 2');assert.equal(rows(),36)
  total=3
  const next=Array.from(document.querySelectorAll('.sc-pages button')).find(b=>b.textContent==='Suivant')
  await React.act(async()=>Simulate.click(next))
  await until(()=>asked.length>=3&&document.querySelectorAll('.sc-panel .sc-row').length===3)
  await settle()
  assert.deepEqual(asked,[0,1,0],'la page vide n’est demandée qu’une fois, puis on revient à la première')
  assert.equal(pages(),'1 / 1');assert.equal(rows(),3)
  assert.doesNotMatch(document.body.textContent,/Aucun résultat pour cette sélection/)
})
