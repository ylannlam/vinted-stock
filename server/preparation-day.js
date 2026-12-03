import {activePreparationRows,preparationEligibility,replaceablePreparations} from './preparation-eligibility.js'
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
      const q=db.from('shein_preparations').select('id,account,product_id,sku,size_label').is('submitted_at',null)
      return account?q.eq('account',account):q
    }),
    all(()=>{
      let q=db.from('listing_drafts').select('id,account:fields->>account_id,product_id:catalog_product_id,size_label:fields->>size_text,sku:fields->>sku,price:fields->>price,stock_item_id').eq('state','draft').is('published_at',null).is('vinted_id',null)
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
  // Submitting a task retains its ID on the draft. Parallel reads can see both sides of that transition.
  const draftIds=new Set(drafts.map(d=>d.id).filter(Boolean))
  const pending=await activePreparationRows(db,tasks.filter(t=>!draftIds.has(t.id)))
  const supplierDrafts=drafts.filter(d=>d.product_id&&!d.stock_item_id)
  const eligibility=await preparationEligibility(db,[...pending,...supplierDrafts])
  const blocked=pending.filter(t=>{
    const assessment=eligibility.get(t)
    return !assessment||assessment.reason&&!assessment.awaitingCheck
  })
  const replaceable=await replaceablePreparations(db,blocked)
  const counts=Object.create(null),draftCounts=new Map(),blockedCounts=new Map(),blockedTasks=new Map(),heldCounts=new Map(),checkingCounts=new Map()
  function increment(map,account){map.set(account,(map.get(account)||0)+1)}
  for(const task of pending){
    const assessment=eligibility.get(task)
    if(assessment&&!assessment.reason)counts[task.account]=(counts[task.account]||0)+1
    else{
      increment(blockedCounts,task.account)
      if(assessment?.awaitingCheck){
        increment(checkingCounts,task.account)
        increment(heldCounts,task.account)
      }else if(replaceable.has(task.id)){
        if(!blockedTasks.has(task.account))blockedTasks.set(task.account,[])
        blockedTasks.get(task.account).push(task.id)
      }else increment(heldCounts,task.account)
    }
  }
  for(const draft of drafts){
    const assessment=eligibility.get(draft)
    if(!draft.product_id||draft.stock_item_id||assessment&&!assessment.reason)increment(draftCounts,draft.account)
    else{
      increment(blockedCounts,draft.account)
      increment(heldCounts,draft.account)
      if(assessment?.awaitingCheck)increment(checkingCounts,draft.account)
    }
  }
  return {day,counts,draftCounts,blockedCounts,blockedTasks,heldCounts,checkingCounts,orders,legacy:new Map(legacy.map(g=>[g.account,g.outstanding])),sizes:new Map(sizes.map(s=>[s.id.slice('listing-size:'.length),s.value.size]))}
}

export function pendingLots(orders,day){
  return orders.filter(({value})=>value.status==='pending'&&(!value.day||value.day===day))
    .sort((a,b)=>(a.value.sequence||0)-(b.value.sequence||0)||a.id.localeCompare(b.id))
    .map(({id,value})=>{
      const result=value.result
      return {lot:id.slice(dayOrderPrefix.length),day:value.day||null,size:value.size,
        assigned:result?.assigned??0,missing:result?.missing??value.quantity,attempted:!!result,
        skipped:result?.skipped,reasons:result?.reasons,refresh_failed:result?.refresh_failed}
    }).filter(lot=>lot.missing>0)
}

export async function accountDay(db,input,account,beforeSequence=Infinity){
  const {day,counts,draftCounts,orders,legacy,sizes}=input
  const capacity=check(await db.rpc('scalency_daily_capacity',{p_account:account,p_day:day}))
  if(capacity?.day!==day||!Number.isSafeInteger(capacity?.remaining)||capacity.remaining<0)throw new AppError('Le planning du jour est indisponible.',503)
  const mine=orders.filter(o=>o.value.account===account&&(!o.value.day||o.value.day===day))
  const latest=mine.filter(o=>o.value.day===day).sort((a,b)=>b.value.sequence-a.value.sequence)[0]
  const waiting=mine.filter(o=>o.value.status==='pending'&&(!o.value.day||o.value.sequence<beforeSequence))
    .reduce((n,o)=>n+Math.max(0,(o.value.result?.missing??o.value.quantity)-(o.value.result?.held||0)),legacy.get(account)||0)
  const pending=Number(counts[account]||0),drafts=draftCounts.get(account)||0,held=input.heldCounts.get(account)||0
  return {day,account,size:sizes.get(account)||'',limit:capacity.day_limit,remaining:capacity.remaining,pending,drafts,waiting,held,checking:input.checkingCounts.get(account)||0,blocked:input.blockedCounts.get(account)||0,
    needed:Math.max(0,capacity.remaining-pending-drafts-waiting-held),sequence:(latest?.value.sequence||0)+1,shortage:pendingLots(mine,day),latest_lot:latest?.id.slice(dayOrderPrefix.length)||null}
}
