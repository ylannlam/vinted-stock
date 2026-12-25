import {readBoardRows} from './team-board.js'
import {readShopBoard} from './shop-board.js'
import {matchPurchases} from '../src/lib/purchaseMatches.js'
import {orderClosure} from '../src/lib/scalencyOrderStatus.js'
import {returnStage} from '../src/lib/sheinReturns.js'
import {saleBucket} from '../src/lib/shopView.js'
import {stalledSale} from '../src/lib/packing.js'
import {closedLine} from '../src/lib/scalencyOrderStatus.js'
import {purchaseDay,shiftPurchaseDay} from '../src/lib/dailyPurchases.js'

// Vente sans SKU : le site ne sait pas quelle robe elle a prise, donc une robe « livrée sans vente » est peut-être la sienne.
// Constat du 25/12/2026 : toutes les ventes sans SKU étaient comptées, annulées comprises (47 au lieu de 9) : le retour
// automatique serait resté bloqué pour toujours. Une vente annulée n'a pris aucune robe ; une vente payée depuis plus
// d'une semaine sans bordereau non plus. « until » : pour une vente déjà partie, dernier jour où elle a pu prendre une robe
// (sa date limite d'envoi, plus une semaine de prolongation possible). null : encore à envoyer, ou date inconnue.
export function namelessSales(sales,today=purchaseDay()){
  return sales.filter(s=>(s.lines||[]).some(l=>!l.sku&&!closedLine(l))).flatMap(s=>{
    const bucket=saleBucket(s)
    if(bucket==='closed'||bucket==='dispatch'&&stalledSale(s,today))return []
    const limit=Date.parse(s.deadline)
    return [{id:String(s.id),until:['transit','complete'].includes(bucket)&&Number.isFinite(limit)?shiftPurchaseDay(purchaseDay(limit),7):null}]
  })
}

const checked=r=>{if(r.error)throw r.error;return r.data}
const parts=(list,size)=>Array.from({length:Math.ceil(list.length/size)},(_,k)=>list.slice(k*size,k*size+size))
// Par paquets de 40, trois paquets à la fois : les deux lectures d'un paquet partent ensemble.
// `known` : les liens déjà lus par l'appelant, pour ne pas les redemander à la base.
export async function linkedOrderLines(db,ids,known){
  const result={},wanted=new Set(ids),links=[]
  if(known)links.push(...known.filter(l=>wanted.has(l.item_id)))
  else for(const group of parts(parts(ids,40),3))
    links.push(...(await Promise.all(group.map(async part=>checked(await db.from('shein_order_links').select('item_id,line_id').in('item_id',part))))).flat())
  for(const group of parts(parts(links,40),3)){
    const read=await Promise.all(group.map(async chunk=>{
      const lineIds=chunk.map(l=>l.line_id)
      const [entries,legacy]=await Promise.all([
        db.from('scalency_order_entries').select('order_id,account_id,login,line_id,archive_line,order_status').in('archive_line',lineIds).then(checked),
        db.from('workspace_sales').select('id,order,source,stage').in('id',lineIds).then(checked)])
      return {chunk,entries,legacy}
    }))
    for(const {chunk,entries,legacy} of read)for(const link of chunk){
      const bound=entries.filter(e=>e.archive_line===link.line_id)
      const archived=legacy.find(l=>l.id===link.line_id)
      const rows=result[link.item_id]??=[]
      if(bound.length)rows.push(...bound.map(e=>({sale:String(e.order_id),line:String(e.line_id),account:e.account_id,login:e.login,status:e.order_status})))
      else if(archived)rows.push({sale:archived.order?.transaction_id||archived.id,login:archived.order?.account_login,status:archived.order?.status||archived.stage})
    }
  }
  return result
}
// Achats SHEIN ↔ ventes Scalency. L’ancienne association de la base ne connaît que les ventes d’avant Scalency :
// celle-ci part du tableau des ventes actuel, sans rien écrire, donc toujours à jour quand une vente est annulée.
export async function readPurchaseMatches(db,user,{board=readShopBoard,old=linkedOrderLines}={}){
  const linkRead=readBoardRows(()=>db.from('shein_order_links').select('item_id,line_id',{count:'exact'}).order('item_id').order('line_id'))
  // Les anciennes associations partent dès que les liens sont lus, sans attendre le tableau des boutiques (le plus long).
  const oldRead=linkRead.then(links=>links.length?old(db,[...new Set(links.map(l=>l.item_id))],links):{})
  const [orders,links,receipts,shop,associated]=await Promise.all([
    readBoardRows(()=>db.from('shein_orders').select('ref,order_date,shein_order_items(id,sku,size,color,quantity,unit_price,paid_amounts,status,status_text,present)',{count:'exact'}).order('ref')),
    linkRead,
    readBoardRows(()=>db.from('shein_receipts').select('stock_id,supplier_line,account,sale,sale_line',{count:'exact'}).order('stock_id')),
    board(db,user,false),oldRead
  ])
  const items=orders.flatMap(o=>(o.shein_order_items||[]).filter(i=>i.present!==false).map(i=>({...i,order_ref:o.ref,order_date:o.order_date})))
  const fixed=receipts.filter(r=>r.sale).map(r=>({item:r.supplier_line,sale:r.sale,sale_line:r.sale_line,origin:'reception'})),held={}
  for(const id of new Set(links.map(l=>l.item_id))){
    const known=new Map((associated[id]||[]).filter(r=>r.line).map(r=>[r.sale+'|'+r.line,r]))
    // Vente annulée depuis : son achat redevient libre. Vente introuvable dans Scalency : l’exemplaire reste compté vendu.
    const open=[...known.values()].filter(r=>!orderClosure({normalized_status:r.status}))
    for(const r of open)if(!fixed.some(f=>f.item===id&&f.sale===r.sale&&f.sale_line===r.line))fixed.push({item:id,sale:r.sale,sale_line:r.line,origin:'archive'})
    const missing=links.filter(l=>l.item_id===id).length-known.size
    if(missing>0)held[id]=missing
  }
  const received={};for(const r of receipts)received[r.supplier_line]=(received[r.supplier_line]||0)+1
  return {...matchPurchases({items,sales:shop.sales,fixed,held}),held,items:new Map(items.map(i=>[i.id,i])),received,
    nameless:namelessSales(shop.sales)}
}
export const salesCount=(m,id)=>(m.matches.get(id)?.length||0)+(m.held[id]||0)
// Exemplaires payés et pas encore reçus, achetés après leur vente : le panier n’a pas à les racheter.
export function matchedTransit(m){
  const units=[]
  for(const [id,list] of m.matches){
    const item=m.items.get(id),fixed=list.filter(s=>s.origin!=='sku').length
    const free=Math.max(0,Number(item.quantity||1)-(m.held[id]||0)-Math.max(fixed,m.received[id]||0))
    units.push(...list.filter(s=>s.origin==='sku'&&!s.before).slice(0,free).map(({account,login,sale,sale_line})=>({account,login,sale,sale_line})))
  }
  return units
}
// Robe payée avant la vente (vente précédente annulée, achat d'avance) et jamais enregistrée à la réception : elle est sans doute
// déjà chez l'utilisateur. Le panier attend son avis au lieu de la racheter. Au-delà de deux mois, plus rien ne le laisse penser.
export function ownedUnits(m,today){
  const units=[]
  for(const [id,list] of m.matches){
    const item=m.items.get(id)
    if(!item?.order_date||Date.parse(today)-Date.parse(item.order_date)>60*86400000)continue
    const free=Math.max(0,Number(item.quantity||1)-(m.held[id]||0)-(m.received[id]||0))
    units.push(...list.filter(s=>s.origin==='sku'&&s.before).slice(0,free).map(({sale,sale_line})=>({sale,sale_line,ref:item.order_ref})))
  }
  return units
}
// Où en est la robe de chaque vente : « livrée » par SHEIN, « en route » ou « commandée ». Sans achat retrouvé, la vente n'y figure pas.
export function saleArrivals(m){
  const rows=[]
  for(const [id,list] of m.matches){
    const item=m.items.get(id)
    if(!item||returnStage(item.status_text))continue
    const state=item.status==='delivered'?'arrived':item.status==='shipped'?'transit':item.status==='processing'?'ordered':null
    if(state)for(const s of list)rows.push({sale:s.sale,sale_line:s.sale_line,state,ref:item.order_ref})
  }
  const told=new Set(rows.map(r=>r.sale+'|'+r.sale_line))
  for(const r of m.returned||[])if(!told.has(r.sale+'|'+r.sale_line))rows.push({sale:r.sale,sale_line:r.sale_line,state:'returned',ref:m.items.get(r.item)?.order_ref})
  return rows
}
// Ajoute à chaque article (commande ou colis) les ventes retrouvées par SKU et taille : `matched`.
export async function attachSales(db,user,data,groups,read=readPurchaseMatches){
  let m
  try{m=await read(db,user)}catch(error){console.warn('shein_sales_match_failed',{code:error.code||'unknown'});return data}
  for(const group of groups(data)||[])group.items=(group.items||[]).map(i=>({...i,matched:m.matches.get(i.id)||[]}))
  return data
}
