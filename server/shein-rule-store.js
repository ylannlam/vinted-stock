import {createHash,randomUUID} from 'node:crypto'
import {AppError} from './dotb.js'
import {CATEGORIES} from '../src/lib/library.js'
import {norm,ruleDefaults,priceWindows} from '../src/lib/sheinRules.js'
import {parisDay,validDay} from '../src/lib/publications.js'

export const checked=r=>{if(r.error)throw r.error;return r.data}
export const digest=parts=>createHash('sha256').update(JSON.stringify(parts)).digest('hex')
const table='scalency_settings',policyId='shein-distribution-rules-v1',excludePrefix='shein-exclusion:'

export async function allRows(make){
  const rows=[]
  for(let n=0;;n+=250){
    const r=await make().range(n,n+249)
    if(n&&r.error?.code==='PGRST103')return rows
    const page=checked(r);rows.push(...page)
    if(page.length<250)return rows
  }
}
function number(value,min,max,integer=false){
  if(value==null||value==='')return null
  const n=Number(String(value).replace(',','.'))
  if(!Number.isFinite(n)||n<min||n>max||integer&&!Number.isInteger(n)||Math.abs(n*100-Math.round(n*100))>0.000001)throw new AppError('Valeur de règle invalide.')
  return n
}
export function normalizeRules(raw={}){
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new AppError('Réglages invalides.')
  const caps=x=>({maxCost:number(x.maxCost,0.01,10000),minCoefficient:number(x.minCoefficient,0.01,100)})
  const categories={}
  for(const [key,value] of Object.entries(raw.categories||{})){
    if(!CATEGORIES.some(([id])=>id===key)||!value)throw new AppError('Catégorie inconnue.')
    const entry=caps(value)
    if(entry.maxCost||entry.minCoefficient)categories[key]=entry
  }
  const allocationHours=number(raw.allocationHours??ruleDefaults.allocationHours,1,24,true)
  const publicationHours=number(raw.publicationHours??ruleDefaults.publicationHours,1,24,true)
  if(!allocationHours||!publicationHours||publicationHours>allocationHours)throw new AppError('Le relevé avant envoi doit être au moins aussi récent que pour la répartition.')
  return {...caps(raw),...priceWindows({allocationHours,publicationHours}),testAccounts:number(raw.testAccounts,1,100,true),categories}
}
export async function readRules(db){
  const [settings,excluded]=await Promise.all([
    db.from(table).select('value').eq('id',policyId).maybeSingle().then(checked),
    allRows(()=>db.from(table).select('id,value').like('id',excludePrefix+'%').order('id'))
  ])
  const rules={...ruleDefaults,...settings?.value}
  return {rules:{...rules,...priceWindows(rules)},exclusions:excluded.map(row=>row.value).filter(e=>!e.until||e.until>=parisDay())}
}
export async function saveRules(db,raw){
  const rules=normalizeRules(raw)
  checked(await db.from(table).upsert({id:policyId,value:rules},{onConflict:'id'}))
  return {rules}
}
export async function saveExclusion(db,body){
  const sku=String(body.sku||'').trim(),color=String(body.color||'').trim(),until=body.until||null
  if(!sku||sku.length>200||color.length>100||until&&(!validDay(until)||until<parisDay()))throw new AppError('Vérifie le SKU, le coloris et la date de fin.')
  const id=excludePrefix+digest([norm(sku),norm(color)])
  if(body.restore===true)checked(await db.from(table).delete().eq('id',id))
  else checked(await db.from(table).upsert({id,value:{sku,color,until}},{onConflict:'id'}))
  return {saved:true}
}

// A short claim bridges the allocation read and task INSERT across concurrent accounts.
// The preparation/draft rows are the durable source once the claim expires.
export async function reserveTrial(db,p,account,limit){
  if(!limit||p.sold)return true
  const id='shein-test:'+p.id
  for(let attempt=0;attempt<6;attempt++){
    const old=checked(await db.from(table).select('value').eq('id',id).maybeSingle())?.value
    const [tasks,drafts]=await Promise.all([
      allRows(()=>db.from('shein_preparations').select('account').eq('product_id',p.id).is('submitted_at',null).order('id')),
      allRows(()=>db.from('listing_drafts').select('account:fields->>account_id').eq('catalog_product_id',p.id).order('id'))
    ])
    const now=Date.now(),claims=(old?.claims||[]).filter(c=>c.until>now)
    const used=new Set([...tasks,...drafts,...claims].map(r=>r.account).filter(Boolean))
    if(!used.has(account)&&used.size>=limit)return false
    const value={revision:randomUUID(),claims:[...claims.filter(c=>c.account!==account),{account,until:now+180000}]}
    if(old){
      const updated=checked(await db.from(table).update({value}).eq('id',id).eq('value->>revision',old.revision).select('id').maybeSingle())
      if(updated)return true
    }else{
      const r=await db.from(table).insert({id,value})
      if(!r.error)return true
      if(r.error.code!=='23505')throw r.error
    }
  }
  return false
}
