import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire,Module} from 'node:module'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'
import {parseHTML} from 'linkedom'
import {launchPlan,launchTitle} from '../src/lib/batchSelection.js'

test('six brouillons pour quatre places : quatre partent, deux restent, compte par compte',()=>{
  const row=(id,account='a')=>({id,account})
  const six=['1','2','3','4','5','6'].map(id=>row(id))
  const plan=launchPlan(six,new Map([['a',4]]))
  assert.deepEqual(plan.send.map(r=>r.id),['1','2','3','4'])
  assert.deepEqual(plan.keep.map(r=>r.id),['5','6'])
  assert.equal(launchTitle(plan.send.length,plan.keep.length),'Mettre 4 annonces en file, en garder 2')
  assert.equal(launchTitle(1,3),'Mettre 1 annonce en file, en garder 3')
  assert.equal(launchTitle(6),'Mettre en file · 6 annonces')
  // Chaque compte a son plafond ; un plafond illisible laisse le serveur trancher.
  const mixed=launchPlan([row('1'),row('2','b'),row('3'),row('4','b'),row('5','c')],new Map([['a',1],['b',0]]))
  assert.deepEqual(mixed.send.map(r=>r.id),['1','5'])
  assert.deepEqual(mixed.keep.map(r=>r.id),['2','3','4'])
  assert.equal(launchPlan(six,new Map([['a',0]])).send.length,0)
  assert.equal(launchPlan(six).send.length,6)
})

test('le suivi lit les places avant de confirmer, envoie ce qui tient et garde le reste coché',async()=>{
  const cwd=fileURLToPath(new URL('..',import.meta.url))
  const bundle=await build({entryPoints:[cwd+'/src/components/PublicationTracker.jsx'],bundle:true,platform:'node',packages:'external',
    write:false,jsx:'automatic',loader:{'.css':'empty'},plugins:[{name:'tracker-fixtures',setup(build){
      build.onResolve({filter:/^\.\.\/lib\/scalency$/},()=>({path:'api',namespace:'fixture'}))
      build.onResolve({filter:/^\.\/(DailyPublicationCount|PublicationLots)$/},()=>({path:'panel',namespace:'fixture'}))
      build.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({contents:path==='api'?'export const query=(...args)=>globalThis.launchApi.read(...args);export const act=(...args)=>globalThis.launchApi.write(...args)':'export default ()=>null'}))
    }}]})
  const {window}=parseHTML('<html><body><div id="root"></div></body></html>')
  globalThis.window=window;globalThis.document=window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true
  window.HTMLElement.prototype.showModal=function(){this.setAttribute('open','')}
  const draft=n=>({kind:'draft',id:'d'+n,version:3,account:'a',title:'Robe '+n,state:'draft',batch:'ready',actions:['launch','discard']})
  let drafts=[1,2,3,4,5,6].map(draft),remaining=4,refuse=false
  const writes=[],capacityReads=[]
  globalThis.launchApi={
    async read(view,q){
      if(view==='account-health')return {accounts:[{id:'a',login:'Alice',linked:true}]}
      if(view==='lot-capacity'){capacityReads.push(q);return {remaining}}
      assert.equal(view,'publication-tracking')
      return {accounts:[],jobs:[],drafts}
    },
    async write(action,body){
      writes.push({action,body})
      assert.equal(action,'accept-lot')
      if(refuse)throw Error('Plafond atteint pour cette sélection. Places disponibles pour ce jour : 0. Les autres fiches restent en brouillon.')
      const sent=new Set(body.entries.map(e=>e.id));drafts=drafts.filter(d=>!sent.has(d.id))
      return {id:'lot-1',count:body.entries.length}
    }
  }
  const require=createRequire(import.meta.url),React=require('react'),{createRoot}=require('react-dom/client')
  const mod=new Module(fileURLToPath(import.meta.url));mod.paths=Module._nodeModulePaths(cwd);mod._compile(bundle.outputFiles[0].text,mod.id)
  const root=createRoot(document.getElementById('root'))
  const settle=(ms=0)=>React.act(async()=>{await new Promise(done=>setTimeout(done,ms))})
  const press=async label=>{
    const button=[...document.querySelectorAll('button')].find(b=>b.textContent.startsWith(label))
    assert.ok(button,'bouton « '+label+' » absent')
    await React.act(async()=>button.click());await settle()
  }
  const pickAll=async()=>{
    for(const cover of [...document.querySelectorAll('.pub-row:not(.chosen) .pub-cover')])await React.act(async()=>cover.click())
  }
  const chosen=()=>[...document.querySelectorAll('.pub-row.chosen h3')].map(h=>h.textContent)
  try{
    await React.act(async()=>root.render(React.createElement(mod.exports.default,{params:{tab:'drafts',account:'a'}})))
    // La recherche remet la sélection à zéro 280 ms après l'ouverture : on coche ensuite.
    await settle(330)
    await pickAll()
    assert.equal(chosen().length,6)
    await press('Mettre en file (6)')
    // Places lues avant la confirmation, pour le compte et le jour d'envoi.
    assert.equal(capacityReads.length,1)
    assert.equal(capacityReads[0].account,'a')
    assert.match(capacityReads[0].day,/^\d{4}-\d{2}-\d{2}$/)
    assert.equal(writes.length,0)
    assert.equal(document.querySelector('#pub-confirm').textContent,'Mettre 4 annonces en file, en garder 2')
    assert.deepEqual([...document.querySelectorAll('dialog li')].map(li=>li.textContent),['Robe 1','Robe 2','Robe 3','Robe 4'])
    await press('Confirmer')
    assert.deepEqual(writes[0].body,{account:'a',entries:['d1','d2','d3','d4'].map(id=>({id,version:3}))})
    assert.deepEqual(chosen(),['Robe 5','Robe 6'])
    assert.match(document.querySelector('.pub-receipt').textContent,/2 annonces gardées en brouillon/)
    // Plus aucune place : rien n'est envoyé et la sélection reste telle quelle.
    remaining=0
    await press('Mettre en file (2)')
    assert.equal(writes.length,1)
    assert.equal(document.querySelector('dialog'),null)
    assert.match(document.querySelector('.pub-receipt').textContent,/Plus de place aujourd’hui sur Alice/)
    assert.deepEqual(chosen(),['Robe 5','Robe 6'])
    // Le plafond change entre la lecture et l'envoi : le serveur refuse, tout reste coché.
    remaining=1;refuse=true
    await press('Mettre en file (2)')
    assert.equal(document.querySelector('#pub-confirm').textContent,'Mettre 1 annonce en file, en garder 1')
    await press('Confirmer')
    assert.equal(writes.length,2)
    assert.deepEqual(writes[1].body.entries,[{id:'d5',version:3}])
    assert.match(document.querySelector('.pub-receipt').textContent,/Plafond atteint/)
    assert.deepEqual(chosen(),['Robe 5','Robe 6'])
  }finally{
    await React.act(async()=>root.unmount())
    delete globalThis.launchApi;delete globalThis.window;delete globalThis.document;delete globalThis.IS_REACT_ACT_ENVIRONMENT
  }
})
