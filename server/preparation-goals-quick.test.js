import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {parseHTML} from 'linkedom'
import {Module,createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {createClient} from '@supabase/supabase-js'
import {parisDay} from '../src/lib/publications.js'
import {dailyGoals} from './preparation-allocation.js'

const file=fileURLToPath(import.meta.url),require=createRequire(file)
const row=needed=>({account:'c1',login:'Compte 1',size:'M',needed,pending:0,drafts:0,request_id:'20000000-0000-4000-8000-000000000001'})
const planOf=(needed,extra={})=>({day:parisDay(),accounts:[row(needed)],...extra})

async function open(t){
  const {window}=parseHTML('<html><body><main id="root"></main></body></html>')
  globalThis.window=window;globalThis.document=window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true
  const waiting={quick:[],full:[]},sent=[],patience=[]
  globalThis.preparationRequest=(method,body,query)=>{
    if(body?.action==='warm-listings')return Promise.resolve({ready:true})
    if(body?.action==='distribute-today'){sent.push(body);if(globalThis.preparationCut?.())return Promise.reject(Object.assign(Error('Le serveur met trop de temps à répondre.'),{transient:true}));return Promise.resolve(body.accounts.map(a=>({account:a.account,quantity:1,assigned:1,missing:0,lot:a.request_id,product_ids:[]})))}
    return new Promise((resolve,reject)=>waiting[query.includes('quick=1')?'quick':'full'].push({resolve,reject}))
  }
  // The six seconds left to Scalency are run by hand.
  const realTimeout=globalThis.setTimeout
  globalThis.setTimeout=(run,ms,...rest)=>ms===6000?(patience.push(run),0):realTimeout(run,ms,...rest)
  const {act,createElement}=require('react'),{createRoot}=require('react-dom/client')
  const compiled=await build({entryPoints:[fileURLToPath(new URL('../src/components/PreparationGoals.jsx',import.meta.url))],
    bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',packages:'external',loader:{'.css':'empty'},
    plugins:[{name:'api-fixture',setup(b){
      b.onResolve({filter:/^(\.\.\/lib|\.)\/api$/},()=>({path:'api',namespace:'fixture'}))
      b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const catalogRequest=globalThis.preparationRequest'}))
    }}]})
  const mod=new Module(file);mod.paths=Module._nodeModulePaths(fileURLToPath(new URL('..',import.meta.url)));mod._compile(compiled.outputFiles[0].text,file)
  let root
  const mount=async()=>{root=createRoot(document.getElementById('root'));await act(async()=>root.render(createElement(mod.exports.default)))}
  const unmount=()=>act(async()=>root.unmount())
  await mount()
  t.after(async()=>{await unmount();globalThis.setTimeout=realTimeout
    for(const k of ['window','document','preparationRequest','IS_REACT_ACT_ENVIRONMENT'])delete globalThis[k]})
  return {act,waiting,sent,patience,mount,unmount,text:()=>document.body.textContent,all:()=>[...document.querySelectorAll('button')].find(b=>b.className==='sh-primary')}
}

test('le planning s’affiche depuis la base sans attendre Scalency, puis la réponse complète le remplace',async t=>{
  const ui=await open(t)
  assert.match(ui.text(),/Lecture du planning/)
  await ui.act(async()=>ui.waiting.quick[0].resolve(planOf(3,{partial:true})))
  assert.match(ui.text(),/Compte 1/);assert.match(ui.text(),/sur 3/);assert.doesNotMatch(ui.text(),/Lecture du planning/)
  // Scalency has not answered: nothing is distributed yet.
  assert.equal(ui.all().disabled,true);assert.match(ui.text(),/Dernière vérification chez Scalency/)
  await ui.act(async()=>ui.waiting.full[0].resolve(planOf(2)))
  assert.match(ui.text(),/sur 2/);assert.equal(ui.all().disabled,false);assert.doesNotMatch(ui.text(),/vérification/)
})

test('une lecture rapide arrivée après la complète ne la remplace pas',async t=>{
  const ui=await open(t)
  await ui.act(async()=>ui.waiting.full[0].resolve(planOf(2)))
  await ui.act(async()=>ui.waiting.quick[0].resolve(planOf(9,{partial:true})))
  assert.match(ui.text(),/sur 2/);assert.doesNotMatch(ui.text(),/sur 9/)
})

test('Scalency muet : les boutons se débloquent après six secondes et la répartition n’attend pas sa réponse',async t=>{
  const ui=await open(t)
  await ui.act(async()=>ui.waiting.quick[0].resolve(planOf(3,{partial:true})))
  assert.equal(ui.all().disabled,true)
  await ui.act(async()=>ui.patience.forEach(run=>run()))
  assert.equal(ui.all().disabled,false);assert.match(ui.text(),/Scalency répond lentement/)
  await ui.act(async()=>ui.all().click())
  assert.equal(ui.sent.length,1)
  await ui.act(async()=>ui.waiting.quick[1].resolve(planOf(0,{partial:true})))
  assert.doesNotMatch(ui.text(),/Répartition en cours/);assert.match(ui.text(),/1 compte complet/)
  // The first full answer, older than the distribution, no longer counts.
  await ui.act(async()=>ui.waiting.full[0].resolve(planOf(3)))
  assert.doesNotMatch(ui.text(),/sur 3/)
})

test('revenir sur le planning montre aussitôt le dernier connu, et une lecture rapide en échec attend la complète',async t=>{
  const ui=await open(t)
  await ui.act(async()=>ui.waiting.quick[0].reject(Error('base')))
  assert.match(ui.text(),/Lecture du planning/)
  await ui.act(async()=>ui.waiting.full[0].resolve(planOf(4)))
  await ui.unmount();await ui.mount()
  assert.match(ui.text(),/sur 4/);assert.equal(ui.all().disabled,true)
})

test('la lecture rapide ne demande rien à Scalency et n’écrit rien',async t=>{
  t.mock.method(globalThis,'fetch',async()=>{throw Error('Scalency ne doit pas être appelé')})
  const accounts=[{remote_id:'vt-1',payload:{login:'ok',linked:true,agent:{paused:false}}},{remote_id:'vt-2',payload:{login:'banni',linked:true,agent:{paused:false}}}]
  const db=createClient('https://fixture.test','fixture',{global:{fetch:async(url,init)=>{
    const u=new URL(url),table=u.pathname.split('/').pop(),id=u.searchParams.get('id')||''
    if(table==='scalency_daily_capacity')return Response.json({day:JSON.parse(init.body).p_day,day_limit:5,posted:0,reserved:0,remaining:5})
    if(table==='scalency_publication_planning')return Response.json({accounts:[]})
    assert.ok(['GET','HEAD'].includes(init.method),'aucune écriture : '+init.method+' '+table)
    if(table==='vinted_accounts')return Response.json([],{headers:{'content-range':'*/0'}})
    if(table==='scalency_records')return Response.json(accounts)
    if(table==='scalency_sync')return Response.json({updated_at:new Date().toISOString()})
    if(id.includes('profile-ban:'))return Response.json([{id:'profile-ban:vt-2',value:{status:'banned',checked_at:new Date().toISOString()}}])
    return Response.json([])
  }}})
  const plan=await dailyGoals(db,{id:'u'},{quick:true})
  assert.equal(plan.partial,true)
  assert.deepEqual(plan.accounts.map(a=>[a.login,a.needed]),[['ok',5]])
  assert.deepEqual(plan.excluded.map(a=>a.login),['banni'])
})

test('Scalency en erreur avant la base : le planning s’affiche quand même, avec le message',async t=>{
  const ui=await open(t)
  await ui.act(async()=>ui.waiting.full[0].reject(Error('État du compte indisponible')))
  await ui.act(async()=>ui.waiting.quick[0].resolve(planOf(3,{partial:true})))
  assert.match(ui.text(),/sur 3/);assert.match(ui.text(),/État du compte indisponible/)
})

test('réponse trop longue : la même demande est renvoyée une fois, sans message d’erreur',async t=>{
  const ui=await open(t)
  await ui.act(async()=>ui.waiting.full[0].resolve(planOf(3)))
  let cuts=1
  globalThis.preparationCut=()=>cuts-->0
  t.after(()=>{delete globalThis.preparationCut})
  await ui.act(async()=>ui.all().click())
  assert.equal(ui.sent.length,2);assert.deepEqual(ui.sent[0],ui.sent[1],'même demande, même numéro : jamais une seconde répartition')
  await ui.act(async()=>ui.waiting.quick[1].resolve(planOf(0,{partial:true})))
  assert.doesNotMatch(ui.text(),/trop de temps/);assert.match(ui.text(),/1 compte complet/)
})
