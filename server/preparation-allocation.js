import {dayInputs,accountDay,todayInParis,dayOrderPrefix} from './preparation-day.js'
import {pages,allocationSlot,replacementId} from './preparation-eligibility.js'
export {allocationSlot} from './preparation-eligibility.js'
import {AppError,isId} from './dotb.js'
import {readAccountHealth,requireWorkspaceAccount} from './scalency-account-health.js'
import {variantForSize} from '../src/lib/library.js'
import {allocationCatalog,noPriceFilters,priceReason} from './catalog-allocation-filters.js'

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

export function allocationPool(products,previous,size,filters=noPriceFilters){
  const usedProducts=new Set(previous.map(p=>p.product_id||p.catalog_product_id).filter(Boolean))
  const usedSkus=new Set(previous.map(p=>normalize(p.sku)).filter(Boolean))
  const pool=[],skipped={},reasons={}
  function skip(reason,p){
    skipped[reason]=(skipped[reason]||0)+1
    const group=reasons[reason]||=[]
    if(group.length<50)group.push({sku:p.supplier_sku||p.supplier_id})
  }
  for(const p of products){
    const sku=normalize(p.supplier_sku)
    if(!sku){skip('identity',p);continue}
    if(usedProducts.has(p.id)||usedSkus.has(sku)){skip('already',p);continue}
    const sizes=(p.sizes||[]).filter(s=>!/(?:^|[^a-z])(tall|curvy?|curve|petite|maternity|plus size)(?:$|[^a-z])/i.test(s.size))
    const variant=variantForSize({sizes},size)
    if((p.sizes?.length&&!variant)||variant?.availability==='unavailable'){skip('size',p);continue}
    const reason=priceReason(p,variant,filters)
    if(reason){skip(reason,p);continue}
    const literal=String(variant?.size||size).trim(),key=size.toUpperCase()
    const simple=literal.toUpperCase().split(/[^A-Z0-9]+/).includes(key)&&(!/^\d+$/.test(key)||!/(US|UK|IT|DE)/i.test(literal))
    pool.push({product:p,size:simple?size:literal})
    usedProducts.add(p.id);usedSkus.add(sku)
  }
  pool.sort((a,b)=>String(a.product.created_at).localeCompare(String(b.product.created_at))||a.product.id.localeCompare(b.product.id))
  return {pool,skipped,reasons}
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

async function fill(db,command,key,catalog,budget=command.quantity){
  const {account,owner,size,quantity}=command
  const previous=await priorWork(db,account)
  const slots=Array.from({length:quantity},(_,i)=>allocationSlot(key,i))
  const occupied=new Set(previous.map(r=>r.id))
  const free=slots.filter(id=>!occupied.has(id)).slice(0,budget)
  const {pool,skipped,reasons}=allocationPool(catalog.products,previous,size,catalog.filters)
  while(free.length&&pool.length){
    const choices=pool.splice(0,Math.min(free.length,pool.length,32))
    const rows=choices.map(({product,size},i)=>({id:free[i],account,owner_id:owner,product_id:product.id,sku:product.supplier_sku,size_label:size}))
    const batch=await db.from('shein_preparations').insert(rows)
    if(!batch.error){free.splice(0,rows.length);continue}
    if(batch.error.code!=='23505')throw batch.error
    for(const row of rows){
      while(free.length&&check(await db.from('shein_preparations').select('id').eq('id',free[0]).maybeSingle()))free.shift()
      if(!free.length)break
      const result=await db.from('shein_preparations').insert({...row,id:free[0]})
      if(!result.error)free.shift()
      else if(result.error.code!=='23505')throw result.error
    }
  }
  const actual=new Set((await pages(()=>db.from('shein_preparations').select('id').eq('account',account).order('id'))).map(t=>t.id))
  const slot_indices=slots.flatMap((id,i)=>actual.has(id)?[i]:[])
  return {account,quantity,assigned:slot_indices.length,missing:quantity-slot_indices.length,slot_indices,skipped,reasons}
}

async function runOrder(db,entry,catalog){
  const command=entry.value
  if(command.status==='completed'&&command.result)return command.result
  if(command.mode!=='catalog'||command.status!=='allocating')throw new AppError('Cette ancienne demande est clôturée. Relance la répartition depuis le catalogue.',409)
  let budget=command.quantity
  if(command.day){
    const inputs=await dayInputs(db,command.day,command.account)
    budget=command.day===todayInParis()?(await accountDay(db,inputs,command.account)).needed:0
  }
  const result=await fill(db,command,entry.id,catalog??await allocationCatalog(db),budget)
  const value={...command,status:'completed',result,attempt:new Date().toISOString()}
  check(await db.from('scalency_settings').update({value}).eq('id',entry.id).eq('value->>status','allocating'))
  const winner=check(await db.from('scalency_settings').select('value').eq('id',entry.id).single())
  return winner.value.result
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

// A retried click reuses its order and deterministic task IDs.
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
      return {entry:{id,value:{mode:'catalog',account,owner:user.id,size,sequence:plan.sequence,day,quantity,status:'allocating',attempt:new Date().toISOString()}}}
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
    let catalog
    for(let i=0;i<commands.length;i+=5){
      const part=commands.slice(i,i+5)
      if(!catalog&&part.some(c=>byId.get(c.id)?.value.status==='allocating'))catalog=await allocationCatalog(db)
      await Promise.all(part.map(async command=>{
        const entry=byId.get(command.id),account=command.value.account,lot=command.id.slice(prefix.length)
        if(!entry||entry.value.day!==day||entry.value.account!==account){results.set(account,{account,error:'Le planning a changé. Actualise les quantités.'});return}
        try{results.set(account,{...await runOrder(db,entry,catalog),account,lot})}
        catch(e){results.set(account,{account,error:e instanceof AppError?e.message:'La répartition a été interrompue. Clique sur Répartir pour la reprendre.'})}
      }))
    }
  }
  return accounts.map(a=>results.get(a.account))
}

export async function distribute(db,user,body){
  const {account,request_id,size,quantity}=body
  if(!isId(request_id)||typeof account!=='string'||!account||typeof size!=='string'||!size.trim()||size.length>80||/[\x00-\x1f]/.test(size)||!Number.isInteger(quantity)||quantity<1||quantity>250)throw new AppError('Choisis un compte, une taille et entre 1 et 250 articles.')
  await requireWorkspaceAccount(db,account)
  const id=prefix+request_id,command={mode:'catalog',account,owner:user.id,size:size.trim(),quantity,status:'allocating',attempt:new Date().toISOString()}
  check(await db.from('scalency_settings').upsert({id,value:command},{onConflict:'id',ignoreDuplicates:true}))
  const existing=check(await db.from('scalency_settings').select('id,value').eq('id',id).single())
  if(['account','owner','size','quantity'].some(k=>command[k]!==existing.value[k]))throw new AppError('Cette répartition correspond à une autre demande.',409)
  return runOrder(db,existing)
}

export async function allocatePreparations(db,user,goals){
  if(goals!=null&&(!Array.isArray(goals)||!goals.length||goals.length>150||goals.some(g=>typeof g?.account!=='string'||!Number.isInteger(g.target)||g.target<0||g.target>250)||new Set(goals.map(g=>g.account)).size!==goals.length))throw new AppError('Objectif invalide.')
  if(goals==null)return []
  const plan=await dailyGoals(db),report=[]
  for(const goal of goals){
    const card=plan.accounts.find(a=>a.account===goal.account)
    if(!card)throw new AppError('Un compte est suspendu ou indisponible.',409)
    const quantity=Math.min(card.needed,Math.max(0,goal.target-card.pending-card.drafts))
    if(!quantity||!card.size){report.push({account:goal.account,assigned:0,missing:quantity});continue}
    report.push(await distribute(db,user,{account:goal.account,quantity,size:card.size,request_id:allocationSlot('catalog-target:'+plan.day+':'+goal.account+':'+goal.target,card.pending+card.drafts)}))
  }
  return report
}
