import {dayInputs,accountDay,todayInParis,dayOrderPrefix} from './preparation-day.js'
import {createHash} from 'node:crypto'
import {AppError,isId} from './dotb.js'
import {notifyCollector} from './collector-wake.js'
import {manualProductIds} from './manual-catalog.js'
import {readAccountHealth,requireWorkspaceAccount} from './scalency-account-health.js'
import {salePriceOf,variantForSize} from '../src/lib/library.js'
import {checkVariant,ruleDefaults} from '../src/lib/sheinRules.js'
import {readRules,reserveTrial} from './shein-rule-store.js'
import {variantObservations,attachObservations} from './shein-quotes.js'

const check=result=>{if(result.error)throw result.error;return result.data}
const normalize=value=>String(value||'').trim().toLowerCase()
const prefix=dayOrderPrefix
const activeJobs=['queued','pending','waiting','scheduled','planned','running','sent','retry']

async function pages(query){
  const result=[]
  for(let offset=0;;offset+=250){
    const page=await query().range(offset,offset+249)
    if(offset&&page.error?.code==='PGRST103')return result
    const rows=check(page)
    result.push(...rows)
    if(rows.length<250)return result
  }
}

async function catalogCandidates(db){
  const [ids,policy,pricing]=await Promise.all([manualProductIds(db),readRules(db),db.from('catalog_settings').select('pricing').eq('id',true).maybeSingle().then(check)])
  const products=[]
  for(let i=0;i<ids.length;i+=75){
    const batch=ids.slice(i,i+75)
    const [rows,uses,observations]=await Promise.all([
      db.from('scalency_product_library').select('id,supplier_id,supplier_url,supplier_sku,color,price_scope,title,category,sale_price,sold,sizes,collection_status,last_checked_at,created_at').in('id',batch).then(check),
      pages(()=>db.from('shein_preparations').select('product_id').in('product_id',batch).order('id')),
      variantObservations(db,batch),
    ])
    const counts=new Map()
    for(const row of uses)counts.set(row.product_id,(counts.get(row.product_id)||0)+1)
    const missing=rows.filter(p=>!p.supplier_sku).map(p=>p.id),aliases=new Map()
    if(missing.length){
      const keys=await pages(()=>db.from('scalency_product_keys').select('product_id,sku').in('product_id',missing).order('sku'))
      for(const row of keys){const values=aliases.get(row.product_id)||[];values.push(row.sku);aliases.set(row.product_id,values)}
    }
    products.push(...rows.map(p=>({...attachObservations(p,observations),policy,pricing:pricing?.pricing,supplier_sku:p.supplier_sku||(aliases.get(p.id)?.length===1?aliases.get(p.id)[0]:null),uses:counts.get(p.id)||0})))
  }
  return products
}

async function priorWork(db,account){
  const results=await Promise.all([
    pages(()=>db.from('shein_preparations').select('id,product_id,sku').eq('account',account).order('id')),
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

export function allocationSlot(key,index){
  const h=createHash('sha256').update(key+'|'+index).digest('hex')
  return h.slice(0,8)+'-'+h.slice(8,12)+'-4'+h.slice(13,16)+'-a'+h.slice(17,20)+'-'+h.slice(20,32)
}

export async function allocationTasks(db,account,id){
  if(!isId(id))throw new AppError('Répartition invalide.')
  const key=prefix+id
  const order=check(await db.from('scalency_settings').select('value').eq('id',key).maybeSingle())?.value
  if(!order||order.account!==account)throw new AppError('Cette répartition est introuvable pour ce compte.',404)
  return Array.from({length:order.result?.effective??order.quantity},(_,i)=>allocationSlot(key,i))
}

async function fill(db,command,key,candidates,budget=null){
  const {account,owner,size,quantity}=command
  const previous=await priorWork(db,account)
  const present=new Set(previous.map(p=>p.id).filter(Boolean))
  const ids=Array.from({length:quantity},(_,i)=>allocationSlot(key,i))
  const existing=ids.filter(id=>present.has(id)).length
  const effective=budget===null?quantity:Math.max(existing,Math.min(command.result?.effective??quantity,existing+budget))
  const {pool,skipped,stale,reasons,skip}=allocationPool(candidates,previous,size)
  const remaining=ids.slice(0,effective).filter(id=>!present.has(id))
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
  let assigned=0
  for(let i=0;i<ids.length;i+=75){
    assigned+=check(await db.from('shein_preparations').select('id').in('id',ids.slice(i,i+75))).length
  }
  let refreshing=0,refresh_failed=false
  const closed=command.day&&command.day!==todayInParis()
  const target=closed?assigned:Math.max(assigned,effective)
  if(assigned<target&&stale.length){
    try{
      const latest=new Date(Date.now()-10*60000).toISOString()
      const refs=stale.slice().sort((a,b)=>String(a.last_checked_at||'').localeCompare(String(b.last_checked_at||''))).filter(p=>/^\d+$/.test(p.supplier_id)).slice(0,20).map(p=>({reference_key:'product:'+p.supplier_id,
        input:p.supplier_url||'https://fr.shein.com/product-p-'+p.supplier_id+'.html',expected_supplier_id:p.supplier_id,expected_sku:p.supplier_sku}))
      if(refs.length){
        const recent=check(await db.from('catalog_collection_jobs').select('reference_key').in('reference_key',refs.map(r=>r.reference_key)).gte('created_at',latest))
        const seen=new Set(recent.map(j=>j.reference_key)),due=refs.filter(r=>!seen.has(r.reference_key))
        if(due.length){
          refreshing=check(await db.rpc('library_add_references',{p_refs:due,p_source:'manual',p_user:owner}))
          if(refreshing)await notifyCollector(db)
        }
      }
    }catch{refresh_failed=true}
  }
  return {account,assigned,missing:target-assigned,quantity,...(command.day?{effective:target}:{}),skipped,reasons:target>assigned?reasons:{},catalog_count:candidates.length,refreshing,refresh_failed}
}

async function runOrder(db,entry,products){
  const command=entry.value
  if(command.status==='completed')return command.result
  let budget=null
  if(command.day){
    if(command.day!==todayInParis())budget=0
    else{
      const inputs=await dayInputs(db,command.day,command.account)
      budget=(await accountDay(db,inputs,command.account,command.sequence)).needed
    }
  }
  const result=await fill(db,command,entry.id,budget===0?[]:(products??await catalogCandidates(db)),budget)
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
      return {entry:{id,value:{account,owner:user.id,size,sequence:plan.sequence,day,quantity:Math.min(250,plan.needed),status:'pending',attempt:new Date().toISOString()}}}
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
      }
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
    const [work,setting]=await Promise.all([
      pages(()=>db.from('shein_work_in_progress').select('item').eq('account',g.account).order('item')),
      db.from('scalency_settings').select('value').eq('id','listing-size:'+g.account).maybeSingle().then(check),
    ])
    const quantity=Math.min(g.outstanding,Math.max(0,g.target-work.length)),size=setting?.value?.size
    const key=['legacy',g.account,g.target,...work.map(w=>w.item)].join('|')
    const result=quantity&&size?await fill(db,{...g,owner:g.owner_id,quantity:Math.min(quantity,32),size},key,products):{account:g.account,assigned:0}
    result.missing=quantity-result.assigned
    check(await db.from('shein_preparation_goals').update({outstanding:result.missing}).eq('account',g.account).eq('outstanding',g.outstanding).eq('target',g.target))
    report.push({...result,total:work.length+result.assigned})
  }
  return report
}
