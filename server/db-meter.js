import {AsyncLocalStorage} from 'node:async_hooks'

// Counts the database requests (each one goes through the Cloudflare relay, limited per day) of every API call.
const store=new AsyncLocalStorage()
let patched=false
function patch(){
  if(patched||typeof globalThis.fetch!=='function')return
  patched=true
  const base=process.env.VITE_SUPABASE_URL||''
  const original=globalThis.fetch
  globalThis.fetch=function(input,...rest){
    const url=typeof input==='string'?input:input?.url||String(input)
    const meter=store.getStore()
    if(meter&&base&&url.startsWith(base))meter.n++
    return original.call(this,input,...rest)
  }
}
function label(req){
  const q=req.query||{},b=req.body&&typeof req.body==='object'?req.body:{}
  const path=String(req.url||'').split('?')[0]
  // Only short technical names are logged, never a free value sent by the client.
  const name=v=>/^[a-z][a-z0-9_-]{0,39}$/i.test(String(v))?String(v):'autre'
  return [path.replace(/[^a-z0-9/_-]/gi,'').slice(0,40),...[q.scope,q.view||q.action||q.operation,b.action].filter(Boolean).map(name)].join(' ')
}
// Heure à partir de laquelle une lecture commencée par un autre appel peut servir à celui-ci (server/shared-read.js) :
// son arrivée pour une lecture simple ; jamais pour un appel qui enregistre, ni hors de tout appel.
export function joinFrom(){
  const state=store.getStore()
  return state&&state.reads?state.at:Infinity
}
// Repère de l'instance du serveur : dit dans le journal si deux appels simultanés ont tourné dans le même processus.
const instance=Math.random().toString(36).slice(2,6)
// Une lecture commencée par un autre appel a servi à celui-ci.
export function noteJoin(){const state=store.getStore();if(state)state.joined=(state.joined||0)+1}
export function meter(handler){
  return (req,res,...rest)=>{
    patch()
    const state={n:0,at:Date.now(),reads:req.method==='GET'}
    res.once?.('finish',()=>{if(state.n)console.log('db-meter',JSON.stringify({route:label(req),db:state.n,ms:Date.now()-state.at,i:instance,...(state.joined?{joined:state.joined}:{})}))})
    return store.run(state,()=>handler(req,res,...rest))
  }
}
