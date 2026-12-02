import {AppError} from './dotb.js'
import {readPage} from './pagination.js'
import {dressRemovalKeys,removalPreview} from '../src/lib/catalogRemoval.js'

// Keep catalog removals separate from sales, observations and live listings.
// The existing settings table stores one namespaced key per catalog record.
const prefix='catalog-removed:'
const check=result=>{if(result.error)throw result.error;return result.data}

export async function removalPage(db,offset) {
  const page=await readPage(head=>db.from('scalency_settings').select('id',{head,count:'exact'})
    .like('id',prefix+'%').order('id'),offset)
  return {removed_keys:page.data.map(row=>row.id.slice(prefix.length)),removed_count:page.count}
}

async function allRows(query) {
  const rows=[]
  const size=500
  for(let offset=0;;offset+=size){
    const result=await query().range(offset,offset+size-1)
    if(result.error?.code==='PGRST103'&&offset>0)break
    const page=check(result)
    rows.push(...page)
    if(page.length<size)break
  }
  return rows
}

export async function removeCatalogDresses(db,user,body) {
  const confirm=body.action==='catalog-remove-dresses'
  if(confirm&&!/^[a-f0-9]{64}$/.test(body.token||''))throw new AppError('Affiche le nombre de robes avant de confirmer.')
  const [products,links,posted,removed]=await Promise.all([
    allRows(()=>db.from('scalency_product_library').select('id,title,category,supplier_sku,linked_skus').order('id')),
    allRows(()=>db.from('catalog_sku_links').select('product_id,sku').order('sku')),
    allRows(()=>db.from('scalency_posted_catalog').select('id,account_id,product_id,title,sku').order('account_id').order('id')),
    allRows(()=>db.from('scalency_settings').select('id').like('id',prefix+'%').order('id')),
  ])
  const keys=dressRemovalKeys({products,links,posted})
  for(const row of removed)keys.delete(row.id.slice(prefix.length))
  const preview=await removalPreview(keys)
  if(!confirm)return preview
  if(preview.token!==body.token)throw new AppError('Le catalogue a changé. Recompte les robes avant de confirmer.',409)
  if(!keys.size)return {removed:0}
  const value={removed_by:user.id,removed_at:new Date().toISOString()}
  // One database transaction. Concurrent confirmations cannot duplicate a removal.
  check(await db.from('scalency_settings').upsert([...keys].map(key=>({id:prefix+key,value})),
    {onConflict:'id',ignoreDuplicates:true}))
  return {removed:keys.size}
}
