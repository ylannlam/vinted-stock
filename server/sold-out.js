import {usableSizes} from './catalog-allocation-filters.js'
import {readParts} from './paged-read.js'
import {variantForSize} from '../src/lib/library.js'
import {sizeFromTitle} from '../src/lib/soldSize.js'

// Annonce encore en ligne alors que SHEIN n'a plus la taille : si elle se vend, la robe ne peut plus être achetée.
// Une lecture de plus de deux jours ne prouve rien (la taille a pu revenir) : l'annonce n'est alors pas signalée.
export const soldOutWindow=48*3600000
export function soldOutReason(size,product,now=Date.now()){
  if(!product||!String(size||'').trim())return null
  const seen=Date.parse(product.last_checked_at)
  if(!(now-seen<=soldOutWindow)||product.collection_status!=='completed')return null
  const sizes=usableSizes(product)
  if(!sizes.length)return null
  const variant=variantForSize({sizes},size)
  if(variant?.availability==='unavailable')return {why:'size',size:variant.size,seen:product.last_checked_at}
  // Fiche entièrement épuisée : la taille de l'annonce n'a pas besoin d'être reconnue.
  return sizes.every(s=>s.availability==='unavailable')?{why:'all',size:String(size).trim(),seen:product.last_checked_at}:null
}
const key=(account,id)=>account+'\n'+id
export const soldOutKey=key
// inventory : lignes de scalency_catalog_inventory. Rend, par annonce en ligne, la raison de la rupture.
export function soldOutListings(inventory,products,units=[],now=Date.now()){
  const byId=new Map(products.map(p=>[p.id,p])),found=new Map()
  for(const r of inventory){
    const ad=r.payload||{}
    if(!r.product_id||ad.status!=='active'||ad.sold===true)continue
    // Une pièce déjà à la maison part pour cette annonce : SHEIN n'a plus d'importance.
    if(r.item_id&&r.physical_status==='en_stock')continue
    const size=r.listed_size||sizeFromTitle(ad.title)
    const reason=soldOutReason(size,byId.get(r.product_id),now)
    if(!reason)continue
    if(units.some(u=>u.product_id===r.product_id&&variantForSize({sizes:[{size:u.size}]},size)))continue
    found.set(key(r.account,r.remote_id),{...reason,url:byId.get(r.product_id).supplier_url||null})
  }
  return found
}
const check=r=>{if(r.error)throw r.error;return r.data}
export async function readSoldOut(db,inventory,now=Date.now()){
  const ids=[...new Set(inventory.filter(r=>r.product_id&&r.payload?.status==='active'&&r.payload.sold!==true).map(r=>r.product_id))]
  if(!ids.length)return new Map()
  const [products,units]=await Promise.all([
    readParts(ids,async part=>check(await db.from('catalog_products').select('id,sizes,last_checked_at,collection_status,supplier_url').in('id',part))),
    readParts(ids,async part=>check(await db.from('scalency_physical_catalog').select('product_id,size').eq('status','en_stock').in('product_id',part)))
  ])
  return soldOutListings(inventory,products.flat(),units.flat(),now)
}
