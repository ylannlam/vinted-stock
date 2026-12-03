import {AppError} from './dotb.js'
import {manualProductIds} from './manual-catalog.js'
import {pages} from './preparation-eligibility.js'
import {productCategory,variantForSize} from '../src/lib/library.js'

const settingsId='catalog-allocation-filters-v1'
const check=r=>{if(r.error)throw r.error;return r.data}
export const noPriceFilters={maxPrice:null,maxRise:null}

export function allocationFilters(value){
  if(!value||typeof value!=='object'||Array.isArray(value))throw new AppError('Réglages de prix invalides.')
  function optional(key){
    const raw=value[key]
    if(raw===null||raw==='')return null
    if(!['number','string'].includes(typeof raw)||!/^\d+(?:[.,]\d{1,2})?$/.test(String(raw)))throw new AppError('Saisis un montant positif ou nul avec au maximum deux décimales.')
    const amount=Number(String(raw).replace(',','.'))
    if(!Number.isSafeInteger(Math.round(amount*100)))throw new AppError('Valeur trop grande.')
    return amount
  }
  return {maxPrice:optional('maxPrice'),maxRise:optional('maxRise')}
}
export async function readAllocationFilters(db){
  const row=check(await db.from('scalency_settings').select('value').eq('id',settingsId).maybeSingle())
  return row?allocationFilters(row.value):noPriceFilters
}
export async function saveAllocationFilters(db,input){
  const value=allocationFilters(input)
  check(await db.from('scalency_settings').upsert({id:settingsId,value},{onConflict:'id'}))
  return value
}
const cents=e=>Number(e)>0?Math.round(Number(e)*100):null
export function priceReason(product,variant,filters=noPriceFilters){
  if(productCategory(product)!=='robe'||(filters.maxPrice===null&&filters.maxRise===null))return null
  const productQuote=product.productQuote
  const variantCurrent=variant?.currency==='EUR'?cents(variant.price):null
  const useVariant=variantCurrent&&(!productQuote||Date.parse(variant.price_observed_at)>=Date.parse(productQuote.at))
  const current=useVariant?variantCurrent:productQuote?.current??(product.currency==='EUR'&&product.price_scope!=='variant'?cents(product.price):null)
  // A product-wide observation applies to every size. A size-specific one only applies to that size.
  const baseline=[productQuote&&{price:productQuote.first,at:productQuote.firstAt},variant?.price_record&&{price:variant.price_record.first,at:variant.price_record.at}]
    .filter(r=>r?.price>0).sort((a,b)=>(Date.parse(a.at)||0)-(Date.parse(b.at)||0))[0]
  const first=baseline?.price
  if(!current)return 'missing_price'
  if(filters.maxPrice!==null&&current>Math.round(filters.maxPrice*100))return 'max_price'
  if(filters.maxRise!==null){
    if(!first)return 'missing_history'
    if(BigInt(current)*10000n>BigInt(first)*(10000n+BigInt(Math.round(filters.maxRise*100))))return 'max_rise'
  }
  return null
}

export async function allocationCatalog(db){
  const [ids,filters]=await Promise.all([manualProductIds(db),readAllocationFilters(db)])
  const products=[]
  for(let offset=0;offset<ids.length;offset+=75){
    const batch=ids.slice(offset,offset+75)
    const rows=check(await db.from('scalency_product_library').select('id,supplier_id,supplier_sku,color,title,category,price,currency,price_scope,sizes,created_at').in('id',batch))
    const missing=rows.filter(p=>!p.supplier_sku).map(p=>p.id)
    const aliases=missing.length?await pages(()=>db.from('scalency_product_keys').select('product_id,sku').in('product_id',missing).order('product_id').order('sku')):[]
    const byId=new Map(rows.map(p=>[p.id,p]))
    for(const p of rows){
      const sku=[...new Set(aliases.filter(a=>a.product_id===p.id).map(a=>a.sku).filter(Boolean))]
      if(!p.supplier_sku&&sku.length===1)p.supplier_sku=sku[0]
    }
    const dresses=rows.filter(p=>productCategory(p)==='robe').map(p=>p.id)
    if(dresses.length&&(filters.maxRise!==null||filters.maxPrice!==null)){
      const history=await pages(()=>db.from('catalog_observations').select('id,product_id,price_scope,size,color,price,observed_at').in('product_id',dresses).eq('currency','EUR').gt('price',0).order('observed_at').order('created_at').order('id'))
      for(const obs of history){
        const p=byId.get(obs.product_id),amount=cents(obs.price)
        if(!p||!amount)continue
        if(obs.color&&p.color&&obs.color.trim().toLowerCase()!==p.color.trim().toLowerCase())continue
        if(obs.price_scope==='variant'){
          const row=variantForSize(p,obs.size)
          if(!row)continue
          if(!row.price_record?.first||Date.parse(obs.observed_at)<Date.parse(row.price_record.at))row.price_record={first:amount,at:obs.observed_at}
          if(!row.price_observed_at||Date.parse(obs.observed_at)>Date.parse(row.price_observed_at))Object.assign(row,{price:obs.price,currency:'EUR',price_observed_at:obs.observed_at})
        }else if(!obs.price_scope||obs.price_scope==='product'){
          p.productQuote={first:p.productQuote?.first??amount,firstAt:p.productQuote?.firstAt??obs.observed_at,current:amount,at:obs.observed_at}
        }
      }
    }
    products.push(...rows)
  }
  return {products,filters}
}
