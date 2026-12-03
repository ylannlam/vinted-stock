import {measurementAssessment,reconcileCatalogMeasures} from '../src/lib/library.js'
import {manualProductIds} from '../server/manual-catalog.js'
import {notifyCollector} from '../server/collector-wake.js'

const marker='catalog-garment-measures-v1'
const columns='id,supplier_id,supplier_sku,supplier_url,sizes,details,updated_at,collection_status'
const checked=r=>{if(r.error)throw r.error;return r.data}

async function currentPreparations(db){
  const ids=new Set()
  let cursor
  for(;;){
    let q=db.from('shein_preparations').select('id,product_id').is('submitted_at',null).order('id').limit(200)
    if(cursor)q=q.gt('id',cursor)
    const page=checked(await q)
    for(const row of page)ids.add(row.product_id)
    if(page.length<200)return ids
    cursor=page.at(-1).id
  }
}

async function queueGuide(db,product,started){
  if(product.collection_status==='blocked'||!product.supplier_id)return false
  const key='product:'+product.supplier_id
  const keys=[key,...(product.supplier_sku?['sku:'+product.supplier_sku.toLowerCase()]:[])]
  const latest=checked(await db.from('catalog_collection_jobs').select('status,created_at')
    .in('reference_key',keys).order('created_at',{ascending:false}).limit(1))[0]
  if(latest&&(['queued','running','blocked'].includes(latest.status)||latest.created_at>=started))return false
  const ref={reference_key:key,input:product.supplier_url,expected_supplier_id:product.supplier_id,expected_sku:product.supplier_sku}
  return checked(await db.rpc('library_add_references',{p_refs:[ref],p_source:'manual',p_user:null}))>0
}

export async function repairCatalogMeasures(db){
  const existing=checked(await db.from('scalency_settings').select('value').eq('id',marker).maybeSingle())?.value
  if(existing?.complete)return existing
  if(!existing)checked(await db.from('scalency_settings').upsert({id:marker,value:{started:new Date().toISOString()}},{onConflict:'id',ignoreDuplicates:true}))
  const {started}=checked(await db.from('scalency_settings').select('value').eq('id',marker).single()).value
  const [manual,active]=await Promise.all([manualProductIds(db),currentPreparations(db)])
  for(const id of manual)active.add(id)
  const audit={started,products:0,corrected:0,withheldSizes:0,queued:0,concurrent:0,conflictsRemaining:0}
  let cursor
  for(;;){
    let q=db.from('catalog_products').select(columns).order('id').limit(60)
    if(cursor)q=q.gt('id',cursor)
    const page=checked(await q)
    for(let product of page){
      audit.products++
      const clean=reconcileCatalogMeasures(product)
      if(clean!==product){
        const saved=checked(await db.from('catalog_products').update({sizes:clean.sizes,updated_at:new Date().toISOString()})
          .eq('id',product.id).eq('updated_at',product.updated_at).select(columns).maybeSingle())
        if(!saved){audit.concurrent++;continue}
        product=saved
        audit.corrected++
      }
      const sizes=Array.isArray(product.sizes)?product.sizes:[]
      const withheld=sizes.filter(row=>row?.unconfirmed_measures?.length).length
      audit.withheldSizes+=withheld
      audit.conflictsRemaining+=sizes.filter(row=>row?.size&&measurementAssessment(product,row.size).conflicts.length).length
      if(withheld&&active.has(product.id)&&await queueGuide(db,product,started))audit.queued++
    }
    if(page.length<60)break
    cursor=page.at(-1).id
  }
  if(audit.queued)await notifyCollector(db)
  const result={...audit,complete:!audit.concurrent&&!audit.conflictsRemaining}
  checked(await db.from('scalency_settings').upsert({id:marker,value:result}))
  return result
}
