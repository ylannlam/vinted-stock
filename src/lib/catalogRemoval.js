import {productCategory} from './library.js'

const productKey=id=>'product:'+id
const postedKey=row=>row.product_id?productKey(row.product_id):
  row.account_id&&row.id?'posted:'+encodeURIComponent(row.account_id)+'/'+encodeURIComponent(row.id):null
const hasSku=value=>typeof value==='string'&&value.trim().length>0

// One SHEIN product can also appear on several accounts. A SKU on any of its
// linked rows protects the product in every catalog tab.
export function dressRemovalKeys({products,posted,links}) {
  const protectedIds=new Set()
  const linkCounts=new Map()
  for(const link of links){
    if(!link.product_id)continue
    linkCounts.set(link.product_id,(linkCounts.get(link.product_id)||0)+1)
    if(hasSku(link.sku))protectedIds.add(link.product_id)
  }
  for(const row of posted)if(row.product_id&&hasSku(row.sku))protectedIds.add(row.product_id)
  const keys=new Set()
  for(const product of products){
    if(productCategory(product)==='robe'&&!hasSku(product.supplier_sku)&&!protectedIds.has(product.id)
       &&!(Number(product.linked_skus)>(linkCounts.get(product.id)||0)))keys.add(productKey(product.id))
  }
  for(const row of posted){
    if(!row.product_id&&!hasSku(row.sku)&&productCategory(row)==='robe'&&postedKey(row))keys.add(postedKey(row))
  }
  return keys
}

export function visibleCatalog(data,removedKeys) {
  if(!removedKeys.length)return data
  const eligible=dressRemovalKeys(data)
  const hidden=new Set(removedKeys.filter(key=>eligible.has(key)))
  return {...data,products:data.products.filter(p=>!hidden.has(productKey(p.id))),
    posted:data.posted.filter(row=>!hidden.has(postedKey(row)))}
}

export async function removalPreview(keys) {
  const bytes=new TextEncoder().encode(JSON.stringify([...keys].sort()))
  const digest=await crypto.subtle.digest('SHA-256',bytes)
  const token=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('')
  return {count:keys.size,token}
}
