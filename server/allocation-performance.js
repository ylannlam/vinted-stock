// « Les plus vues et vendues d'abord » : each dress already posted is scored from its Scalency listings,
// half on its sales and half on its interest (views + favourites per day online), across every account.
// Dresses that work come first, then dresses never posted (they still get their chance), then the weak ones.
import {pages} from './preparation-eligibility.js'

const normalize=value=>String(value||'').trim().toLowerCase()
const DAY=86400000
// A favourite weighs like several views: it is often a sale to come.
export const FAVOURITE_WEIGHT=3

function daysOnline(row,now){
  const age=row.age==null||row.age===''?NaN:Number(row.age)
  if(Number.isFinite(age)&&age>=0)return Math.max(1,age)
  const at=Date.parse(row.published||'')
  return Number.isFinite(at)?Math.max(1,(now-at)/DAY):1
}
// Percentile rank in [0,1]; equal values share the same rank.
function percentiles(values){
  const sorted=[...values].sort((a,b)=>a-b),n=sorted.length,rank=new Map()
  for(let i=0;i<n;){
    let j=i;while(j+1<n&&sorted[j+1]===sorted[i])j++
    rank.set(sorted[i],n===1?1:((i+j)/2)/(n-1))
    i=j+1
  }
  return v=>rank.get(v)
}

// rows: Scalency listings {sku,views,favourites,sold,age,published}; skuToProduct: normalised SKU -> product id.
export function performanceByProduct(rows,skuToProduct,now=Date.now()){
  const stats=new Map()
  for(const row of rows){
    const id=skuToProduct.get(normalize(row.sku))
    if(!id)continue
    const s=stats.get(id)||{listings:0,sales:0,views:0,favourites:0,days:0}
    s.listings++
    if(row.sold===true||row.sold==='true')s.sales++
    s.views+=Math.max(0,Number(row.views)||0)
    s.favourites+=Math.max(0,Number(row.favourites)||0)
    s.days+=daysOnline(row,now)
    stats.set(id,s)
  }
  const list=[...stats.values()]
  for(const s of list)s.interest=(s.views+FAVOURITE_WEIGHT*s.favourites)/s.days
  const salesRank=percentiles(list.map(s=>s.sales)),interestRank=percentiles(list.map(s=>s.interest))
  for(const s of list){
    s.score=(salesRank(s.sales)+interestRank(s.interest))/2
    // Tier 0: sells or draws views above the middle. Tier 2: posted but weak. Never posted: tier 1 (see the ordering).
    // A dress posted with no sale, no view and no favourite never passes a dress never tried.
    s.tier=s.sales>0||(s.interest>0&&s.score>=0.5)?0:2
  }
  return stats
}

// Scores are computed once for the whole dressing, then kept a few minutes: they never depend on the
// articles selected or loaded, so the preview and the click rank the same way.
// Each listing goes to the dress resolved by scalency_catalog_inventory (unique SKU, supplier link, draft or order).
const CACHE_MS=5*60000
let cache=null
async function dressingStats(db,now){
  if(cache&&cache.db===db&&now-cache.at<CACHE_MS)return cache.stats
  // The inventory view also links listings posted without SKU, through their draft or their order.
  const raw=await pages(()=>db.from('scalency_catalog_inventory')
    .select('remote_id,account,product_id,sku:resolved_sku,views:payload->>views,favourites:payload->>favourites,sold:payload->>sold,age:payload->>age_days,published:payload->>published_at')
    .order('account').order('remote_id'))
  // The view already resolves the dress (unique SKU, supplier link, draft) and leaves it empty when they disagree:
  // such a listing counts for no dress.
  const rows=raw.filter(r=>r.product_id).map(r=>({...r,sku:r.product_id})),skuToProduct=new Map(rows.map(r=>[normalize(r.product_id),r.product_id]))
  // Only a complete reading is kept: a failed one is retried at the next click.
  const stats=performanceByProduct(rows,skuToProduct,now)
  cache={db,at:now,stats}
  return stats
}
export function clearPerformanceCache(){cache=null}

export async function attachPerformance(db,products,now=Date.now()){
  const stats=await dressingStats(db,now)
  for(const p of products)p.performance=stats.get(p.id)||null
  return products
}
// The catalogue of a run is scored once, whatever path asks for the performance order.
export async function ensurePerformance(db,catalog,scope){
  if(scope?.order!=='performance'||catalog.scored)return catalog
  await attachPerformance(db,catalog.products)
  catalog.scored=true
  return catalog
}

// Best first; never posted in the middle; ties by the usual order.
export function byPerformance(fallback){
  const tier=item=>item.product.performance?item.product.performance.tier:1
  const score=item=>item.product.performance?.score??0
  return (a,b)=>tier(a)-tier(b)||score(b)-score(a)||fallback(a,b)
}
