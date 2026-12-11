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
  return [path,q.scope,q.view||q.action||q.operation,b.action].filter(Boolean).map(v=>String(v).slice(0,40)).join(' ')
}
export function meter(handler){
  return (req,res,...rest)=>{
    patch()
    const state={n:0,at:Date.now()}
    res.once?.('finish',()=>{if(state.n)console.log('db-meter',JSON.stringify({route:label(req),db:state.n,ms:Date.now()-state.at}))})
    return store.run(state,()=>handler(req,res,...rest))
  }
}
