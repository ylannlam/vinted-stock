import {allocationTasks} from './preparation-allocation.js'
import {checked,readRules} from './shein-rule-store.js'
import {checkVariant} from '../src/lib/sheinRules.js'
import {notifyCollector} from './collector-wake.js'

// A small head start lets the operator prepare photos while the collector refreshes the lot.
export function lotRefreshCandidates(tasks,products,policy,now=Date.now()){
  const byId=new Map(products.map(p=>[p.id,p])),selected=new Map()
  for(const task of tasks){
    const p=byId.get(task.product_id)
    if(!p||!/^\d+$/.test(p.supplier_id))continue
    const product={...p,supplier_sku:p.supplier_sku||task.sku}
    const options={...policy,stage:'publication',now}
    const current=checkVariant(product,task.size_label,options)
    const soon=checkVariant(product,task.size_label,{...options,now:now+30*60000})
    // This prefetch has no listing sale price. Its absence cannot decide the margin here.
    if(current.reason&&!['unverified','margin'].includes(current.reason)||soon.reason!=='unverified')continue
    selected.set(p.id,product)
  }
  return [...selected.values()]
}
export async function refreshPreparationLot(db,account,lot,user){
  const [ids,policy]=await Promise.all([allocationTasks(db,account,lot),readRules(db)])
  const watching={}
  for(let i=0;i<ids.length;i+=60){
    const tasks=checked(await db.from('shein_preparations').select('id,product_id,sku,size_label')
      .eq('account',account).in('id',ids.slice(i,i+60)).is('submitted_at',null))
    if(!tasks.length)continue
    const products=checked(await db.from('scalency_product_library').select('id,supplier_id,supplier_sku,supplier_url,title,category,color,sizes,last_checked_at,collection_status,price_scope')
      .in('id',[...new Set(tasks.map(t=>t.product_id))]))
    const candidates=lotRefreshCandidates(tasks,products,policy)
    if(!candidates.length)continue
    const keys=candidates.map(p=>'product:'+p.supplier_id)
    const cutoff=new Date(Date.now()-10*60000).toISOString()
    const recent=checked(await db.from('catalog_collection_jobs').select('reference_key').in('reference_key',keys)
      .gte('manual_requested_at',cutoff))
    const recentKeys=new Set(recent.map(j=>j.reference_key))
    const refs=candidates.filter(p=>!recentKeys.has('product:'+p.supplier_id)).map(p=>({reference_key:'product:'+p.supplier_id,
      expected_supplier_id:p.supplier_id,expected_sku:p.supplier_sku,input:p.supplier_url||'https://fr.shein.com/product-p-'+p.supplier_id+'.html'}))
    if(refs.length){
      checked(await db.rpc('library_add_references',{p_source:'manual',p_user:user,p_refs:refs}))
      await notifyCollector(db)
    }
    const before=new Map(candidates.map(p=>[p.id,p.last_checked_at]))
    for(const t of tasks)if(before.has(t.product_id))watching[t.id]=before.get(t.product_id)||null
  }
  return {watching}
}
