import {priceEligibleTasks} from './catalog-allocation-filters.js'
import {activePreparationRows} from './preparation-eligibility.js'
import {parisDay} from '../src/lib/publications.js'
import {AppError} from './dotb.js'

const check=r=>{if(r.error)throw r.error;return r.data}
export const todayInParis=parisDay
export const dayOrderPrefix='shein-allocation:'
// A writing marked "running" for longer than its window was cut short (the server stopped): it is to be resumed.
// The writing of a preparation is cut after 210 s; the filling started from the atelier may last 10 minutes.
export const runningFresh=(batch,window=210000)=>batch?.status==='running'&&Date.now()-Date.parse(batch.started)<window
// status, started: the two values of payload.batch as the lists read them.
export const writingFailed=(status,started,window)=>status==='error'||status==='running'&&!runningFresh({status,started},window)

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
  const [tasks,drafts,orders,sizes,categories,stockOnly,spread]=await Promise.all([
    all(()=>{
      const q=db.from('shein_preparations').select('id,account,product_id,sku,size_label').is('submitted_at',null)
      return account?q.eq('account',account):q
    }),
    all(()=>{
      let q=db.from('listing_drafts').select('id,owner_id,batch_status:payload->batch->>status,batch_started:payload->batch->>started,account:fields->>account_id,product_id:catalog_product_id,size_label:fields->>size_text,sku:fields->>sku,price:fields->>price,stock_item_id').eq('state','draft').is('published_at',null).is('vinted_id',null)
        .is('payload->>scalency_job_id',null).is('publication_task_id',null).is('dotb_item_id',null).is('inflight',null)
      return account?q.eq('fields->>account_id',account):q
    }),
    all(()=>{
      let q=db.from('scalency_settings').select('id,value').like('id',dayOrderPrefix+'%').eq('value->>day',day)
      return account?q.eq('value->>account',account):q
    }),
    // Paginated: past the row limit of one answer, an account would silently lose its size or its fixed category.
    all(()=>db.from('scalency_settings').select('id,value').like('id','listing-size:%')),
    all(()=>db.from('scalency_settings').select('id,value').like('id','listing-category:%')),
    all(()=>db.from('scalency_settings').select('id,value').like('id','listing-stock:%')),
    // Vêtements répartis depuis les Concurrents : ils partiront seuls dès que leurs photos seront là.
    all(()=>{
      const q=db.from('listing_drafts').select('id,plan:fields->drop->plan').eq('state','draft').not('fields->drop->>plan','is',null).eq('fields->>account_id','')
      return account?q.eq('fields->drop->plan->>account',account):q
    }),
  ])
  // Submitting a task retains its ID on the draft. Parallel reads can see both sides of that transition.
  const draftIds=new Set(drafts.map(d=>d.id).filter(Boolean))
  const active=await activePreparationRows(db,tasks.filter(t=>!draftIds.has(t.id)))
  const {ready:pending}=await priceEligibleTasks(db,active)
  const counts=Object.create(null),draftCounts=new Map(),draftDetail=new Map()
  for(const task of pending)counts[task.account]=(counts[task.account]||0)+1
  // An interrupted writing counts as an error. Only the rare "running" drafts older than 210 s are looked up:
  // those born from a preparation are cut by then, the others keep the atelier's 10 minutes.
  const stale=drafts.filter(d=>d.id&&writingFailed(d.batch_status,d.batch_started)&&d.batch_status!=='error').map(d=>d.id),prepared=new Set()
  for(let i=0;i<stale.length;i+=75)for(const row of check(await db.from('shein_preparations').select('id').in('id',stale.slice(i,i+75))))prepared.add(row.id)
  // A draft in error cannot be published as is: it no longer covers a slot of the day, but stays listed so it gets fixed.
  for(const draft of drafts){
    const detail=draftDetail.get(draft.account)||{ready:0,todo:0,error:0,owners:{}}
    const kind=draft.batch_status==='ready'?'ready':writingFailed(draft.batch_status,draft.batch_started,prepared.has(draft.id)?210000:600000)?'error':'todo'
    detail[kind]++
    if(draft.owner_id)detail.owners[draft.owner_id]=(detail.owners[draft.owner_id]||0)+1
    draftDetail.set(draft.account,detail)
    if(kind!=='error')draftCounts.set(draft.account,(draftCounts.get(draft.account)||0)+1)
  }
  // Leur place du jour est prise : sinon la préparation la remplit, et leur envoi est refusé. Ceux d'un jour suivant attendent.
  const planned=new Map()
  for(const {plan} of spread)if(plan?.account&&!plan.stopped&&parisDay(plan.at)<=day)planned.set(plan.account,(planned.get(plan.account)||0)+1)
  return {day,planned,counts,draftCounts,draftDetail,orders,sizes:new Map(sizes.map(s=>[s.id.slice('listing-size:'.length),s.value.size])),
    categories:new Map((categories||[]).map(c=>[c.id.slice('listing-category:'.length),c.value?.category]).filter(([,c])=>c)),
    // Comptes « stock seulement » : ils ne reçoivent que les robes en rayon.
    stockOnly:new Set((stockOnly||[]).filter(s=>s.value?.only===true).map(s=>s.id.slice('listing-stock:'.length)))}
}
const shortageOf=order=>{
  const r=order.value.result
  return {lot:order.id.slice(dayOrderPrefix.length),size:order.value.size,quantity:r.quantity,assigned:r.assigned,missing:r.missing,skipped:r.skipped,reasons:r.reasons,attempt:order.value.attempt}
}

export async function accountDay(db,input,account,userId=null){
  const {day,counts,draftCounts,draftDetail,orders,sizes,categories}=input
  const capacity=input.capacities?.get(account)||check(await db.rpc('scalency_daily_capacity',{p_account:account,p_day:day}))
  if(capacity?.day!==day||!Number.isSafeInteger(capacity?.remaining)||capacity.remaining<0)throw new AppError('Le planning du jour est indisponible.',503)
  const mine=orders.filter(o=>o.value.account===account&&(!o.value.day||o.value.day===day))
  const latest=mine.filter(o=>o.value.day===day).sort((a,b)=>b.value.sequence-a.value.sequence)[0]
  const pending=Number(counts[account]||0),drafts=draftCounts.get(account)||0
  const resume=latest?.value.mode==='catalog'&&latest.value.status==='allocating'
  const completed=mine.filter(o=>o.value.status==='completed'&&o.value.result?.assigned>0).sort((a,b)=>(b.value.sequence||0)-(a.value.sequence||0))[0]
  const detail=draftDetail?.get(account)||{ready:0,todo:0,error:0,owners:{}}
  const others=userId?Object.entries(detail.owners).reduce((n,[owner,count])=>owner===userId?n:n+count,0):0
  // The last run of the day that left places empty stays readable after the panel is closed.
  const lastToday=mine.filter(o=>o.value.day===day&&o.value.status==='completed'&&o.value.result).sort((a,b)=>(b.value.sequence||0)-(a.value.sequence||0))[0]
  return {day,account,size:sizes.get(account)||'',category:categories?.get(account)||null,stock_only:input.stockOnly?.has(account)||false,limit:capacity.day_limit,remaining:capacity.remaining,pending,drafts,
    drafts_ready:detail.ready,drafts_todo:detail.todo,drafts_error:detail.error,drafts_others:others,
    needed:Math.max(0,capacity.remaining-pending-drafts-(input.planned?.get(account)||0)),sequence:resume?latest.value.sequence:(latest?.value.sequence||0)+1,
    shortage:lastToday?.value.result.missing>0?[shortageOf(lastToday)]:[],latest_lot:completed?.id.slice(dayOrderPrefix.length)||null}
}
