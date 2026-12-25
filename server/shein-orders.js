import {createHash} from 'node:crypto'
import {AppError} from './dotb.js'
import {sheinProduct} from '../src/lib/catalog.js'
import {noteReturnStages} from './shein-returns.js'

const check=error=>{if(error)throw error}
const clean=(value,max=200)=>typeof value==='string'?value.trim().slice(0,max):''
export const orderStatus=value=>{
  const s=clean(value).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
  if(/annul|rembours|retourne|retour en cours/.test(s))return 'exception'
  if(/non pay|attente de paiement|a payer/.test(s))return 'unpaid'
  if(/^(livre[es]*|recu[es]*|livraison effectuee|delivered)$/.test(s))return 'delivered'
  if(/^(expedie[es]*|en transit|shipped)$/.test(s))return 'shipped'
  if(/^(emballage|en traitement|en cours de traitement|traitement|en preparation|paye[es]*)$/.test(s))return 'processing'
  return 'unknown'
}
// « Vert / 40/42(L) » : couleur, puis taille. Les robots d'avant la 1.7.0 laissaient les deux vides quand la taille contient un « / ».
export function splitVariant(value){
  const text=clean(value,160),spaced=text.split(/\s+\/\s+/)
  if(spaced.length===2)return spaced
  const m=text.match(/^(.+?)\s*\/\s*((?:\d+\s*\/\s*)?[^/]+)$/)
  return m?[m[1].trim(),m[2].trim()]:['','']
}
const bare=v=>clean(v).normalize('NFD').replace(/[\u0300-\u036f\s]/g,'').toLowerCase()
// SHEIN change parfois l'écriture d'une taille (« 16Y » devient « 16A(16Y) ») et les anciennes lectures laissaient des tailles vides.
// L'article garde alors son identifiant déjà enregistré : même SKU, même fiche, même quantité, et un libellé qui contient l'autre.
export function keepKnownItems(items,known){
  const read=new Set(items.map(i=>i.id)),left=known.filter(k=>!read.has(k.id)),ids=new Set(known.map(k=>k.id))
  const compatible=(a,b)=>{const x=bare(a),y=bare(b);return !x||!y||x.includes(y)||y.includes(x)}
  const fits=(i,k)=>bare(k.sku)===bare(i.sku)&&String(k.supplier_id)===String(i.supplier_id)&&Number(k.quantity)===Number(i.quantity)&&compatible(k.size,i.size)&&compatible(k.color,i.color)
  const fresh=items.filter(i=>!ids.has(i.id))
  return items.map(item=>{
    if(ids.has(item.id))return item
    const found=left.filter(k=>fits(item,k))
    if(found.length!==1||fresh.filter(i=>fits(i,found[0])).length!==1)return item
    return {...item,id:found[0].id}
  })
}
// Un colis tel que lu sur Shein : numéro, transporteur, étape, étapes de suivi datées (page « Suivre »).
function trackUrl(value){try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&value.length<=300?u.href:null}catch{return null}}
export function parcelObservation(p,items,at){
  const events=(Array.isArray(p.events)?p.events:[]).slice(0,40).map(e=>({at:Number.isFinite(Date.parse(e?.at))?new Date(e.at).toISOString():null,place:clean(e?.place,80),text:clean(e?.text,300)})).filter(e=>e.at&&e.text&&Date.parse(e.at)<=at+86400000).sort((a,b)=>b.at.localeCompare(a.at))
  const steps=(Array.isArray(p.steps)?p.steps:[]).slice(0,8).map(x=>({name:clean(x?.name,60),done:x?.done===true})).filter(x=>x.name)
  return {tracking_number:p.tracking_number.toUpperCase(),carrier:clean(p.carrier,60),package_no:/^[A-Z0-9-]{1,40}$/i.test(p.package_no||'')?p.package_no:null,
    status_text:clean(p.status_text,200),eta:clean(p.eta,150),delivered:p.delivered===true,track_url:typeof p.track_url==='string'?trackUrl(p.track_url):null,
    skus:[...new Set((Array.isArray(p.skus)?p.skus:[]).filter(sku=>items.some(i=>i.sku===sku)))],steps,events,last_event_at:events[0]?.at||null,tracked:events.length>0,
    observed_at:new Date(at).toISOString()}
}
// Une lecture sans la page « Suivre » ne doit pas effacer les étapes déjà connues d'un colis.
export function mergeParcels(incoming,previous){
  const old=new Map((Array.isArray(previous)?previous:[]).map(p=>[p.tracking_number,p]))
  return incoming.map(p=>{
    const before=old.get(p.tracking_number)
    if(p.tracked||!before)return p
    return {...before,...p,carrier:p.carrier||before.carrier,status_text:before.status_text||p.status_text,track_url:p.track_url||before.track_url||null,
      delivered:before.delivered===true,steps:before.steps||[],events:before.events||[],last_event_at:before.last_event_at||null,tracked:!!before.tracked,
      skus:p.skus.length?p.skus:(before.skus||[])}
  })
}
// Même règle que le robot : un article expédié dont tous les colis sont déjà connus comme livrés reste livré,
// même quand la page « Suivre » n'a pas été relue (relecture rapprochée, page muette).
// Un colis sans liste d'articles et pas encore livré peut porter un autre exemplaire de la même robe : dans ce cas seulement la
// robe attend. Un seul colis sans liste n'empêche plus toute la commande de passer « Livré » (sinon : jamais proposée au retour).
export function keepDelivered(items,parcels){
  if(!parcels.length)return items
  const blind=parcels.some(p=>!p.skus?.length&&p.delivered!==true),units=new Map()
  for(const i of items)units.set(i.sku,(units.get(i.sku)||0)+Number(i.quantity||1))
  return items.map(item=>{
    if(item.status!=='shipped'||item.status_text!=='Expédiés')return item
    const mine=parcels.filter(p=>(p.skus||[]).includes(item.sku))
    return mine.length&&mine.every(p=>p.delivered===true)&&!(blind&&units.get(item.sku)>1)?{...item,status:'delivered',status_text:'Livré'}:item
  })
}
export function validateSheinOrder(body,now=Date.now()) {
  if(!body||JSON.stringify(body).length>150000||!/^G[A-Z0-9]{7,39}$/.test(body.ref||''))throw new AppError('Commande Shein illisible.')
  const at=Date.parse(body.observed_at)
  if(!Number.isFinite(at)||at>now+60000||at<now-24*3600000)throw new AppError('Le relevé a expiré. Relance la lecture des commandes.',409)
  if(!/^20\d{2}-\d{2}-\d{2}$/.test(body.order_date||'')||!Number.isFinite(Date.parse(body.order_date))||new Date(body.order_date).toISOString().slice(0,10)!==body.order_date||Date.parse(body.order_date)>now+86400000)throw new AppError('Date de commande illisible.')
  if(!Array.isArray(body.items)||!body.items.length||body.items.length>200)throw new AppError('Articles de la commande illisibles.')
  const grouped=new Map()
  for(const row of body.items) {
    const sku=clean(row.sku),product=sheinProduct(row.product_url),variant=row.size||row.color?null:splitVariant(row.variant_text)
    const size=clean(variant?variant[1]:row.size,80),color=clean(variant?variant[0]:row.color,80)
    if(!/^[a-z0-9_-]{1,200}$/i.test(sku)||!product||!Number.isInteger(row.quantity)||row.quantity<1||row.quantity>100)throw new AppError('Quantité ou référence Shein illisible.')
    const status=orderStatus(row.status_text)
    const key=createHash('sha256').update(JSON.stringify([sku.toLowerCase(),product.supplier_id,size.toLowerCase(),color.toLowerCase()])).digest('hex')
    const id=body.ref+':'+key
    let photo=null;try{const u=new URL(row.photo);if(u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&/(^|\.)ltwebstatic\.com$/.test(u.hostname))photo=u.href.slice(0,2000)}catch{}
    // The order column says "Montant". Only a one-unit row proves its unit cost.
    const unit_price=row.quantity===1&&typeof row.unit_price==='number'&&Number.isFinite(row.unit_price)&&row.unit_price>=0&&row.unit_price<=100000?row.unit_price:null
    const current=grouped.get(id)||{id,sku,product_url:product.supplier_url,supplier_id:product.supplier_id,title:clean(row.title,500),size,color,photo,eta:clean(row.eta,150),quantity:0,unit_price,paid_amounts:[],statuses:[],status_texts:[]}
    const terms=row.return_terms
    const deadline=terms?.deadline
    const validDate=typeof deadline==='string'&&/^20\d\d-\d\d-\d\d$/.test(deadline)&&Number.isFinite(Date.parse(deadline))&&new Date(deadline).toISOString().slice(0,10)===deadline
    if(terms&&typeof terms.eligible==='boolean'){
      const observation={eligible:terms.eligible,deadline:validDate?deadline:null}
      if(Number.isInteger(terms.days)&&terms.days>0&&terms.days<=120){observation.days=terms.days;observation.basis=terms.basis==='order'?'order':'delivery'}
      if(terms.expired===true)observation.expired=true
      if(clean(terms.text))observation.text=clean(terms.text,200)
      if(!Object.hasOwn(current,'return_observation'))current.return_observation=observation
      else if(JSON.stringify(current.return_observation)!==JSON.stringify(observation))current.return_observation=null
    }
    current.quantity+=row.quantity
    if(current.quantity>200)throw new AppError('Quantité de commande trop élevée.')
    if(current.unit_price!==unit_price)current.unit_price=null
    current.paid_amounts.push(...Array(row.quantity).fill(unit_price))
    current.statuses.push(status)
    current.status_texts.push(clean(row.status_text,200))
    grouped.set(id,current)
  }
  const items=[...grouped.values()].map(({statuses,status_texts,...item})=>({...item,status_text:[...new Set(status_texts)].join(' · ').slice(0,500),status:statuses.includes('exception')?'exception':statuses.every(s=>s==='delivered')?'delivered':statuses.every(s=>['shipped','delivered'].includes(s))?'shipped':statuses.every(s=>['processing','shipped','delivered'].includes(s))?'processing':statuses.includes('unpaid')?'unpaid':'unknown'}))
  const parcels=(Array.isArray(body.parcels)?body.parcels:[]).slice(0,30).filter(p=>/^[A-Z0-9-]{6,40}$/i.test(p?.tracking_number||'')&&/\d/.test(p.tracking_number)).map(p=>parcelObservation(p,items,at))
  const validMoney=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0&&n<=100000&&Math.abs(n*100-Math.round(n*100))<1e-7
  const p=body.payment
  // A displayed total on an unpaid/unclear order is not evidence of payment.
  // With cancelled/refunded items, the shown total may or may not include the refund:
  // keep it visible for review, never as a Budget expense.
  const paid=['processing','shipped','delivered'],readable=p?.source==='order_summary'&&p.currency==='EUR'&&validMoney(p.paid_total)
  const source=!readable?null:items.every(i=>paid.includes(i.status))?'order_summary':items.every(i=>[...paid,'exception'].includes(i.status))?'order_summary_review':null
  const payment=source?{paid_total:p.paid_total,shipping:validMoney(p.shipping)?p.shipping:null,currency:'EUR',source,observed_at:new Date(at).toISOString()}:null
  return {ref:body.ref,order_date:body.order_date,observed_at:new Date(at).toISOString(),items,parcels,payment}
}
// Nomme les articles qui diffèrent : un libellé de taille changé par SHEIN se reconnaît tout de suite.
async function missingItems(db,order){
  const {data,error}=await db.from('shein_order_items').select('id,sku,size,color').eq('order_ref',order.ref).eq('present',true)
  if(error||!data)return ''
  const read=new Set(order.items.map(i=>i.id)),known=new Set(data.map(i=>i.id))
  const label=list=>list.slice(0,4).map(i=>[i.sku,i.color,i.size].filter(Boolean).join(' / ')).join(', ')||'aucun'
  return ` Manquant : ${label(data.filter(i=>!read.has(i.id)))}. Lu à la place : ${label(order.items.filter(i=>!known.has(i.id)))}.`
}
// Lecture manquée : rien n'est rapproché, et la fonction de base garde son propre contrôle des articles absents.
async function knownItems(db,ref){
  try{
    const {data,error}=await db.from('shein_order_items').select('id,sku,supplier_id,size,color,quantity').eq('order_ref',ref).eq('present',true);check(error)
    return new Map((data||[]).map(i=>[i.id,i]))
  }catch(error){console.warn('shein_known_items_failed',{code:error.code||'unknown'});return new Map()}
}
export async function importSheinOrder(db,device,body) {
  if(!device.enabled)throw new AppError('Ce navigateur est en pause sur le site.',409)
  const order=validateSheinOrder(body)
  if(order.parcels.some(p=>!p.tracked)){
    const {data,error}=await db.from('shein_orders').select('shipment_observations').eq('ref',order.ref).maybeSingle();check(error)
    order.parcels=mergeParcels(order.parcels,data?.shipment_observations)
    order.items=keepDelivered(order.items,order.parcels)
  }
  const known=await knownItems(db,order.ref)
  order.items=keepKnownItems(order.items,[...known.values()])
  const r=await db.rpc('import_shein_order_v2',{p_order:order,p_device:device.id})
  if(r.error?.message?.includes('order_outside_period'))throw new AppError('Cette commande est antérieure au début de ton suivi.',409)
  if(r.error?.message?.includes('shein_items_missing'))throw new AppError('Des articles déjà relevés manquent dans cette lecture (un colis n’a peut-être pas été lu). Le relevé précédent est conservé : vérifie la commande sur Shein puis relis-la.'+await missingItems(db,order).catch(()=>''),409)
  check(r.error)
  // La fonction de base ne modifie jamais la taille d'un article déjà enregistré : le libellé corrigé est écrit ici.
  for(const i of order.items){
    const old=known.get(i.id)
    if(old&&(i.size&&old.size!==i.size||i.color&&old.color!==i.color))check((await db.from('shein_order_items').update({size:i.size||old.size,color:i.color||old.color}).eq('id',i.id)).error)
  }
  const terms=order.items.filter(i=>Object.hasOwn(i,'return_observation')).map(i=>({id:i.id,observation:i.return_observation}))
  if(terms.length)check((await db.rpc('shein_record_return_terms',{p_ref:order.ref,p_at:order.observed_at,p_terms:terms})).error)
  await noteReturnStages(db,order.items,order.observed_at)
  return {saved:true}
}
export async function readSheinOrders(db,query={}) {
  const page=Number(query.page||0)
  if(!Number.isSafeInteger(page)||page<0||page>10000)throw new AppError('Page invalide.')
  const [orders,meta,runs,tracking]=await Promise.all([
    db.from('shein_orders').select('ref,order_date,observed_at,updated_at,shipment_observations,payment,shein_order_items(*)',{count:'exact'}).order('order_date',{ascending:false}).order('ref').range(page*20,page*20+19),
    db.from('shein_sync_state').select('last_completed_at,orders_read,linked_count').eq('id',true).maybeSingle(),
    db.from('shein_sync_runs').select('id,mode,state,from_date,to_date,reference,discovered,read_count,errors,started_at,updated_at,finished_at').order('started_at',{ascending:false}).limit(10),
    db.from('dotb_tracking_period').select('starts_at,time_zone').limit(1).single()
  ]);[orders,meta,runs,tracking].forEach(r=>check(r.error))
  const ids=orders.data.flatMap(o=>o.shein_order_items.map(i=>i.id))
  const skus=[...new Set(orders.data.flatMap(o=>o.shein_order_items.map(i=>i.sku.toLowerCase())))].slice(0,200)
  // Links and sale choices only depend on the orders: read them at the same time,
  // and fetch the finances as soon as the sale choices are known.
  const [links,{lines,finances}]=await Promise.all([
    ids.length?db.from('shein_order_links').select('line_id,item_id,origin,created_at').in('item_id',ids):{data:[]},
    (async()=>{
      const lines=skus.length?await db.rpc('shein_sale_choices',{p_skus:skus}):{data:[]};check(lines.error)
      const lineIds=(lines.data||[]).map(l=>l.id)
      const finances=lineIds.length?await db.from('workspace_sales').select('id,currency,actual_cost,fees_amount,refund_amount,source,supplier_order_ref').in('id',lineIds):{data:[]};check(finances.error)
      return {lines,finances}
    })()
  ]);check(links.error)
  return {orders:orders.data.map(({shein_order_items,...o})=>({...o,items:shein_order_items.map(item=>({...item,links:links.data.filter(l=>l.item_id===item.id)}))})),lines:(lines.data||[]).map(l=>{const f=finances.data.find(f=>f.id===l.id);return {...l,order_ref:f?.supplier_order_ref,currency:f?.currency,actual_cost:f?.actual_cost,selling_price:f?.source?.selling_price,fees_amount:f?.fees_amount,refund_amount:f?.refund_amount}}),count:orders.count,sync:meta.data,runs:runs.data,tracking:tracking.data}
}
export async function reviewSheinOrder(db,body,user) {
  if(!['link','unlink','confirm_received'].includes(body.operation)||typeof body.line_id!=='string'||body.line_id.length>80||typeof body.item_id!=='string'||body.item_id.length>110||!Number.isFinite(Date.parse(body.updated_at)))throw new AppError('Association invalide.')
  if(body.operation==='link'&&body.confirm_variant!==true)throw new AppError('Confirme la taille et la couleur de cet article.')
  const r=await db.rpc('review_shein_order',{p_operation:body.operation,p_item:body.item_id,p_line:body.line_id,p_version:body.updated_at,p_user:user});check(r.error)
  return {saved:true}
}
