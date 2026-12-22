import {AppError} from './dotb.js'
import {notifyCollector} from './collector-wake.js'
import {purchaseDay,purchaseSize} from '../src/lib/dailyPurchases.js'
import {scalencyPurchaseCart,cartStock} from '../src/lib/scalencyPurchaseCart.js'
import {uncoveredSales,returnInfo} from '../src/lib/parcelLogistics.js'
import {cartLineKey} from '../src/lib/sheinCart.js'

// Panier SHEIN tenu par le robot. Une seule ligne dans scalency_settings : aucune migration.
// Règle de base : chaque vente n'est ajoutée qu'une fois. Une robe sortie du panier (payée ou retirée) n'y revient
// que si l'utilisateur le demande.
export const cartKey='shein-cart'
const holdMs=10*60000,hour=3600000,perTurn=5
const check=r=>{if(r.error)throw r.error;return r.data}
const stamp=now=>new Date(now).toISOString()
const unit=(sku,size)=>String(sku).toLowerCase()+'|'+purchaseSize(size)
const empty=()=>({rev:0,paused:false,lines:{},extra:[]})

async function read(db){
  const row=check(await db.from('scalency_settings').select('value').eq('id',cartKey).maybeSingle())
  return row?{...empty(),...row.value}:null
}
// Une écriture ne passe que si rien n'a changé depuis la lecture ; sinon elle est refaite sur la version à jour.
async function update(db,change){
  for(let k=0;k<4;k++){
    const old=await read(db)
    if(!old){
      const {error}=await db.from('scalency_settings').insert({id:cartKey,value:empty()})
      if(error&&error.code!=='23505')throw error
      continue
    }
    const patch=change(old)
    if(!patch)return old
    const value={...old,...patch,rev:old.rev+1}
    const rows=check(await db.from('scalency_settings').update({value}).eq('id',cartKey).eq('value->>rev',String(old.rev)).select('id'))
    if(rows?.length)return value
  }
  throw new AppError('Le panier vient de changer. Réessaie.',409)
}
export const publicCart=v=>{const {holder,rev,...rest}=v||empty();return rest}
export const readCartRobot=async db=>publicCart(await read(db))

// Même calcul que l'écran « Panier du jour » : ventes à envoyer, moins les pièces en stock et les achats déjà payés.
export function cartWants({sales,pieces,transit,returned=[]},now=Date.now()){
  const back=new Set(returned.map(r=>r.sale+'|'+r.sale_line))
  const today=purchaseDay(now)
  const free=pieces.filter(p=>!p.sale&&p.physical?.status==='en_stock'&&!p.return_stage&&!returnInfo(p,today).due)
  const {groups}=scalencyPurchaseCart(uncoveredSales(sales,pieces,transit),today),plan=cartStock(groups,free),wants=[]
  for(const g of groups){
    const stock=plan.get(g.key);let covered=g.quantity-stock.buy
    for(const e of [...g.entries].sort((a,b)=>a.day.localeCompare(b.day)||String(a.sale.id).localeCompare(String(b.sale.id)))){
      const used=Math.min(covered,e.quantity);covered-=used
      if(used===e.quantity)continue
      wants.push({id:cartLineKey(e.sale,e.line),sku:g.sku,size:g.size,quantity:e.quantity-used,title:g.title,url:g.product||null,day:e.day,
        hold:!g.sku?'sku_missing':!g.size?'size_missing':stock.unsure?'stock_check':e.sale.localPacked?'packed':back.has(String(e.sale.id)+'|'+String(e.line))?'returned':null})
    }
  }
  return wants
}
const settled=new Set(['in_cart','gone','skipped'])
// Robe renvoyée à SHEIN : le robot ne la rachète que si l'utilisateur l'a demandé.
const held=(w,memo)=>!!w.hold&&!(w.hold==='returned'&&memo?.force)
const due=(memo,now)=>memo?.status!=='failed'||(memo.next_at&&Date.parse(memo.next_at)<=now)
// Compare les ventes, la mémoire du robot et le contenu réel du panier. Rien n'est écrit ni cliqué ici.
export function planCart({wants,lines={},cart,now=Date.now()}){
  const left=new Map(),next={},add=[];let gone=0
  for(const i of cart)left.set(unit(i.sku,i.size),(left.get(unit(i.sku,i.size))||0)+i.quantity)
  const take=(w,all=true)=>{
    const k=unit(w.sku,w.size),have=w.sku&&w.size?left.get(k)||0:0
    if(all&&have<w.quantity)return 0
    const used=Math.min(have,w.quantity);left.set(k,have-used);return used
  }
  const note=(w,status,more={})=>{next[w.id]={status,sku:w.sku,size:w.size,quantity:w.quantity,title:String(w.title||'').slice(0,120),at:lines[w.id]?.status===status?lines[w.id].at:stamp(now),...more}}
  const known=wants.filter(w=>lines[w.id]?.status==='in_cart'),others=wants.filter(w=>lines[w.id]?.status!=='in_cart')
  // Les plus récentes gardent leur place : ce qui manque au panier est rattaché aux ventes les plus anciennes, achetées d'abord.
  for(const w of [...known].sort((a,b)=>b.day.localeCompare(a.day)))if(take(w))note(w,'in_cart');else{note(w,'gone');gone++}
  for(const w of [...others].sort((a,b)=>a.day.localeCompare(b.day))){
    const memo=lines[w.id]
    if(take(w)){note(w,'in_cart');continue}
    if(memo&&settled.has(memo.status)){next[w.id]=memo;continue}
    if(held(w,memo)){note(w,'hold',{code:w.hold});continue}
    const force=memo?.force&&{force:true}
    if(!due(memo,now)){next[w.id]=memo;continue}
    if(add.length>=perTurn){note(w,'waiting',{attempts:memo?.attempts||0,...force});continue}
    const have=take(w,false)
    add.push({id:w.id,sku:w.sku,size:w.size,url:w.url,quantity:w.quantity-have})
    note(w,'waiting',{attempts:memo?.attempts||0,...force})
  }
  // Vente annulée, ou robe trouvée ailleurs : l'article est encore au panier. Le robot le signale, il ne retire rien.
  const extra=[]
  for(const [id,memo] of Object.entries(lines))if(!next[id]&&['in_cart','extra'].includes(memo.status)&&take(memo)){
    next[id]={...memo,status:'extra'};extra.push({sku:memo.sku,size:memo.size,title:memo.title,quantity:memo.quantity})
  }
  return {lines:next,add,extra,gone,more:Object.values(next).filter(l=>l.status==='waiting').length>add.length}
}
// Le robot n'ouvre SHEIN que s'il y a quelque chose à faire : une vente à ajouter, ou un article dont il faut suivre la sortie.
export function cartWork({wants,lines={},now=Date.now()}){
  return wants.some(w=>{const m=lines[w.id];return m?.status==='in_cart'||!held(w,m)&&!settled.has(m?.status)&&due(m,now)})||
    Object.values(lines).some(m=>['in_cart','extra'].includes(m.status))
}
const cleanCart=list=>{
  if(!Array.isArray(list)||list.length>300)throw new AppError('Panier SHEIN illisible.')
  return list.map(i=>{
    if(!/^[a-z0-9_-]{1,200}$/i.test(i?.sku||'')||typeof i.size!=='string'||i.size.length>80||!Number.isInteger(i.quantity)||i.quantity<1||i.quantity>200)throw new AppError('Panier SHEIN illisible.')
    return {sku:i.sku,size:i.size,quantity:i.quantity}
  })
}
const codes=new Set(['size_unavailable','size_not_found','size_not_selected','sku_not_found','sku_mismatch','button_missing','page_unavailable','not_confirmed'])
const problems=new Set(['login_required','human_check','cart_unreadable','orders_unread'])
// Taille épuisée ou SKU introuvable : inutile d'insister. Le reste est repris dans l'heure, quatre fois au plus.
function failure(memo,code,now){
  const attempts=(memo.attempts||0)+1,slow=['size_unavailable','size_not_found','sku_not_found','sku_mismatch'].includes(code)
  return {...memo,status:'failed',code,attempts,at:stamp(now),next_at:slow?stamp(now+6*hour):attempts<4?stamp(now+hour):null}
}
export async function robotCart(db,device,body,context,now=Date.now()){
  const mine=v=>!v.holder||v.holder.device===device.id||Date.parse(v.holder.until)<=now
  const hold=()=>({device:device.id,until:stamp(now+holdMs)})
  if(body.action==='cart_claim'){
    const old=await read(db)
    if(!device.enabled||old?.paused||old&&!mine(old))return {work:false}
    const wants=cartWants(await context(),now)
    let work=false
    // Lignes disparues des ventes à acheter : achetées, emballées ou annulées. Elles sortent de la mémoire au prochain passage.
    await update(db,v=>{
      work=!v.paused&&mine(v)&&cartWork({wants,lines:v.lines,now})
      if(v.paused||!mine(v))return null
      return {seen_at:stamp(now),holder:work?hold():null,...(!work&&{lines:planCart({wants,lines:v.lines,cart:[],now}).lines,extra:[]})}
    })
    return {work}
  }
  if(body.action==='cart_sync'){
    const cart=cleanCart(body.cart),wants=cartWants(await context(),now);let plan
    await update(db,v=>{
      if(v.paused||!mine(v)){plan={add:[],gone:0,more:false};return null}
      plan=planCart({wants,lines:v.lines,cart,now})
      return {lines:plan.lines,extra:plan.extra,checked_at:stamp(now),problem:null,holder:hold()}
    })
    return {add:plan.add,gone:plan.gone,more:plan.more}
  }
  if(body.problem!==undefined){
    if(!problems.has(body.problem))throw new AppError('État du panier inconnu.')
    await update(db,v=>mine(v)?{problem:{code:body.problem,at:stamp(now)},holder:null}:null)
    return {saved:true,added:0}
  }
  const cart=cleanCart(body.cart),results=(Array.isArray(body.results)?body.results:[]).slice(0,50);let added=0
  await update(db,v=>{
    if(!mine(v))return null
    added=0
    const lines={...v.lines},left=new Map()
    for(const i of cart)left.set(unit(i.sku,i.size),(left.get(unit(i.sku,i.size))||0)+i.quantity)
    for(const m of Object.values(lines))if(['in_cart','extra'].includes(m.status))left.set(unit(m.sku,m.size),(left.get(unit(m.sku,m.size))||0)-m.quantity)
    for(const r of results){
      const memo=lines[r?.id]
      if(!memo||memo.status!=='waiting')continue
      const k=unit(memo.sku,memo.size)
      // Seul le panier relu fait foi, jamais le clic.
      if((left.get(k)||0)>=memo.quantity){left.set(k,left.get(k)-memo.quantity);lines[r.id]={...memo,status:'in_cart',at:stamp(now),by:'robot',attempts:0};added++}
      else lines[r.id]=failure(memo,codes.has(r.code)?r.code:'not_confirmed',now)
    }
    return {lines,checked_at:stamp(now),problem:null,holder:null}
  })
  return {saved:true,added}
}
export const cartActions=new Set(['cart_auto','cart_line'])
export async function changeCart(db,op,body,now=Date.now()){
  let wake=false
  const next=await update(db,v=>{
    if(op==='cart_auto'){
      if(typeof body.on!=='boolean')throw new AppError('Réglage du panier invalide.')
      wake=body.on
      return {paused:!body.on}
    }
    if(typeof body.id!=='string'||body.id.length>300||!['skip','retry'].includes(body.do))throw new AppError('Article du panier invalide.')
    const lines={...v.lines},memo=lines[body.id]
    if(body.do==='skip')lines[body.id]={...memo,status:'skipped',at:stamp(now)}
    else{
      if(memo?.force||memo?.code==='returned')lines[body.id]={...memo,status:'waiting',code:null,next_at:null,attempts:0,force:true,at:stamp(now)}
      else delete lines[body.id]
      wake=true
    }
    return {lines}
  })
  if(wake)await notifyCollector(db).catch(()=>{})
  return publicCart(next)
}
