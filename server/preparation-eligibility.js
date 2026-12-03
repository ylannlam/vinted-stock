import {createHash} from 'node:crypto'
import {manualProductIds} from './manual-catalog.js'
import {salePriceOf} from '../src/lib/library.js'
import {checkVariant,norm,priceWindows} from '../src/lib/sheinRules.js'
import {readRules} from './shein-rule-store.js'
import {variantObservations,attachObservations} from './shein-quotes.js'

const check=r=>{if(r.error)throw r.error;return r.data}
export async function pages(query){
  const result=[]
  for(let offset=0;;offset+=250){
    const page=await query().range(offset,offset+249)
    if(offset&&page.error?.code==='PGRST103')return result
    const rows=check(page)
    result.push(...rows)
    if(rows.length<250)return result
  }
}


export async function catalogCandidates(db,requested=null){
  if(requested&&!requested.size)return []
  const [manualIds,policy,pricing]=await Promise.all([manualProductIds(db),readRules(db),db.from('catalog_settings').select('pricing').eq('id',true).maybeSingle().then(check)])
  const ids=requested?manualIds.filter(id=>requested.has(id)):manualIds
  const products=[]
  for(let i=0;i<ids.length;i+=75){
    const batch=ids.slice(i,i+75)
    const [rows,uses,observations]=await Promise.all([
      db.from('scalency_product_library').select('id,supplier_id,supplier_url,supplier_sku,color,price_scope,title,category,sale_price,sold,sizes,collection_status,collection_message,last_checked_at,created_at').in('id',batch).then(check),
      requested?[]:pages(()=>db.from('shein_preparations').select('product_id').in('product_id',batch).order('id')),
      variantObservations(db,batch),
    ])
    const counts=new Map()
    for(const row of uses)counts.set(row.product_id,(counts.get(row.product_id)||0)+1)
    const missing=rows.filter(p=>!p.supplier_sku).map(p=>p.id),aliases=new Map()
    if(missing.length){
      const keys=await pages(()=>db.from('scalency_product_keys').select('product_id,sku').in('product_id',missing).order('sku'))
      for(const row of keys){const values=aliases.get(row.product_id)||[];values.push(row.sku);aliases.set(row.product_id,values)}
    }
    products.push(...rows.map(p=>({...attachObservations(p,observations),policy,pricing:pricing?.pricing,supplier_sku:p.supplier_sku||(aliases.get(p.id)?.length===1?aliases.get(p.id)[0]:null),uses:counts.get(p.id)||0})))
  }
  return products
}


export function assessPreparation(row,products,now=Date.now()){
  const p=products.get(row.product_id)
  if(!p)return {reason:'catalog',detail:'Cette robe ne figure plus dans le catalogue fournisseur.'}
  if(!p.supplier_sku||norm(p.supplier_sku)!==norm(row.sku))return {reason:'identity',detail:'Le SKU de la fiche SHEIN diffère de celui de la répartition.'}
  const assessment=checkVariant(p,row.size_label,{...p.policy,salePrice:row.price??salePriceOf(p,p.pricing,row.size_label)?.price,now})
  if(assessment.reason!=='unverified')return assessment
  const age=now-Date.parse(p.last_checked_at),ttl=priceWindows(p.policy?.rules||{}).allocationHours*3600000
  const finished=['blocked','failed'].includes(p.collection_status)||(p.collection_status==='completed'&&age>=-60000&&age<=ttl)
  return {...assessment,awaitingCheck:!finished}
}
export async function preparationEligibility(db,rows){
  const products=await catalogCandidates(db,new Set(rows.map(r=>r.product_id).filter(Boolean)))
  const byId=new Map(products.map(p=>[p.id,p])),now=Date.now()
  return new Map(rows.map(r=>[r,assessPreparation(r,byId,now)]))
}
export function allocationSlot(key,index){
  const h=createHash('sha256').update(key+'|'+index).digest('hex')
  return h.slice(0,8)+'-'+h.slice(8,12)+'-4'+h.slice(13,16)+'-a'+h.slice(17,20)+'-'+h.slice(20,32)
}


export const replacementId=id=>allocationSlot('shein-preparation-replacement:'+id,0)
async function matchingIds(db,table,column,ids){
  const matches=new Set()
  for(let i=0;i<ids.length;i+=75){
    const part=ids.slice(i,i+75)
    for(const row of await pages(()=>db.from(table).select(column).in(column,part).order(column)))matches.add(row[column])
  }
  return matches
}
const replacedKey=id=>'shein-replaced:'+id
export async function rememberReplacedPreparations(db,rows){
  if(rows.length)check(await db.from('scalency_settings').upsert(rows.map(r=>({id:replacedKey(r.id),value:true})),{onConflict:'id',ignoreDuplicates:true}))
}
export async function activePreparationRows(db,rows){
  const pending=rows.filter(r=>!r.submitted_at&&r.id)
  const [successors,retired]=await Promise.all([
    matchingIds(db,'shein_preparations','id',pending.map(r=>replacementId(r.id))),
    matchingIds(db,'scalency_settings','id',pending.map(r=>replacedKey(r.id))),
  ])
  return rows.filter(r=>r.submitted_at||!r.id||(!successors.has(replacementId(r.id))&&!retired.has(replacedKey(r.id))))
}
export async function replaceablePreparations(db,tasks){
  const ids=tasks.filter(t=>!t.submitted_at&&t.id).map(t=>t.id)
  const [uploads,drafts]=await Promise.all([
    matchingIds(db,'shein_preparation_uploads','task_id',ids),
    matchingIds(db,'listing_drafts','id',ids)
  ])
  return new Set(ids.filter(id=>!uploads.has(id)&&!drafts.has(id)))
}
