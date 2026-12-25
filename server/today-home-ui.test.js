import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire,Module} from 'node:module'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'

const require=createRequire(import.meta.url),React=require('react'),{renderToStaticMarkup}=require('react-dom/server')
const root=fileURLToPath(new URL('..',import.meta.url))
async function compile(options,mocks={}){
  const compiled=await build({bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',packages:'external',loader:{'.css':'empty'},external:Object.keys(mocks),...options})
  const mod=new Module(root+'virtual.js')
  mod.require=id=>id in mocks?mocks[id]:require(id)
  mod._compile(compiled.outputFiles[0].text,root+'virtual.js')
  return mod.exports
}
const nothing=()=>null
const home=day=>compile({entryPoints:[root+'src/components/TodayHome.jsx']},{'../lib/scalency':{query:()=>new Promise(()=>{})},'../lib/useCachedState':{useCachedState:()=>[day,()=>{}]},
  './DailyPublicationCount':nothing,'./ScalencyLinkNotice':nothing,'./SmallPhoto':nothing})
const html=(mod,props)=>renderToStaticMarkup(React.createElement(mod.default,props))

test('25/12/2026 : l’accueil s’affiche sans attendre les rubriques, et ne dit pas « tout est fait » avant de le savoir',async()=>{
  const empty=await home(null)
  assert.match(html(empty,{ready:false,admin:true}),/Lecture de la journée…/)
  // La journée est lue, rien à faire, mais les messages et les annonces à retirer ne sont pas encore connus.
  const quiet=await home({at:new Date().toISOString(),missing:[],sales:{late:0,pack:0,risk:0,next:[]}})
  assert.match(html(quiet,{ready:false,admin:true}),/Lecture de la journée…/)
  assert.match(html(quiet,{ready:true,groups:{},admin:true}),/Tout est fait pour l’instant\./)
  // La journée arrive avant les rubriques : ses lignes sont déjà là.
  const busy=await home({at:new Date().toISOString(),missing:[],sales:{late:0,pack:4,risk:0,next:[]}})
  assert.match(html(busy,{ready:false,admin:true}),/colis à emballer/)
})
test('des chiffres gardés d’une visite précédente sont datés tant que la nouvelle lecture n’est pas arrivée',async()=>{
  const old=await home({at:'2026-12-24T18:02:00Z',missing:[],sales:{late:0,pack:2,risk:0,next:[]}})
  const page=html(old,{ready:true,groups:{},admin:true})
  assert.match(page,/Chiffres de jeudi 19:02 · mise à jour…/)
  assert.match(page,/colis à emballer/)
  const recent=await home({at:new Date(Date.now()-30000).toISOString(),missing:[],sales:{late:0,pack:2,risk:0,next:[]}})
  assert.doesNotMatch(html(recent,{ready:true,groups:{},admin:true}),/mise à jour…/,'lecture de moins de deux minutes : rien à signaler')
})
test('la copie gardée sert de départ après un rechargement, puis la mémoire de page reprend la main',async()=>{
  const m=new Map(),before=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>{m.set(k,String(v))},removeItem:k=>{m.delete(k)},key:i=>[...m.keys()][i]??null,get length(){return m.size}}})
  try{
    const lib=await compile({stdin:{contents:"export {useCachedState} from './src/lib/useCachedState.js';export * from './src/lib/viewCache.js'",resolveDir:root}})
    const owner=()=>{},show=(key,keep)=>renderToStaticMarkup(React.createElement(()=>{const [value]=lib.useCachedState(owner,key,null,keep);return React.createElement('p',null,value?.n??'vide')}))
    lib.setViewCacheScope('lea:admin')
    lib.keepView('day',{n:'gardé'})
    assert.equal(show('day','day'),'<p>gardé</p>')
    assert.equal(show('autre'),'<p>vide</p>','sans nom, aucune copie gardée ne sert')
    lib.writeViewCache(owner,'day',{n:'frais'},lib.viewCacheEpoch())
    assert.equal(show('day','day'),'<p>frais</p>')
  }finally{if(before)Object.defineProperty(globalThis,'localStorage',before);else delete globalThis.localStorage}
})
