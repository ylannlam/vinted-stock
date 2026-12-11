import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire,Module} from 'node:module'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'
import {parseHTML} from 'linkedom'

test('le suivi des lots date un statut non relu et propose la reprise d’un échec Scalency en brouillon',async()=>{
  const cwd=fileURLToPath(new URL('..',import.meta.url))
  const bundle=await build({entryPoints:[cwd+'/src/components/PublicationLots.jsx'],bundle:true,platform:'node',packages:'external',
    write:false,jsx:'automatic',loader:{'.css':'empty'},plugins:[{name:'lots-fixtures',setup(build){
      build.onResolve({filter:/^\.\.\/lib\/scalency$/},()=>({path:'api',namespace:'fixture'}))
      build.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const query=(...args)=>globalThis.lotsApi.read(...args);export const act=(...args)=>globalThis.lotsApi.write(...args)'}))
    }}]})
  const {window}=parseHTML('<html><body><div id="root"></div></body></html>')
  globalThis.window=window;globalThis.document=window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true
  window.location={hash:''}
  const entry={id:'e1',position:1,draft_id:'d1',sku:'SZ42',title:'Robe noire M',size_text:'M',status:'queued',job_id:'77',message:null,
    job:{id:'77',status:'failed',reason:'Photo refusée par Vinted'},editable:false,retryable:false,reschedulable:false,resumable:true}
  const waiting={id:'e2',position:2,draft_id:'d2',sku:'SZ43',title:'Robe rouge S',size_text:'S',status:'queued',job_id:'78',message:null,
    job:{id:'78',status:'queued'},editable:false,retryable:false,reschedulable:false}
  let answer={lots:[{id:'lot-1',account:'a',login:'Alice',created_at:'2026-12-11T09:00:00Z',entries:[entry,waiting]}],total:1,pageSize:5,
    syncDelayed:true,syncedAt:'2026-12-11T13:32:00Z'}
  const writes=[]
  globalThis.lotsApi={
    async read(view,q){assert.equal(view,'publication-lots');assert.equal(q.lot,'lot-1');return answer},
    async write(action,body){writes.push({action,body});return {id:'copie-1',state:'draft'}}
  }
  const require=createRequire(import.meta.url),React=require('react'),{createRoot}=require('react-dom/client')
  const mod=new Module(fileURLToPath(import.meta.url));mod.paths=Module._nodeModulePaths(cwd);mod._compile(bundle.outputFiles[0].text,mod.id)
  const root=createRoot(document.getElementById('root'))
  const settle=()=>React.act(async()=>{await new Promise(done=>setTimeout(done,0))})
  const button=label=>[...document.querySelectorAll('button')].find(b=>b.textContent===label)
  try{
    await React.act(async()=>root.render(React.createElement(mod.exports.default,{account:'',lotId:'lot-1'})))
    await settle()
    // Lecture Scalency en échec : le statut « en file » est daté (13 h 32 UTC = 14 h 32 à Paris en décembre).
    const notice=[...document.querySelectorAll('[role="status"]')].map(p=>p.textContent).find(text=>text.includes('Dernier statut connu'))
    assert.match(notice,/Dernier statut connu · Scalency indisponible · dernière lecture réussie le 11 déc\. 2026.*14:32/)
    // Échec déclaré par Scalency après réception : un seul bouton de reprise, sur l'annonce en échec.
    assert.equal([...document.querySelectorAll('button')].filter(b=>b.textContent==='Reprendre en brouillon').length,1)
    assert.equal(writes.length,0)
    await React.act(async()=>button('Reprendre en brouillon').click());await settle()
    assert.deepEqual(writes,[{action:'resume-lot-entry',body:{id:'e1'}}])
    assert.equal(window.location.hash,'annonces?draft=copie-1')
    // Reprise déjà créée et Scalency de nouveau lisible : lien vers le brouillon, plus de bandeau.
    answer={...answer,syncDelayed:false,syncedAt:undefined,lots:[{...answer.lots[0],entries:[{...entry,resumable:undefined,resumed:{id:'copie-1',draft:true}},waiting]}]}
    await React.act(async()=>button('Actualiser les lots').click());await settle()
    assert.equal(button('Reprendre en brouillon'),undefined)
    assert.equal(document.querySelector('a[href="#annonces?draft=copie-1"]').textContent,'Ouvrir le brouillon de reprise')
    assert.ok(!document.body.textContent.includes('Dernier statut connu'))
    assert.equal(writes.length,1)
  }finally{
    await React.act(async()=>root.unmount())
    delete globalThis.lotsApi;delete globalThis.window;delete globalThis.document;delete globalThis.IS_REACT_ACT_ENVIRONMENT
  }
})
