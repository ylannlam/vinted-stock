import {manualPriceCheckInputs} from './manual-catalog.js'
import {supplierPriceIntervalHours} from '../src/lib/sheinRules.js'

const interval=supplierPriceIntervalHours*3600000
const skuKey=s=>s?'sku:'+s.trim().toLowerCase():null
const productKey=id=>id?'product:'+id:null
const rowKey=id=>id?'row:'+id:null

export function duePriceReferences({refs,products,jobs},now=Date.now()){
  const byId=new Map(products.map(p=>[p.id,p]))
  const skip=new Set(),recentSuccess=new Set()
  for(const job of jobs){
    const active=['queued','running'].includes(job.status)
    if(!active&&!(Date.parse(job.finished_at||job.created_at)>now-interval))continue
    const keys=job.status==='completed'?recentSuccess:skip
    for(const key of [job.reference_key,rowKey(job.product_id),productKey(job.expected_supplier_id),skuKey(job.expected_sku)]){
      if(key)keys.add(key)
    }
  }
  for(const [key,id] of refs){
    if(!id)continue
    if(skip.has(key))skip.add(rowKey(id))
    if(recentSuccess.has(key))recentSuccess.add(rowKey(id))
  }
  const due=new Map()
  for(const [key,id] of refs){
    const p=byId.get(id)
    if(id&&!p)continue
    const checked=Date.parse(p?.last_checked_at)
    if(checked>now-interval)continue
    const supplier=p?.supplier_id||(key.startsWith('product:')?key.slice(8):null)
    const sku=p?.supplier_sku||(key.startsWith('sku:')?key.slice(4):null)
    const canonical=productKey(supplier)||skuKey(sku)
    if(!canonical||[key,canonical,rowKey(id),skuKey(sku)].some(k=>skip.has(k)||(!Number.isFinite(checked)&&recentSuccess.has(k))))continue
    if(!due.has(canonical))due.set(canonical,{checked:checked||0,ref:{reference_key:canonical,
      input:p?.supplier_url||(supplier?'https://fr.shein.com/product-p-'+supplier+'.html':sku),
      expected_supplier_id:supplier,expected_sku:sku}})
  }
  return [...due.values()].sort((a,b)=>a.checked-b.checked||a.ref.reference_key.localeCompare(b.ref.reference_key)).map(item=>item.ref)
}

export async function queueDuePriceChecks(db,now=Date.now()){
  const inputs=await manualPriceCheckInputs(db,new Date(now-interval).toISOString())
  const due=duePriceReferences(inputs,now)
  // 100 is the enqueue RPC limit. Each regular scheduled claim takes the next batch
  // after filtering out work already in the queue, including jobs from another PC.
  if(!due.length)return 0
  const {data,error}=await db.rpc('enqueue_catalog_collection',{p_refs:due.slice(0,100)})
  if(error)throw error
  return data
}

export async function recordNextPriceCheck(db,id,observedAt){
  const next=new Date(Date.parse(observedAt)+interval).toISOString()
  const {error}=await db.from('catalog_products').update({next_check_at:next})
    .eq('id',id).eq('last_checked_at',observedAt).eq('collection_status','completed').neq('next_check_at',next)
  if(error)throw error
}
