import {deliveryDay} from './parcelLogistics.js'
import {purchaseDay,shiftPurchaseDay} from './dailyPurchases.js'

const plain=v=>String(v||'').normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase()
const same=(a,b)=>plain(a).trim()===plain(b).trim()
export const refundLateDays=14
// Étape de retour lue sur SHEIN. Une ligne à plusieurs exemplaires peut mélanger « Livré · Remboursé » :
// tant qu'un exemplaire reste livré, la ligne reste à décider.
export function returnStage(text){
  const stages=String(text||'').split(' · ').map(plain).map(s=>/annul/.test(s)?'cancelled':/retour/.test(s)?'returning':/rembours/.test(s)?'refunded':null)
  if(stages.some(s=>!s))return null
  return stages.includes('returning')?'returning':stages.includes('refunded')?'refunded':'cancelled'
}
// Jour de réception de l'article : le plus ancien colis livré qui le contient (choix prudent pour le délai).
export function receivedDay(item,parcels=[]){
  const mine=parcels.filter(p=>(p.skus||[]).some(s=>same(s,item.sku)))
  const found=mine.length?mine:parcels.length===1?parcels:[]
  return found.filter(p=>p.delivered).map(p=>deliveryDay(p)||(p.last_event_at?purchaseDay(p.last_event_at):'')).filter(Boolean).sort()[0]||''
}
const gap=(from,to)=>Math.round((Date.parse(to+'T12:00:00Z')-Date.parse(from+'T12:00:00Z'))/86400000)
// certainty : 'shein' = date écrite par SHEIN, 'computed' = délai SHEIN compté depuis la livraison,
// 'estimated' = délai non lu (30 jours supposés), 'unknown' = date de livraison inconnue.
export function returnDeadline(observation,delivered,ordered){
  const o=observation||{}
  if(o.deadline)return {deadline:o.deadline,certainty:'shein'}
  const start=o.days&&o.basis==='order'?ordered:delivered
  if(!start)return {deadline:'',certainty:'unknown'}
  return {deadline:shiftPurchaseDay(start,o.days||30),certainty:o.days?'computed':'estimated'}
}
export function returnRow({order,item,linked=0,sales=[],maybe=[],choice=null,seen={},lot=null},today=purchaseDay()){
  const observation=item.return_observation||{},stage=returnStage(item.status_text)
  const delivered=receivedDay(item,order.shipment_observations||[])
  const {deadline,certainty}=returnDeadline(observation,delivered,order.order_date)
  const daysLeft=deadline?gap(today,deadline):null,quantity=Number(item.quantity||1)
  const amounts=Array.isArray(item.paid_amounts)?item.paid_amounts:[]
  const expected=item.unit_price!=null?Number(item.unit_price)*quantity:amounts.length&&amounts.every(n=>n!=null)?amounts.reduce((a,n)=>a+Number(n),0):null
  const refused=observation.eligible===false,sold=linked>=quantity
  let group=null
  if(stage==='returning'||stage==='refunded')group=stage
  else if(stage!=='cancelled'&&(item.status==='delivered'||/livre/.test(plain(item.status_text)))){
    group=choice==='return'?'toReturn':choice==='keep'||refused||daysLeft!=null&&daysLeft<0?'closed':sold?'sold':'decide'
  }
  // Article confié au robot : il reste dans son lot jusqu'à ce que SHEIN affiche le retour.
  if(lot&&group!=='returning'&&group!=='refunded')group='lot'
  const since=seen.returning?purchaseDay(seen.returning):''
  return {id:item.id,ref:order.ref,order_date:order.order_date,title:item.title,sku:item.sku,size:item.size,color:item.color,photo:item.photo,url:item.product_url,
    quantity,expected:expected==null?null:Math.round(expected*100)/100,linked,sales,maybe,lot,choice,group,delivered,deadline,certainty,daysLeft,refused,expired:observation.expired===true,
    terms:observation.text||'',status_text:item.status_text||'',partial:!stage&&/rembours|retour/.test(plain(item.status_text)),
    since,refundedOn:seen.refunded?purchaseDay(seen.refunded):'',late:stage==='returning'&&!!since&&gap(since,today)>refundLateDays}
}
const order=(a,b)=>(a.daysLeft??-1)-(b.daysLeft??-1)||a.order_date.localeCompare(b.order_date)||a.id.localeCompare(b.id)
export function returnGroups(rows){
  const groups={toReturn:[],decide:[],returning:[],refunded:[],sold:[],closed:[]}
  for(const row of rows)if(groups[row.group])groups[row.group].push(row)
  for(const name of ['toReturn','decide','sold'])groups[name].sort(order)
  groups.returning.sort((a,b)=>Number(b.late)-Number(a.late)||a.since.localeCompare(b.since))
  return groups
}
