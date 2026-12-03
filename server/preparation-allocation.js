import {dayInputs,accountDay,todayInParis,dayOrderPrefix} from './preparation-day.js'
import {catalogCandidates,assessPreparation,preparationEligibility,pages,allocationSlot,replacementId,activePreparationRows,replaceablePreparations} from './preparation-eligibility.js'
export {allocationSlot} from './preparation-eligibility.js'
import {AppError,isId} from './dotb.js'
import {notifyCollector} from './collector-wake.js'

import {readAccountHealth,requireWorkspaceAccount} from './scalency-account-health.js'
import {salePriceOf,variantForSize} from '../src/lib/library.js'
import {checkVariant,ruleDefaults} from '../src/lib/sheinRules.js'
import {reserveTrial} from './shein-rule-store.js'

const check=result=>{if(result.error)throw result.error;return result.data}
const normalize=value=>String(value||'').trim().toLowerCase()
const prefix=dayOrderPrefix
const activeJobs=['queued','pending','waiting','scheduled','planned','running','sent','retry']



async function priorWork(db,account){
  const results=await Promise.all([
    pages(()=>db.from('shein_preparations').select('id,account,product_id,sku,size_label,submitted_at').eq('account',account).order('id')),
    pages(()=>db.from('listing_drafts').select('catalog_product_id,sku:fields->>sku').eq('fields->>account_id',account).order('id')),
    pages(()=>db.from('scalency_posted_catalog').select('product_id,sku').eq('account_id',account).order('id')),
    pages(()=>db.from('scalency_records').select('sku:payload->refs->>sku').eq('kind','jobs').eq('account',account).eq('payload->>type','publish').in('payload->>status',activeJobs).order('remote_id')),
    pages(()=>db.from('scalency_lot_entries').select('sku,lot:scalency_publication_lots!inner(account)').eq('lot.account',account).neq('status','failed').order('id')),
  ])
  return results.flat()
}

export function allocationPool(products,previous,size,now=Date.now()){
  const usedProducts=new Set(previous.map(p=>p.product_id||p.catalog_product_id).filter(Boolean))
  const usedSkus=new Set(previous.map(p=>normalize(p.sku)).filter(Boolean))
  const skipped={already:0,unverified:0,size:0}
  const pool=[],stale=[],reasons={}
  function skip(reason,p,detail){
    skipped[reason]=(skipped[reason]||0)+1
    const group=reasons[reason]||=[]
    if(group.length<50)group.push({sku:p.supplier_sku||p.supplier_id,detail})
  }
  for(const p of products){
    if(usedProducts.has(p.id)||usedSkus.has(normalize(p.supplier_sku))){skip('already',p);continue}
    const options={...p.policy,salePrice:salePriceOf(p,p.pricing,size)?.price,now}
    const assessment=checkVariant(p,size,options)
    if(assessment.reason){
      skip(assessment.reason,p,assessment.detail)
      const priceAlert=['history','spread'].includes(assessment.reason)&&variantForSize(p,size)?.price_alert!==assessment.reason
      if((assessment.reason==='unverified'||priceAlert)&&p.supplier_id)stale.push(p)
      continue
    }
    const variant=assessment.variant
    // The submit RPC accepts the literal SHEIN variant or an individual display token.
    const literal=String(variant.size).trim(),key=size.toUpperCase()
    const simple=literal.toUpperCase().split(/[^A-Z0-9]+/).includes(key)&&(!/^\d+$/.test(key)||!/(US|UK|IT|DE)/i.test(literal))
    pool.push({product:p,size:simple?size:literal,stable:assessment.stable})
  }
  pool.sort((a,b)=>(a.product.uses||0)-(b.product.uses||0)||String(a.product.created_at).localeCompare(String(b.product.created_at))||a.product.id.localeCompare(b.product.id))
  // Four stable choices then one newer reference, whenever both are available.
  const stable=pool.filter(x=>x.stable),newer=pool.filter(x=>!x.stable),ranked=[]
  let i=0,j=0
  while(i<stable.length||j<newer.length){
    for(let n=0;n<4&&i<stable.length;n++)ranked.push(stable[i++])
    if(j<newer.length)ranked.push(newer[j++])
  }
  return {pool:ranked,skipped,stale,reasons,skip}
}

function orderSlots(command,key,count,byId){
  return Array.from({length:count},(_,i)=>{
    const parent=command.replaces?.[i],root=parent||allocationSlot(key,i)
    let id=root
    for(let child=replacementId(id);byId.has(child);child=replacementId(id))id=child
    return {row:byId.get(id),id:parent&&id===root&&!byId.has(root)?replacementId(root):id}
  })
}
function selectedSlots(order,key,rows){
  const slots=orderSlots(order,key,order.quantity,new Map(rows.map(r=>[r.id,r])))
  return order.result?.slot_indices?order.result.slot_indices.map(i=>slots[i]):slots.slice(0,order.result?.effective??order.quantity)
}

async function currentOrderResult(db,entry){
  const {account,result}=entry.value
  const rows=await pages(()=>db.from('shein_preparations').select('id,account,product_id,sku,size_label,submitted_at').eq('account',account).order('id'))
  const slots=selectedSlots(entry.value,entry.id,rows)
  const pending=slots.map(s=>s.row).filter(r=>r&&!r.submitted_at)
  const checks=await preparationEligibility(db,pending)
  const assigned=slots.filter(({row})=>row&&(row.submitted_at||checks.has(row)&&!checks.get(row).reason)).length
  const missing=slots.length-assigned
  if(result.assigned===assigned&&result.missing===missing)return result
  return {...result,assigned,missing}
}

export async function allocationDetail(db,account,id){
  if(!isId(id))throw new AppError('Répartition invalide.')
  const key=prefix+id
  const order=check(await db.from('scalency_settings').select('value').eq('id',key).maybeSingle())?.value
  if(!order||order.account!==account)throw new AppError('Cette répartition est introuvable pour ce compte.',404)
  const rows=await pages(()=>db.from('shein_preparations').select('id').eq('account',account).order('id'))
  return {entry:{id:key,value:order},ids:selectedSlots(order,key,rows).map(s=>s.id)}
}
export async function allocationTasks(db,account,id){
  return (await allocationDetail(db,account,id)).ids
}

async function queueAllocationChecks(db,products,owner,size){
  const cutoff=new Date(Date.now()-10*60000).toISOString()
  const jobs=await pages(()=>db.from('catalog_collection_jobs')
    .select('id,reference_key,expected_supplier_id,expected_sku,product_id,status,manual_requested_at')
    .or('status.in.(queued,running),created_at.gte.'+cutoff+',finished_at.gte.'+cutoff).order('id'))
  const busy=new Set(),promote=new Set()
  for(const job of jobs){
    // A scheduled job for this product can be promoted by the existing enqueue RPC.
    if(job.status==='queued'&&!job.manual_requested_at)promote.add(job.reference_key)
    for(const key of [job.reference_key,job.product_id,job.expected_supplier_id&&'product:'+job.expected_supplier_id,
      job.expected_sku&&'sku:'+normalize(job.expected_sku)])if(key)busy.add(key)
  }
  const refs=new Map()
  // Check known matches for the requested size before products with no size
  // evidence. Only a fresh, complete reading can actually enter the lot.
  const candidates=products.map(product=>({product,knownSize:variantForSize(product,size)?.availability==='available'}))
  candidates.sort((a,b)=>Number(b.knownSize)-Number(a.knownSize)||
    String(a.product.last_checked_at||'').localeCompare(String(b.product.last_checked_at||'')))
  for(const {product:p} of candidates){
    if(!/^\d+$/.test(p.supplier_id))continue
    const key='product:'+p.supplier_id,sku='sku:'+normalize(p.supplier_sku)
    const existing=[key,sku].find(k=>promote.has(k))
    if(!existing&&[key,sku,p.id].some(k=>busy.has(k)))continue
    const reference=existing||key
    refs.set(reference,{reference_key:reference,input:p.supplier_url||'https://fr.shein.com/product-p-'+p.supplier_id+'.html',
      expected_supplier_id:p.supplier_id,expected_sku:p.supplier_sku})
    if(refs.size===20)break
  }
  if(!refs.size)return 0
  const added=check(await db.rpc('library_add_references',{p_refs:[...refs.values()],p_source:'manual',p_user:owner}))
  await notifyCollector(db)
  return added
}

async function fill(db,command,key,candidates,budget=null){
  const {account,owner,size,quantity}=command
  const previous=await priorWork(db,account)
  const byProduct=new Map(candidates.map(p=>[p.id,p]))
  const slots=rows=>orderSlots(command,key,quantity,new Map(rows.filter(r=>r.id).map(r=>[r.id,r])))
  const valid=s=>s.row&&(s.row.submitted_at||!assessPreparation(s.row,byProduct).reason)
  const initial=slots(previous)
  const indices=command.result?.slot_indices??Array.from({length:command.result?.effective??quantity},(_,i)=>i)
  const invalid=indices.filter(i=>initial[i].row&&!valid(initial[i]))
  const replaceable=await replaceablePreparations(db,invalid.map(i=>initial[i].row))
  const held=new Set(invalid.filter(i=>!replaceable.has(initial[i].id)||assessPreparation(initial[i].row,byProduct).awaitingCheck))
  const occupied=indices.filter(i=>valid(initial[i])||held.has(i))
  const open=indices.filter(i=>!valid(initial[i])&&!held.has(i))
  const chosen=budget===null?indices:[...occupied,...open.slice(0,budget)].sort((a,b)=>a-b)
  const effective=chosen.length
  const {pool,skipped,stale,reasons,skip}=allocationPool(candidates,previous,size)
  const remaining=chosen.filter(i=>!valid(initial[i])&&!held.has(i)).map(i=>initial[i].row?replacementId(initial[i].id):initial[i].id)
  for(const i of held){
    const row=initial[i].row,p=byProduct.get(row.product_id)
    if(p&&assessPreparation(row,byProduct).reason==='unverified'&&!stale.includes(p))stale.push(p)
  }
  while(remaining.length&&pool.length&&(!command.day||command.day===todayInParis())){
    const next=pool.splice(0,Math.min(remaining.length,pool.length,8))
    const allowed=await Promise.all(next.map(({product})=>reserveTrial(db,product,account,(product.policy?.rules||ruleDefaults).testAccounts)))
    const choices=next.filter(({product},i)=>{
      if(!allowed[i])skip('trials',product)
      return allowed[i]
    })
    if(!choices.length)continue
    const rows=choices.map(({product,size},i)=>({id:remaining[i],account,owner_id:owner,product_id:product.id,sku:product.supplier_sku,size_label:size}))
    const batch=await db.from('shein_preparations').insert(rows)
    if(!batch.error){for(const choice of choices)choice.product.uses=(choice.product.uses||0)+1;remaining.splice(0,rows.length);continue}
    if(batch.error.code!=='23505')throw batch.error
    // A conflicting batch is rolled back by PostgreSQL. Reuse available products for the next free slot.
    for(const row of rows){
      while(remaining.length&&check(await db.from('shein_preparations').select('id').eq('id',remaining[0]).maybeSingle()))remaining.shift()
      if(!remaining.length)break
      const result=await db.from('shein_preparations').insert({...row,id:remaining[0]})
      if(!result.error)remaining.shift()
      else if(result.error.code!=='23505')throw result.error
    }
  }
  // Another request may have finished the last slots while this one was inserting.
  const final=slots(await pages(()=>db.from('shein_preparations').select('id,account,product_id,sku,size_label,submitted_at').eq('account',account).order('id')))
  const assigned=chosen.filter(i=>valid(final[i])).length
  let refreshing=0,refresh_failed=false
  const closed=command.day&&command.day!==todayInParis()
  const kept=closed?chosen.filter(i=>valid(final[i])):chosen
  const target=kept.length
  if(assigned<target&&stale.length){
    try{refreshing=await queueAllocationChecks(db,stale,owner,size)}catch{refresh_failed=true}
  }
  return {account,assigned,missing:target-assigned,quantity,...(command.day?{effective:target}:{}),...(held.size&&!closed?{held:held.size}:{}),
    ...(kept.some((n,i)=>n!==i)?{slot_indices:kept}:{}),skipped,reasons:target>assigned?reasons:{},catalog_count:candidates.length,refreshing,refresh_failed}
}

async function runOrder(db,entry,products){
  const command=entry.value
  if(command.status==='completed')return currentOrderResult(db,entry)
  let budget=null
  if(command.day){
    if(command.day!==todayInParis())budget=0
    else{
      const inputs=await dayInputs(db,command.day,command.account)
      budget=(await accountDay(db,inputs,command.account,command.sequence)).needed
    }
  }
  const result=await fill(db,command,entry.id,products??await catalogCandidates(db),budget)
  const value={...command,status:result.missing?'pending':'completed',result,attempt:new Date().toISOString()}
  check(await db.from('scalency_settings').update({value}).eq('id',entry.id).eq('value->>status','pending'))
  return result
}

const dailyId=(day,account,sequence)=>allocationSlot('daily:'+day+':'+account,sequence)

export async function dailyGoals(db){
  const day=todayInParis()
  const [inputs,health]=await Promise.all([dayInputs(db,day),readAccountHealth(db)])
  const active=health.accounts.filter(a=>a.linked&&!a.block)
  const accounts=[]
  for(let i=0;i<active.length;i+=8){
    const cards=await Promise.all(active.slice(i,i+8).map(async a=>{
      const row=await accountDay(db,inputs,a.id)
      return {...row,login:a.login||a.id,request_id:dailyId(day,a.id,row.sequence)}
    }))
    accounts.push(...cards)
  }
  accounts.sort((a,b)=>Number(b.needed>0)-Number(a.needed>0)||a.login.localeCompare(b.login,'fr'))
  return {day,accounts}
}

// Record the selected accounts together before collecting products. The PC can finish a saved lot after the page closes.
export async function distributeToday(db,user,body){
  const {day,accounts}=body
  if(day!==todayInParis())throw new AppError('Le jour a changé. Actualise le planning.',409)
  if(!Array.isArray(accounts)||!accounts.length||accounts.length>150||accounts.some(a=>typeof a?.account!=='string'||!a.account||a.account.length>150||!isId(a.request_id))
    ||new Set(accounts.map(a=>a.account)).size!==accounts.length||new Set(accounts.map(a=>a.request_id)).size!==accounts.length)throw new AppError('Sélection de comptes invalide.')
  const [inputs,health]=await Promise.all([dayInputs(db,day),readAccountHealth(db)])
  const allowed=new Set(health.accounts.filter(a=>a.linked&&!a.block).map(a=>a.id))
  const known=new Map(inputs.orders.map(o=>[o.id,o])),commands=[],results=new Map()
  for(let i=0;i<accounts.length;i+=8){
    const part=await Promise.all(accounts.slice(i,i+8).map(async row=>{
      const {account,request_id}=row,id=prefix+request_id
      if(!allowed.has(account))return {account,error:'Ce compte est suspendu ou indisponible.'}
      const existing=known.get(id)
      if(existing){
        if(existing.value.account!==account||existing.value.day!==day)return {account,error:'Le planning a changé. Actualise les quantités.'}
        return {entry:existing}
      }
      const plan=await accountDay(db,inputs,account)
      if(request_id!==dailyId(day,account,plan.sequence))return {account,error:'Le planning a changé. Actualise les quantités.'}
      if(!plan.needed)return {account,quantity:0,effective:0,assigned:0,missing:0,lot:null}
      const size=plan.size||String(row.size||'').trim()
      if(!size||size.length>80||/[\x00-\x1f]/.test(size))return {account,error:'Renseigne la taille de ce compte.'}
      const quantity=Math.min(250,plan.needed)
      const reserved=new Set(inputs.orders.filter(o=>o.value.account===account&&o.value.status==='pending').flatMap(o=>o.value.replaces||[]))
      const replaces=(inputs.blockedTasks.get(account)||[]).filter(id=>!reserved.has(id)).slice(0,quantity)
      return {entry:{id,value:{account,owner:user.id,size,sequence:plan.sequence,day,quantity,replaces,status:'pending',attempt:new Date().toISOString()}}}
    }))
    for(const result of part){if(result.entry)commands.push(result.entry);else results.set(result.account,result)}
  }
  if(day!==todayInParis())throw new AppError('Le jour a changé. Actualise le planning.',409)
  if(commands.length){
    const newOrders=commands.filter(o=>!known.has(o.id))
    if(newOrders.length)check(await db.from('scalency_settings').upsert(newOrders,{onConflict:'id',ignoreDuplicates:true}))
    const byId=new Map()
    for(let i=0;i<commands.length;i+=50){
      const rows=check(await db.from('scalency_settings').select('id,value').in('id',commands.slice(i,i+50).map(o=>o.id)))
      for(const row of rows)byId.set(row.id,row)
    }
    const until=Date.now()+45000
    let products
    for(const command of commands){
      const entry=byId.get(command.id),account=command.value.account,lot=command.id.slice(prefix.length)
      if(!entry||entry.value.day!==day||entry.value.account!==account)throw new AppError('La répartition a changé. Actualise les quantités.',409)
      let result=entry.value.result||{quantity:entry.value.quantity,assigned:0,missing:entry.value.quantity}
      if(entry.value.status==='pending'&&Date.now()<until){
        products??=await catalogCandidates(db)
        result=await runOrder(db,entry,products)
      }else if(entry.value.status==='completed')result=await currentOrderResult(db,entry)
      results.set(account,{...result,account,lot})
    }
  }
  return accounts.map(a=>results.get(a.account))
}

export async function distribute(db,user,body){
  const {account,request_id,size,quantity}=body
  if(!isId(request_id)||typeof account!=='string'||!account||typeof size!=='string'||!size.trim()||size.length>80||/[\x00-\x1f]/.test(size)||!Number.isInteger(quantity)||quantity<1||quantity>250)throw new AppError('Choisis un compte, une taille et entre 1 et 250 articles.')
  await requireWorkspaceAccount(db,account)
  const id=prefix+request_id,command={account,owner:user.id,size:size.trim(),quantity,status:'pending',attempt:new Date().toISOString()}
  check(await db.from('scalency_settings').upsert({id,value:command},{onConflict:'id',ignoreDuplicates:true}))
  const existing=check(await db.from('scalency_settings').select('id,value').eq('id',id).single())
  if(['account','owner','size','quantity'].some(k=>command[k]!==existing.value[k]))throw new AppError('Cette répartition correspond à une autre demande.',409)
  return runOrder(db,existing)
}

export async function allocatePreparations(db,user,goals){
  if(goals!=null&&(!Array.isArray(goals)||!goals.length||goals.length>150||goals.some(g=>typeof g?.account!=='string'||!Number.isInteger(g.target)||g.target<0||g.target>250)||new Set(goals.map(g=>g.account)).size!==goals.length))throw new AppError('Objectif invalide.')
  const [orders,old]=await Promise.all([
    db.from('scalency_settings').select('id,value').like('id',prefix+'%').eq('value->>status','pending').order('value->>attempt').limit(3).then(check),
    db.from('shein_preparation_goals').select('account,owner_id,target,outstanding').gt('outstanding',0).then(check),
  ])
  if(!orders.length&&!old.length&&!goals)return []
  const health=await readAccountHealth(db)
  const allowed=new Set(health.accounts.filter(a=>a.linked&&!a.block).map(a=>a.id))
  if(goals?.some(g=>!allowed.has(g.account)))throw new AppError('Un compte est suspendu ou indisponible.',409)
  let legacy=old
  if(goals){
    legacy=goals.map(g=>({...g,owner_id:user.id,outstanding:g.target}))
    check(await db.from('shein_preparation_goals').upsert(legacy,{onConflict:'account'}))
  }
  const products=await catalogCandidates(db),report=[]
  for(const order of orders){
    if(allowed.has(order.value.account)||order.value.day&&order.value.day!==todayInParis())report.push(await runOrder(db,order,products))
    else check(await db.from('scalency_settings').update({value:{...order.value,attempt:new Date().toISOString()}}).eq('id',order.id).eq('value->>status','pending'))
  }
  for(const g of legacy.filter(g=>allowed.has(g.account))){
    const [work,pending,setting]=await Promise.all([
      pages(()=>db.from('shein_work_in_progress').select('item').eq('account',g.account).order('item')),
      pages(()=>db.from('shein_preparations').select('id,account,product_id,sku,size_label').eq('account',g.account).is('submitted_at',null).order('id')),
      db.from('scalency_settings').select('value').eq('id','listing-size:'+g.account).maybeSingle().then(check),
    ])
    const active=await activePreparationRows(db,pending),liveIds=new Set(active.map(t=>t.id)),byId=new Map(products.map(p=>[p.id,p]))
    const invalid=active.filter(t=>{const assessment=assessPreparation(t,byId);return assessment.reason&&!assessment.awaitingCheck})
    const replaceable=await replaceablePreparations(db,invalid)
    const ignored=new Set(pending.filter(t=>!liveIds.has(t.id)||replaceable.has(t.id)).map(t=>'draft:'+t.id))
    const current=work.filter(row=>!ignored.has(row.item))
    const quantity=Math.min(g.outstanding,Math.max(0,g.target-current.length)),size=setting?.value?.size
    const key=['legacy',g.account,g.target,...current.map(w=>w.item)].join('|')
    const result=quantity&&size?await fill(db,{...g,owner:g.owner_id,quantity:Math.min(quantity,32),size,replaces:[...replaceable]},key,products):{account:g.account,assigned:0}
    result.missing=quantity-result.assigned
    check(await db.from('shein_preparation_goals').update({outstanding:result.missing}).eq('account',g.account).eq('outstanding',g.outstanding).eq('target',g.target))
    report.push({...result,total:current.length+result.assigned})
  }
  return report
}
