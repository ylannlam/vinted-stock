import {AppError} from './dotb.js'
import {notifyCollector} from './collector-wake.js'
import {purchaseDay,sameSize} from '../src/lib/dailyPurchases.js'
import {scalencyPurchaseCart,cartStock} from '../src/lib/scalencyPurchaseCart.js'
import {uncoveredSales,returnInfo,stockMatch} from '../src/lib/parcelLogistics.js'
import {cartLineKey} from '../src/lib/sheinCart.js'
import {sheinProduct} from '../src/lib/catalog.js'

// Panier SHEIN tenu par le robot. Une seule ligne dans scalency_settings : aucune migration.
// Règle de base : chaque vente n'est ajoutée qu'une fois. Une robe sortie du panier (payée ou retirée) n'y revient
// que si l'utilisateur le demande.
export const cartKey='shein-cart'
const holdMs=10*60000,hour=3600000,perTurn=5
const check=r=>{if(r.error)throw r.error;return r.data}
const stamp=now=>new Date(now).toISOString()
const sameSku=(a,b)=>String(a).toLowerCase()===String(b).toLowerCase()
// Contenu du panier SHEIN, dont on retire ce qui est attribué à chaque vente. Une taille se compare comme sur la fiche :
// « 38 » et « 38(M) » sont le même article.
function cartContent(cart){
  const rows=cart.map(i=>({...i,left:i.quantity}))
  const of=w=>w.sku&&w.size?rows.filter(r=>sameSku(r.sku,w.sku)&&(sameSize(r.size,w.size)||w.cart_size&&r.size===w.cart_size)):[]
  return {
    has:w=>of(w).reduce((n,r)=>n+r.left,0),
    take(w,all=true){
      const found=of(w),have=found.reduce((n,r)=>n+Math.max(0,r.left),0)
      if(all&&have<w.quantity)return 0
      let wanted=Math.min(have,w.quantity);const used=wanted
      for(const r of found){const n=Math.min(Math.max(0,r.left),wanted);r.left-=n;wanted-=n}
      return used
    }
  }
}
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
export const publicCart=v=>{const {holder,rev,before,...rest}=v||empty();return rest}
export const readCartRobot=async db=>publicCart(await read(db))

// Même calcul que l'écran « Panier du jour » : ventes à envoyer, moins les pièces en stock et les achats déjà payés.
export function cartWants({sales,pieces,transit,returned=[],unclear=[],owned=[],shelf=[]},now=Date.now()){
  // Robe rangée à la main dans le Stock : pas de SKU, mais la même fiche SHEIN et la même taille. Une pièce ne retient qu'une vente.
  const left=shelf.map(i=>({...i,product:sheinProduct(i.shein_url)?.supplier_id})).filter(i=>i.product&&i.size)
  const onShelf=g=>{const id=sheinProduct(g.product)?.supplier_id,at=id?left.findIndex(i=>i.product===id&&sameSize(i.size,g.size)):-1;return at<0?null:left.splice(at,1)[0]}
  const keys=list=>new Set(list.map(r=>r.sale+'|'+r.sale_line)),back=keys(returned),maybe=keys(unclear),mine=keys(owned)
  const today=purchaseDay(now)
  const stocked=pieces.filter(p=>!p.sale&&p.physical?.status==='en_stock'&&!p.return_stage),free=stocked.filter(p=>!returnInfo(p,today).due),due=stocked.filter(p=>!free.includes(p))
  // Un colis déjà marqué emballé n'est pas racheté tout seul, mais il reste visible : son bordereau a pu être imprimé avant l'arrivée de la robe.
  const open=uncoveredSales(sales,pieces,transit),groups=[...scalencyPurchaseCart(open,today).groups,...scalencyPurchaseCart(open,today,{packed:true}).groups.map(g=>({...g,key:'packed '+g.key,packed:true}))]
  const plan=cartStock(groups,free),wants=[]
  for(const g of groups){
    const stock=plan.get(g.key);let covered=g.quantity-stock.buy
    for(const e of [...g.entries].sort((a,b)=>a.day.localeCompare(b.day)||String(a.sale.id).localeCompare(String(b.sale.id)))){
      const used=Math.min(covered,e.quantity),line=String(e.sale.id)+'|'+String(e.line);covered-=used
      if(used===e.quantity)continue
      const hold=!g.sku?'sku_missing':!g.size?'size_missing':g.packed?'packed':stock.unsure?'stock_check':back.has(line)?'returned':maybe.has(line)?'unclear':mine.has(line)?'owned':due.some(p=>stockMatch(p.article||{},g))?'stock_due':null
      const piece=hold?null:onShelf(g)
      wants.push({id:cartLineKey(e.sale,e.line),sku:g.sku,size:g.size,quantity:e.quantity-used,title:g.title,url:g.product||null,day:e.day,
        hold:piece?'shelf':hold,...(piece?.emplacement&&{place:String(piece.emplacement).slice(0,20)})})
    }
  }
  return wants
}
const settled=new Set(['in_cart','gone','skipped'])
// Robe renvoyée, déjà emballée ou peut-être déjà achetée : le robot ne la rachète que si l'utilisateur l'a demandé.
// Sans SKU ni taille, il ne peut rien acheter, même sur demande.
const held=(w,memo)=>!!w.hold&&(['sku_missing','size_missing'].includes(w.hold)||!memo?.force)
const due=(memo,now)=>memo?.status!=='failed'||(memo.next_at&&Date.parse(memo.next_at)<=now)
// Compare les ventes, la mémoire du robot et le contenu réel du panier. Rien n'est écrit ni cliqué ici.
export function planCart({wants,lines={},cart,now=Date.now()}){
  const content=cartContent(cart),next={},add=[];let gone=0
  const take=(w,all=true)=>content.take({...w,cart_size:lines[w.id]?.cart_size||w.cart_size},all)
  const note=(w,status,more={})=>{next[w.id]={status,sku:w.sku,size:w.size,quantity:w.quantity,title:String(w.title||'').slice(0,120),...(lines[w.id]?.cart_size&&{cart_size:lines[w.id].cart_size}),at:lines[w.id]?.status===status?lines[w.id].at:stamp(now),...more}}
  const known=wants.filter(w=>lines[w.id]?.status==='in_cart'),others=wants.filter(w=>lines[w.id]?.status!=='in_cart')
  // Les plus récentes gardent leur place : ce qui manque au panier est rattaché aux ventes les plus anciennes, achetées d'abord.
  for(const w of [...known].sort((a,b)=>b.day.localeCompare(a.day)))if(take(w))note(w,'in_cart');else{note(w,'gone');gone++}
  for(const w of [...others].sort((a,b)=>a.day.localeCompare(b.day))){
    const memo=lines[w.id]
    if(take(w)){note(w,'in_cart');continue}
    if(memo&&settled.has(memo.status)){next[w.id]=memo;continue}
    if(held(w,memo)){note(w,'hold',{code:w.hold,...(w.place&&{place:w.place})});continue}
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
// Le robot n'a cliqué sur rien : aucune ligne du panier ne peut venir de cette vente.
const refused=new Set(['size_unavailable','size_not_found','size_not_selected','sku_not_found','sku_mismatch','button_missing'])
const problems=new Set(['login_required','human_check','cart_unreadable','orders_unread'])
// Taille épuisée ou SKU introuvable : inutile d'insister. Le reste est repris dans l'heure, quatre fois au plus.
// Compte rendu du robot quand un ajout échoue (tailles vues sur la fiche, ce qui gêne le clic) : gardé avec la vente pour
// comprendre la panne sans aller sur le PC du robot. Texte court, sans retour à la ligne.
const cleanDetail=v=>typeof v==='string'?v.replace(/[\u0000-\u001f\u007f]+/g,' ').replace(/ {2,}/g,' ').trim().slice(0,300):''
function failure(memo,code,now,detail=''){
  const attempts=(memo.attempts||0)+1,slow=['size_unavailable','size_not_found','sku_not_found','sku_mismatch'].includes(code)
  const {detail:old,...rest}=memo
  return {...rest,status:'failed',code,attempts,at:stamp(now),next_at:slow?stamp(now+6*hour):attempts<4?stamp(now+hour):null,...(detail&&{detail})}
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
      // Quantités d'avant l'ajout : elles prouvent qu'une robe est entrée même si SHEIN écrit sa taille autrement.
      return {lines:plan.lines,extra:plan.extra,checked_at:stamp(now),problem:null,holder:hold(),before:cart.filter(i=>plan.add.some(a=>sameSku(a.sku,i.sku)))}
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
    const lines={...v.lines},content=cartContent(cart)
    for(const m of Object.values(lines))if(['in_cart','extra'].includes(m.status))content.take(m,false)
    const confirm=(id,{detail,...memo})=>{lines[id]={...memo,status:'in_cart',at:stamp(now),by:'robot',attempts:0};added++}
    const open=results.filter(r=>lines[r?.id]?.status==='waiting')
    // Seul le panier relu fait foi, jamais le clic.
    for(const r of open)if(content.take(lines[r.id]))confirm(r.id,lines[r.id])
    // Clic fait, taille introuvable : une ligne de ce SKU qui a grossi pendant l'ajout est cette robe, écrite autrement par SHEIN.
    // La déclarer ratée la ferait ajouter une deuxième fois.
    const was=i=>(v.before||[]).filter(b=>sameSku(b.sku,i.sku)&&b.size===i.size).reduce((n,b)=>n+b.quantity,0)
    for(const r of open){
      const memo=lines[r.id]
      if(memo.status!=='waiting')continue
      const grown=!refused.has(r.code)&&cart.find(i=>sameSku(i.sku,memo.sku)&&i.quantity>was(i)&&content.has({sku:i.sku,size:i.size})>0)
      // Tous les exemplaires de la vente, ou rien : avec un seul des deux au panier, la vente attend le second au lieu
      // d'être dite « au panier » (elle passait ensuite « sortie du panier » et une robe manquait à la commande).
      if(grown&&content.take({...memo,cart_size:grown.size}))confirm(r.id,{...memo,cart_size:grown.size})
      else lines[r.id]=failure(memo,codes.has(r.code)?r.code:'not_confirmed',now,cleanDetail(r.detail))
    }
    return {lines,checked_at:stamp(now),problem:null,holder:null,before:null}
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
    if(typeof body.id!=='string'||body.id.length>300||!['skip','retry','force'].includes(body.do))throw new AppError('Article du panier invalide.')
    const lines={...v.lines},memo=lines[body.id]
    if(body.do==='skip')lines[body.id]={...memo,status:'skipped',at:stamp(now)}
    else{
      if(memo?.force||memo?.status==='hold'||body.do==='force')lines[body.id]={...memo,status:'waiting',code:null,next_at:null,attempts:0,force:true,at:stamp(now)}
      else delete lines[body.id]
      wake=true
    }
    return {lines}
  })
  if(wake)await notifyCollector(db).catch(()=>{})
  return publicCart(next)
}
