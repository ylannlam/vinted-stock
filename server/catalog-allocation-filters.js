import {attachPerformance} from './allocation-performance.js'
import {AppError} from './dotb.js'
import {manualProductIds} from './manual-catalog.js'
import {pages} from './preparation-eligibility.js'
import {readParts,libraryPart} from './paged-read.js'
import {productCategory,variantForSize} from '../src/lib/library.js'
import {norm,dressPurchaseLimit,moneyCents,priceWindows} from '../src/lib/sheinRules.js'
import {parisDay} from '../src/lib/publications.js'
import {readRules} from './shein-rule-store.js'
import {liftable,readPicked} from './hand-picked.js'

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
export function recordedCost(product,variant){
  const sized=variant?.currency==='EUR'?cents(variant.price):null
  const generic=product.productQuote?.current??(product.currency==='EUR'&&product.price_scope==='product'?cents(product.price):null)
  // A product-wide "from" price cannot supersede the recorded purchase cost of a concrete size.
  const genericAt=Date.parse(product.productQuote?.at||product.observed_at)
  const sizeAt=Date.parse(variant?.price_observed_at)
  if(sized&&generic&&Number.isFinite(genericAt)&&(!Number.isFinite(sizeAt)||genericAt>=sizeAt))return Math.max(sized,generic)
  return sized??generic??null
}
export function priceReason(product,variant,filters=noPriceFilters){
  if(productCategory(product)!=='robe'||(filters.maxPrice===null&&filters.maxRise===null))return null
  const productQuote=product.productQuote
  const current=recordedCost(product,variant)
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

// Publication refuses these cases anyway (sheinRules.checkVariant). Refusing them at allocation spares the photos and the text.
const otherRange=/(?:^|[^a-z])(tall|curvy?|curve|petite|maternity|plus size)(?:$|[^a-z])/i
export function policyReason(product,variant,policy,now=Date.now()){
  if(!policy)return null
  const sku=norm(product.supplier_sku),color=norm(product.color),day=parisDay()
  if((policy.exclusions||[]).some(e=>norm(e.sku)===sku&&(!e.color||norm(e.color)===color)&&(!e.until||e.until>=day)))return {reason:'excluded',detail:'Exclusion manuelle.'}
  if(['failed','blocked'].includes(product.collection_status))return {reason:'unverified',detail:product.collection_message||'Dernière lecture SHEIN en échec.'}
  if(!product.sizes?.length)return {reason:'unverified',detail:'Aucune taille lue sur la fiche.'}
  const rules=policy.rules||{},category=productCategory(product),byCategory=rules.categories?.[category]||{}
  const ceiling=category==='robe'
    ?Math.min(dressPurchaseLimit*100,moneyCents(rules.maxCost)??Infinity,moneyCents(byCategory.maxCost)??Infinity)
    :moneyCents(byCategory.maxCost??rules.maxCost)
  // The ceiling applies to the price publication checks: the size's own price when there is one.
  const cost=(variant?.currency==='EUR'?cents(variant.price):null)??recordedCost(product,variant)
  if(ceiling&&cost&&cost>ceiling)return {reason:'ceiling',detail:euro(cost)+' pour un plafond d’achat de '+euro(ceiling)+'.'}
  // Publication refuses a size costing more than 5 € above the cheapest available size (sheinRules "spread").
  // Compared on the sizes' own prices, as publication does: a product-wide price is not a size gap.
  const own=s=>s?.currency==='EUR'?cents(s.price):null
  if(own(variant)){
    // A gap is a verdict only between two prices read within the configured window (as publication does). M read today
    // against S read yesterday proves nothing: the fiche is to be read again (recheck) instead of refusing the dress for its gap.
    const ttl=priceWindows(rules).allocationHours*3600000,fresh=s=>{const at=Date.parse(s.price_observed_at);return now-at<=ttl&&at<=now+60000}
    const others=usableSizes(product).filter(s=>s.availability==='available'&&s!==variant).map(s=>({size:s.size,cost:own(s),fresh:fresh(s)})).filter(s=>s.cost)
    const lowest=list=>list.reduce((a,b)=>!a||b.cost<a.cost?b:a,null)
    const cheapest=fresh(variant)?lowest(others.filter(s=>s.fresh)):null
    if(cheapest&&own(variant)-cheapest.cost>500)return {reason:'spread',detail:variant.size+' à '+euro(own(variant))+' · '+cheapest.size+' à '+euro(cheapest.cost)+' : écart supérieur à 5 €.'}
    const doubt=lowest(others)
    if(doubt&&own(variant)-doubt.cost>500){
      const old=[!fresh(variant)&&variant.size,!doubt.fresh&&doubt.size].filter(Boolean)
      return {reason:'unverified',recheck:true,detail:'Écart entre '+variant.size+' et '+doubt.size+' à confirmer : prix de '+old.join(' et ')+' trop ancien, fiche SHEIN à relire.'}
    }
  }
  return null
}
export const usableSizes=p=>(p.sizes||[]).filter(s=>!otherRange.test(s.size))

export async function allocationCatalog(db,scope=null){
  const [manual,filters,policy]=await Promise.all([manualProductIds(db),readAllocationFilters(db),readRules(db)])
  const wanted=scope?.product_ids?.length?new Set(scope.product_ids):null
  const ids=wanted?manual.filter(id=>wanted.has(id)):manual
  const products=await allocationProducts(db,ids,filters,{sold:true})
  const scored=scope?.order==='performance'
  if(scored)await attachPerformance(db,products)
  return {products,filters,policy,scored}
}

// sold: asks the view whether each fiche was already sold, its costliest column. Only a distribution ranks by it.
export async function allocationProducts(db,ids,filters,{sold=false}={}){
  const limited=filters.maxRise!==null||filters.maxPrice!==null
  const products=await readParts(ids,async batch=>{
    // The price history only counts for dresses, but it leaves with the fiches: waiting for them doubled the delay.
    const [found,history]=await Promise.all([db.from('scalency_product_library').select('id,supplier_id,supplier_sku,color,title,category,price,currency,price_scope,observed_at,sizes,created_at,collection_status,collection_message,photo_url'+(sold?',sold':'')).in('id',batch),
      limited?pages(()=>db.from('catalog_observations').select('id,product_id,price_scope,size,color,price,observed_at').in('product_id',batch).eq('currency','EUR').gt('price',0).order('observed_at').order('created_at').order('id')):[]])
    const rows=check(found)
    const missing=rows.filter(p=>!p.supplier_sku).map(p=>p.id)
    const aliases=missing.length?await pages(()=>db.from('scalency_product_keys').select('product_id,sku').in('product_id',missing).order('product_id').order('sku')):[]
    const byId=new Map(rows.map(p=>[p.id,p]))
    for(const p of rows){
      const sku=[...new Set(aliases.filter(a=>a.product_id===p.id).map(a=>a.sku).filter(Boolean))]
      if(!p.supplier_sku&&sku.length===1)p.supplier_sku=sku[0]
    }
    const dresses=new Set(rows.filter(p=>productCategory(p)==='robe').map(p=>p.id))
    if(dresses.size&&limited){
      for(const obs of history){
        const p=byId.get(obs.product_id),amount=cents(obs.price)
        if(!p||!amount||!dresses.has(p.id))continue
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
    return rows
  },libraryPart)
  return products.flat()
}

// Apply the same saved limits to outstanding work, including tasks assigned before a settings change.
// The queue counter, the task sheet and the allocation share one verdict: a task blocked here is neither counted nor offered.
export const readLimits=db=>Promise.all([readAllocationFilters(db),readRules(db)])
export async function priceEligibleTasks(db,rows,limits=null){
  if(!rows.length)return {ready:[],blocked:[]}
  const [filters,policy]=await(limits||readLimits(db))
  const products=await allocationProducts(db,[...new Set(rows.map(r=>r.product_id).filter(Boolean))],filters)
  const byId=new Map(products.map(p=>[p.id,p]))
  const ready=[],blocked=[],verdicts=rows.map(row=>taskTerms(byId.get(row.product_id),row,filters,policy))
  const picked=await readPicked(db,rows.filter((row,i)=>row.id&&liftable(verdicts[i].reason)).map(r=>r.id))
  for(const [i,row] of rows.entries()){
    const p=byId.get(row.product_id),terms=verdicts[i]
    if(terms.reason&&!(liftable(terms.reason)&&picked.has(row.id)))blocked.push({...row,title:p?.title,detail:terms.detail,reason:terms.reason})
    else ready.push(row)
  }
  return {ready,blocked}
}

const euro=c=>new Intl.NumberFormat('fr-FR',{style:'currency',currency:'EUR'}).format(c/100)
export function taskTerms(product,task,filters,policy){
  if(!product)return {reason:'catalog',detail:'Cette fiche fournisseur est introuvable.'}
  if(!product.supplier_sku||product.supplier_sku.trim().toLowerCase()!==String(task.sku||'').trim().toLowerCase())return {reason:'identity',detail:'Le SKU de la fiche a changé.'}
  const variant=variantForSize({...product,sizes:usableSizes(product)},task.size_label)
  if(variant?.availability==='unavailable')return {reason:'size',detail:'Taille '+task.size_label+' épuisée chez SHEIN.'}
  if(String(task.size_label||'').trim()&&product.sizes?.length&&!variant)return {reason:'size',detail:'Taille '+task.size_label+' plus proposée sur la fiche SHEIN.'}
  // The filter chosen in the Catalogue speaks first: its message names the limit the user set.
  const terms=priceTerms(product,task.size_label,filters)
  if(terms.reason)return terms
  // A blocking rule keeps the recorded purchase price: the fiche still shows it and the grid can still suggest a price.
  const blocked=policyReason(product,variant,policy)
  return blocked?{...blocked,cost:terms.cost}:terms
}
export async function preparationTerms(db,task){
  const [filters,policy]=await Promise.all([readAllocationFilters(db),readRules(db)])
  const [product]=await allocationProducts(db,[task.product_id],filters)
  const terms=taskTerms(product,task,filters,policy)
  return liftable(terms.reason)&&(await readPicked(db,[task.id])).has(task.id)?{reason:null,cost:terms.cost??null}:terms
}
function priceTerms(product,size,filters){
  const variant=variantForSize(product,size)
  const cost=recordedCost(product,variant),reason=priceReason(product,variant,filters)
  const messages={
    max_price:()=>euro(cost)+' pour la taille '+size+' dépasse le plafond de '+euro(Math.round(filters.maxPrice*100))+'.',
    max_rise:()=>'La hausse dépasse la limite de '+filters.maxRise+' %.',
    missing_price:()=>'Le prix nécessaire au filtre de répartition manque.',
    missing_history:()=>'Le premier prix comparable manque pour calculer la hausse.'
  }
  if(reason)return {reason,detail:messages[reason](),cost:cost===null?null:cost/100}
  return {reason:null,cost:cost===null?null:cost/100}
}
