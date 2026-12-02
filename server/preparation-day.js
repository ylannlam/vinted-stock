import {checkVariant} from '../src/lib/sheinRules.js'
import {salePriceOf,variantForSize} from '../src/lib/library.js'
import {readRules} from './shein-rule-store.js'
import {variantObservations,attachObservations} from './shein-quotes.js'
import {parisDay} from '../src/lib/publications.js'
import {AppError} from './dotb.js'

const check=r=>{if(r.error)throw r.error;return r.data}
export const todayInParis=parisDay
export const dayOrderPrefix='shein-allocation:'

async function all(query){
  const rows=[]
  for(let offset=0;;offset+=250){
    const r=await query().order('id').range(offset,offset+249)
    if(offset&&r.error?.code==='PGRST103')return rows
    const page=check(r)
    rows.push(...page)
    if(page.length<250)return rows
  }
}

// Only unscheduled drafts belong in the preparation stock. The planning RPC already counts reservations.
export async function dayInputs(db,day,account){
  const [tasks,drafts,orders,legacy,sizes]=await Promise.all([
    all(()=>{
      const q=db.from('shein_preparations').select('account,product_id,sku,size_label').is('submitted_at',null)
      return account?q.eq('account',account):q
    }),
    all(()=>{
      let q=db.from('listing_drafts').select('account:fields->>account_id,product_id:catalog_product_id,size_label:fields->>size_text,sku:fields->>sku,price:fields->>price,stock_item_id').eq('state','draft').is('published_at',null).is('vinted_id',null)
        .is('payload->>scalency_job_id',null).is('publication_task_id',null).is('dotb_item_id',null).is('inflight',null)
      return account?q.eq('fields->>account_id',account):q
    }),
    all(()=>{
      let q=db.from('scalency_settings').select('id,value').like('id',dayOrderPrefix+'%').or('value->>day.eq.'+day+',value->>status.eq.pending')
      return account?q.eq('value->>account',account):q
    }),
    db.from('shein_preparation_goals').select('account,outstanding').gt('outstanding',0).then(check),
    db.from('scalency_settings').select('id,value').like('id','listing-size:%').then(check),
  ])
  const ids=[...new Set([...tasks,...drafts].filter(r=>r.product_id&&!r.stock_item_id).map(r=>r.product_id))]
  const products=new Map(),counts=Object.create(null),draftCounts=new Map(),blockedCounts=new Map()
  const [policy,pricing]=ids.length?await Promise.all([readRules(db),db.from('catalog_settings').select('pricing').eq('id',true).maybeSingle().then(check)]):[{},null]
  for(let i=0;i<ids.length;i+=75){
    const part=ids.slice(i,i+75)
    const [rows,observations]=await Promise.all([db.from('scalency_product_library').select('id,supplier_sku,color,price_scope,title,category,sale_price,sizes,collection_status,last_checked_at').in('id',part).then(check),variantObservations(db,part)])
    for(const row of rows)products.set(row.id,attachObservations(row,observations))
  }
  function countable(row){
    const p=products.get(row.product_id)
    if(!p||row.stock_item_id||!row.size_label)return true
    const salePrice=row.price??salePriceOf(p,pricing?.pricing,row.size_label)?.price
    const {reason}=checkVariant({...p,supplier_sku:p.supplier_sku||row.sku},row.size_label,{...policy,salePrice})
    // An unconfirmed price must be refreshed before freeing an extra place.
    if(!reason||reason==='unverified'||reason==='size'&&variantForSize(p,row.size_label)?.availability!=='unavailable')return true
    blockedCounts.set(row.account,(blockedCounts.get(row.account)||0)+1)
    return false
  }
  for(const t of tasks)if(countable(t))counts[t.account]=(counts[t.account]||0)+1
  for(const d of drafts)if(countable(d))draftCounts.set(d.account,(draftCounts.get(d.account)||0)+1)
  return {day,counts,draftCounts,blockedCounts,orders,legacy:new Map(legacy.map(g=>[g.account,g.outstanding])),sizes:new Map(sizes.map(s=>[s.id.slice('listing-size:'.length),s.value.size]))}
}

export async function accountDay(db,input,account,beforeSequence=Infinity){
  const {day,counts,draftCounts,orders,legacy,sizes}=input
  const capacity=check(await db.rpc('scalency_daily_capacity',{p_account:account,p_day:day}))
  if(capacity?.day!==day||!Number.isSafeInteger(capacity?.remaining)||capacity.remaining<0)throw new AppError('Le planning du jour est indisponible.',503)
  const mine=orders.filter(o=>o.value.account===account&&(!o.value.day||o.value.day===day))
  const latest=mine.filter(o=>o.value.day===day).sort((a,b)=>b.value.sequence-a.value.sequence)[0]
  const waiting=mine.filter(o=>o.value.status==='pending'&&(!o.value.day||o.value.sequence<beforeSequence))
    .reduce((n,o)=>n+(o.value.result?.missing??o.value.quantity),legacy.get(account)||0)
  const pending=Number(counts[account]||0),drafts=draftCounts.get(account)||0
  return {day,account,size:sizes.get(account)||'',limit:capacity.day_limit,remaining:capacity.remaining,pending,drafts,waiting,blocked:input.blockedCounts.get(account)||0,
    needed:Math.max(0,capacity.remaining-pending-drafts-waiting),sequence:(latest?.value.sequence||0)+1,shortage:mine.filter(o=>o.value.status==='pending'&&o.value.result?.missing>0).map(o=>({lot:o.id.slice(dayOrderPrefix.length),assigned:o.value.result.assigned,missing:o.value.result.missing,skipped:o.value.result.skipped,reasons:o.value.result.reasons})),latest_lot:latest?.id.slice(dayOrderPrefix.length)||null}
}
