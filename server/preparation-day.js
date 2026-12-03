import {priceEligibleTasks} from './catalog-allocation-filters.js'
import {activePreparationRows} from './preparation-eligibility.js'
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
  const [tasks,drafts,orders,sizes]=await Promise.all([
    all(()=>{
      const q=db.from('shein_preparations').select('id,account,product_id,sku,size_label').is('submitted_at',null)
      return account?q.eq('account',account):q
    }),
    all(()=>{
      let q=db.from('listing_drafts').select('id,account:fields->>account_id,product_id:catalog_product_id,size_label:fields->>size_text,sku:fields->>sku,price:fields->>price,stock_item_id').eq('state','draft').is('published_at',null).is('vinted_id',null)
        .is('payload->>scalency_job_id',null).is('publication_task_id',null).is('dotb_item_id',null).is('inflight',null)
      return account?q.eq('fields->>account_id',account):q
    }),
    all(()=>{
      let q=db.from('scalency_settings').select('id,value').like('id',dayOrderPrefix+'%').eq('value->>day',day)
      return account?q.eq('value->>account',account):q
    }),
    db.from('scalency_settings').select('id,value').like('id','listing-size:%').then(check),
  ])
  // Submitting a task retains its ID on the draft. Parallel reads can see both sides of that transition.
  const draftIds=new Set(drafts.map(d=>d.id).filter(Boolean))
  const active=await activePreparationRows(db,tasks.filter(t=>!draftIds.has(t.id)))
  const {ready:pending}=await priceEligibleTasks(db,active)
  const counts=Object.create(null),draftCounts=new Map()
  for(const task of pending)counts[task.account]=(counts[task.account]||0)+1
  for(const draft of drafts)draftCounts.set(draft.account,(draftCounts.get(draft.account)||0)+1)
  return {day,counts,draftCounts,orders,sizes:new Map(sizes.map(s=>[s.id.slice('listing-size:'.length),s.value.size]))}
}

export async function accountDay(db,input,account){
  const {day,counts,draftCounts,orders,sizes}=input
  const capacity=check(await db.rpc('scalency_daily_capacity',{p_account:account,p_day:day}))
  if(capacity?.day!==day||!Number.isSafeInteger(capacity?.remaining)||capacity.remaining<0)throw new AppError('Le planning du jour est indisponible.',503)
  const mine=orders.filter(o=>o.value.account===account&&(!o.value.day||o.value.day===day))
  const latest=mine.filter(o=>o.value.day===day).sort((a,b)=>b.value.sequence-a.value.sequence)[0]
  const pending=Number(counts[account]||0),drafts=draftCounts.get(account)||0
  const resume=latest?.value.mode==='catalog'&&latest.value.status==='allocating'
  const completed=mine.filter(o=>o.value.status==='completed'&&o.value.result?.assigned>0).sort((a,b)=>(b.value.sequence||0)-(a.value.sequence||0))[0]
  return {day,account,size:sizes.get(account)||'',limit:capacity.day_limit,remaining:capacity.remaining,pending,drafts,waiting:0,held:0,checking:0,blocked:0,
    needed:Math.max(0,capacity.remaining-pending-drafts),sequence:resume?latest.value.sequence:(latest?.value.sequence||0)+1,
    shortage:[],latest_lot:completed?.id.slice(dayOrderPrefix.length)||null}
}
