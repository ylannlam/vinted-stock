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
  const [counts,drafts,orders,legacy,sizes]=await Promise.all([
    db.rpc('shein_task_counts').then(check),
    all(()=>{
      let q=db.from('listing_drafts').select('account:fields->>account_id').eq('state','draft').is('published_at',null).is('vinted_id',null)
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
  const draftCounts=new Map()
  for(const d of drafts)draftCounts.set(d.account,(draftCounts.get(d.account)||0)+1)
  return {day,counts,draftCounts,orders,legacy:new Map(legacy.map(g=>[g.account,g.outstanding])),sizes:new Map(sizes.map(s=>[s.id.slice('listing-size:'.length),s.value.size]))}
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
  return {day,account,size:sizes.get(account)||'',limit:capacity.day_limit,remaining:capacity.remaining,pending,drafts,waiting,
    needed:Math.max(0,capacity.remaining-pending-drafts-waiting),sequence:(latest?.value.sequence||0)+1,latest_lot:latest?.id.slice(dayOrderPrefix.length)||null}
}
