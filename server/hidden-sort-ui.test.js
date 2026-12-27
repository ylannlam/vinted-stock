import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {parseHTML} from 'linkedom'
import {Module,createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'

test('menu « Masquées par Vinted » : plusieurs tris cochés ensemble, avec la date de publication sur chaque carte',async()=>{
  const file=fileURLToPath(import.meta.url),require=createRequire(file)
  const {window}=parseHTML('<html><body><main id="root"></main></body></html>')
  globalThis.window=window;globalThis.document=window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true
  const {act,createElement}=require('react'),{createRoot}=require('react-dom/client'),root=createRoot(document.getElementById('root'))
  const source=fileURLToPath(new URL('../src/components/HiddenListings.jsx',import.meta.url))
  const day=n=>new Date(Date.parse('2026-12-01T10:00:00Z')+n*86400000).toISOString()
  const ad=(id,views,favourites,published)=>({id,title:'Robe '+id,account:'lola',accountId:'a',status:'inactive',price:20,views,favourites,published})
  // 11 : très regardée mais ancienne. 12 : récente et bien regardée. 13 : la plus récente, personne ne la regarde. 14 : moyenne partout.
  const board={groups:[{sku:'SK1',listings:[ad('11',900,120,day(1)),ad('12',400,60,day(20)),ad('13',5,0,day(25)),ad('14',300,50,day(10))],sales:[]}],drafts:[]}
  const cases=['11','12','13','14'].map((item,k)=>({id:k+1,status:'to_validate',account:'lola',item,title:'Robe '+item,reason:'',note:'',created:day(26),updated:day(26)}))
  const calls=[]
  globalThis.hiddenQuery=async view=>{calls.push(view);return {cases,limits:{day:5,account:1},watching:true,checkedAt:day(26)}}
  const order=()=>[...document.querySelectorAll('.shop-card-title')].map(b=>b.textContent.replace('Robe ','')).join(' ')
  const sorts=()=>[...document.querySelectorAll('.shop-sorts button')]
  const pressed=()=>sorts().filter(b=>b.getAttribute('aria-pressed')==='true').map(b=>b.textContent).join(' + ')
  const click=async label=>{await act(async()=>{sorts().find(b=>b.textContent===label).dispatchEvent(new window.Event('click',{bubbles:true}))})}
  try{
    const compiled=await build({entryPoints:[source],bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',packages:'external',loader:{'.css':'empty'},
      external:['./ResourceDialog'],plugins:[{name:'scalency-fixture',setup(b){
        b.onResolve({filter:/lib\/scalency$/},()=>({path:'scalency',namespace:'fixture'}))
        b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const query=globalThis.hiddenQuery;export const act=async()=>{throw new Error("aucun envoi pendant cet essai")}'}))
      }}]})
    const mod=new Module(source);mod.require=name=>name==='./ResourceDialog'?()=>null:require(name);mod._compile(compiled.outputFiles[0].text,source)
    await act(async()=>{root.render(createElement(mod.exports.default,{board}))})
    for(let i=0;i<5;i++)await act(async()=>{await new Promise(r=>setTimeout(r,5))})
    assert.deepEqual(calls,['hidden-listings'])
    assert.deepEqual(sorts().map(b=>b.textContent),['Meilleures stats','Plus de favoris','Plus de vues','Publiées récemment','Masquées récemment'])
    assert.equal(pressed(),'Meilleures stats');assert.equal(order(),'11 12 14 13')
    assert.match([...document.querySelectorAll('.shop-card-date')].map(p=>p.textContent).join(' | '),/^Publiée le 2 déc\.? 2026 · masquée le 27 déc\.? 2026 \| Publiée le 21 déc/)
    assert.doesNotMatch(document.body.textContent,/Tri sur/)
    await click('Publiées récemment');await click('Meilleures stats')
    assert.equal(pressed(),'Publiées récemment');assert.equal(order(),'13 12 14 11')
    await click('Plus de favoris')
    assert.equal(pressed(),'Plus de favoris + Publiées récemment')
    assert.equal(order(),'12 11 13 14','la récente bien aimée passe devant l’ancienne très aimée et devant la récente sans favori')
    assert.match(document.body.textContent,/Tri sur 2 critères/)
    await click('Plus de favoris');await click('Publiées récemment')
    assert.equal(pressed(),'Publiées récemment','le dernier critère ne se décoche pas')
  }finally{await act(async()=>{root.unmount()});delete globalThis.window;delete globalThis.document;delete globalThis.hiddenQuery}
})
