import {createHash,randomUUID} from 'node:crypto'
import {AppError,isId} from './dotb.js'

const table='scalency_settings'
const controls='listing-ai:controls'
const dayKey=()=>new Date().toLocaleDateString('fr-CA',{timeZone:'Europe/Paris'})
const checked=r=>{if(r.error)throw r.error;return r.data}
export const fingerprint=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')

async function read(db,id){
  return checked(await db.from(table).select('value').eq('id',id).maybeSingle())?.value
}

// The revision predicate also serializes distinct serverless instances.
async function change(db,id,edit){
  for(let attempt=0;attempt<24;attempt++){
    const prev=await read(db,id)
    const next=edit(prev)
    if(!next)return prev
    const value={...next,revision:randomUUID()}
    const query=prev?db.from(table).update({value}).eq('id',id).eq('value->>revision',prev.revision):
      db.from(table).insert({id,value})
    const res=await query.select('id').maybeSingle()
    if(!res.error&&res.data)return value
    if(res.error&&res.error.code!=='23505')throw res.error
    await new Promise(resolve=>setTimeout(resolve,10+Math.random()*40))
  }
  throw new AppError('Plusieurs rédactions sont en cours. Réessaie dans un instant.',409)
}

export async function readAiControls(db){
  const state=await read(db,controls)
  return {daily_usd:state?.daily_usd??null,photo_count:state?.photo_count??1}
}

export async function saveAiControls(db,body){
  const limit=body.daily_usd==null||body.daily_usd===''?null:Number(String(body.daily_usd).replace(',','.'))
  const count=Number(body.photo_count)
  if((limit!==null&&(!Number.isFinite(limit)||limit<0||limit>10000))||![1,2,3].includes(count))throw new AppError('Choisis 1 à 3 photos et un plafond entre 0 et 10 000 dollars.')
  await change(db,controls,s=>({...s,daily_usd:limit,photo_count:count}))
  return {daily_usd:limit,photo_count:count}
}

export async function referenceFor(db,row,photos,context){
  const id='listing-ai:draft:'+row.id
  const paths=fingerprint(photos.map(p=>p.path))
  const prior=await read(db,id)
  const title=row.fields.title||''
  const original=prior&&title===prior.written?prior.original:title
  const sku=row.fields.sku?.trim().toLowerCase()
  const article=(sku||row.catalog_product_id)?[row.catalog_product_id||'',sku||'']:null
  // The initial cover can differ across accounts. Replacing it on a draft opts into a fresh analysis.
  const variant=prior?.paths===paths?prior.variant:prior?paths:''
  const visual=article&&photos.length===1&&row.fields.size_text?variant:paths
  const key='listing-ai:copy:'+fingerprint([3,article||row.id,visual,original,...context])
  return {key,original,async bind(written){
    checked(await db.from(table).upsert({id,value:{paths,variant,original,written}}))
  }}
}

export async function cachedCopy(db,key,generate){
  const claim=randomUUID()
  const state=await change(db,key,s=>{
    if(s?.copy)return null
    if(s?.claim&&s.until>Date.now())throw new AppError('Cette référence est déjà en cours de rédaction. Réessaie dans un instant.',409)
    return {claim,until:Date.now()+240000}
  })
  if(state.copy)return {...state.copy,cached:true}
  try{
    const copy=await generate()
    await change(db,key,s=>{if(s?.claim!==claim)throw new AppError('La rédaction a été reprise.',409);return {copy}})
    return copy
  }catch(error){
    await change(db,key,s=>s?.claim===claim?{until:0}:null).catch(()=>{})
    throw error
  }
}

function today(state,day){
  return state?.day===day?state:{...state,day,totals:{}}
}
function add(state,model,input,output){
  const totals={...state.totals},old=totals[model]||[0,0]
  totals[model]=[old[0]+input,old[1]+output]
  return {...state,totals}
}

// Reserve before each provider request. Unconfirmed usage keeps its conservative reservation until midnight in Paris.
export async function reserveAiCall(db,model,input,output){
  const day=dayKey()
  const prices=checked(await db.from('ai_prices').select('model,input_per_million,output_per_million'))
  const rates=new Map(prices.map(p=>[p.model,p]))
  await change(db,controls,old=>{
    const state=add(today(old,day),model,input,output)
    if(state.daily_usd!=null){
      let cost=0
      for(const [name,[incoming,outgoing]] of Object.entries(state.totals)){
        if(!incoming&&!outgoing)continue
        const rate=rates.get(name)
        if(!rate)throw new AppError('Renseigne le tarif de '+name+' dans Dépenses IA pour utiliser le plafond.',409)
        cost+=(incoming*Number(rate.input_per_million)+outgoing*Number(rate.output_per_million))/1e6
      }
      if(state.daily_usd===0||cost>state.daily_usd)throw new AppError('Le budget IA disponible aujourd’hui est insuffisant pour cette rédaction.',429)
    }
    return state
  })
  return async usage=>{
    if(!usage)return
    await change(db,controls,s=>s?.day===day?add(s,model,usage.input_tokens-input,usage.output_tokens-output):null)
  }
}

export async function recordAiUsage(db,usage,{listing=null,account=null,user=null}={}){
  if(!usage?.model)return
  const tokens=v=>Math.min(10000000,Math.max(0,Math.round(Number(v)||0)))
  try{checked(await db.from('ai_usage').insert({feature:'listing_text',model:String(usage.model).slice(0,100),input_tokens:tokens(usage.input_tokens),output_tokens:tokens(usage.output_tokens),listing_id:isId(listing)?listing:null,account_id:isId(account)?account:null,user_id:isId(user)?user:null}))}
  catch{console.error('listing_ai_usage_write_failed',{listing,model:usage.model})}
}
