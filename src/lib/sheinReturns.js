import {deliveryDay} from './parcelLogistics.js'
import {purchaseDay,sameSize,shiftPurchaseDay} from './dailyPurchases.js'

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
// Suivi SHEIN d'un article : même commande, même SKU, même taille.
const fits=(g,item)=>same(g.sku,item.sku)&&(!g.size||!item.size||sameSize(g.size,item.size))
export const trackUnits=(track,ref,item)=>track.ref!==ref?0:(track.goods||[]).filter(g=>fits(g,item)).reduce((n,g)=>n+g.quantity,0)
// « on_the_way » ne prouve rien à lui seul : SHEIN l'écrit dès la création du retour (vu le 25/12/2026, deux secondes après
// la demande). Il ne compte que daté d'au moins dix minutes après la demande : le passage d'un transporteur, pas la création.
export const trackDropped=t=>!!(t.refunded||t.arrived||t.shipping>=4||t.code==='signed'||t.code==='on_the_way'&&t.seen>0&&t.asked>0&&t.seen-t.asked>=600000)
export function returnRow({order,item,linked=0,sales=[],maybe=[],choice=null,seen={},lot=null,tracks=[]},today=purchaseDay()){
  const observation=item.return_observation||{}
  // L'historique des retours est relu plus souvent que la commande : il l'emporte quand il est plus récent.
  const units=tracks.reduce((n,t)=>n+trackUnits(t,order.ref,item),0),whole=units>=Number(item.quantity||1)
  const fresh=tracks.some(t=>!t.refunded&&t.asked>Date.parse(order.observed_at||0))
  const stage=whole&&tracks.every(t=>t.refunded)?'refunded':returnStage(item.status_text)||(whole&&fresh?'returning':null)
  const delivered=receivedDay(item,order.shipment_observations||[])
  const {deadline,certainty}=returnDeadline(observation,delivered,order.order_date)
  const daysLeft=deadline?gap(today,deadline):null,quantity=Number(item.quantity||1)
  const amounts=Array.isArray(item.paid_amounts)?item.paid_amounts:[]
  const expected=item.unit_price!=null?Number(item.unit_price)*quantity:amounts.length&&amounts.every(n=>n!=null)?amounts.reduce((a,n)=>a+Number(n),0):null
  const refused=observation.eligible===false,sold=linked>=quantity,over=refused||daysLeft!=null&&daysLeft<0
  let group=null
  if(stage==='returning'||stage==='refunded')group=stage
  else if(stage!=='cancelled'&&(item.status==='delivered'||/livre/.test(plain(item.status_text)))){
    // « missed » : ni vendue ni gardée, et SHEIN ne la reprend plus. Elle reste visible, c'est du stock à revendre.
    group=choice==='return'&&!over?'toReturn':sold?'sold':choice==='keep'?'kept':over?'missed':'decide'
  }
  // Article confié au robot : il reste dans son lot jusqu'à ce que SHEIN affiche le retour.
  if(lot&&group!=='returning'&&group!=='refunded')group='lot'
  const asked=tracks.map(t=>t.asked).filter(Boolean),paid=tracks.map(t=>t.refunded).filter(Boolean)
  const since=asked.length?purchaseDay(Math.min(...asked)):seen.returning?purchaseDay(seen.returning):''
  return {id:item.id,ref:order.ref,order_date:order.order_date,title:item.title,sku:item.sku,size:item.size,color:item.color,photo:item.photo,url:item.product_url,
    quantity,expected:expected==null?null:Math.round(expected*100)/100,linked,sales,maybe,lot,choice,group,delivered,deadline,certainty,daysLeft,refused,expired:observation.expired===true,
    terms:observation.text||'',status_text:item.status_text||'',partial:!stage&&/rembours|retour/.test(plain(item.status_text)),
    parcel:tracks.at(-1)?.parcel||null,since,refundedOn:paid.length?purchaseDay(Math.max(...paid)):seen.refunded?purchaseDay(seen.refunded):'',late:stage==='returning'&&!tracks.length&&!!since&&gap(since,today)>refundLateDays}
}
const order=(a,b)=>(a.daysLeft??-1)-(b.daysLeft??-1)||a.order_date.localeCompare(b.order_date)||a.id.localeCompare(b.id)
// Retour automatique : trois jours avant la date limite, le robot prépare seul le retour des robes sans aucune vente possible
// et s'arrête avant l'envoi (mode « check ») : rien ne part sans un oui. Il n'envoie seul (« submit ») que si ce choix a été
// fait à part ET qu'un premier retour du robot a déjà abouti. « blocked » : un doute existe, rien n'est même préparé.
export const autoLead=3,autoNotice=2
// Ventes sans SKU qui ont pu prendre une des robes à renvoyer. Une vente déjà partie (« until » = son dernier jour d'envoi
// possible) n'a pu prendre qu'une robe arrivée avant ce jour. Sans date, ou si l'arrivée d'une robe est inconnue : elle compte.
export function namelessDoubt(nameless,rows){
  if(!Array.isArray(nameless))return nameless||0
  const first=rows.map(r=>r.delivered||'').sort()[0]
  return nameless.filter(s=>!s.until||!first||s.until>=first).length
}
export function autoPlan(rows,settings,today=purchaseDay(),{proven=false,nameless=0,busy=false,unavailable=false}={}){
  if(!settings?.enabled)return {state:'off'}
  const mode=settings.send&&proven?'submit':'check',waits=!!settings.send&&!proven
  const skip=new Set(settings.skip||[])
  const sure=rows.filter(r=>['decide','toReturn'].includes(r.group)&&!r.linked&&!r.maybe?.length&&!r.refused&&!r.expired&&!skip.has(r.id)&&r.expected!=null&&r.deadline&&r.daysLeft>=0)
    // Délai non lu sur SHEIN (30 jours supposés) : une semaine de marge, sans jamais dépasser aujourd'hui.
    .map(r=>r.certainty!=='estimated'?r:{...r,deadline:r.daysLeft>7?shiftPurchaseDay(r.deadline,-7):today,daysLeft:Math.max(0,r.daysLeft-7)})
  const next=nextParcel(sure,today)
  if(!next)return {state:'none',mode,waits}
  const day=shiftPurchaseDay(next.deadline,-autoLead),on=day>today?day:today,plan={mode,waits,on,ids:next.ids.slice(0,40),units:next.units,value:next.value,deadline:next.deadline}
  if(unavailable)return {state:'blocked',why:'sales',...plan}
  const doubt=namelessDoubt(nameless,sure.filter(r=>next.ids.includes(r.id)))
  if(doubt>0)return {state:'blocked',why:'nameless',nameless:doubt,...plan}
  if(busy)return {state:'blocked',why:'busy',...plan}
  return {state:on<=today?'due':'planned',...plan}
}
export function returnGroups(rows){
  const groups={toReturn:[],decide:[],returning:[],refunded:[],sold:[],kept:[],missed:[]}
  for(const row of rows)if(groups[row.group])groups[row.group].push(row)
  for(const name of ['toReturn','decide','sold'])groups[name].sort(order)
  groups.returning.sort((a,b)=>Number(b.late)-Number(a.late)||a.since.localeCompare(b.since))
  return groups
}
// Un colis de retour peut réunir plusieurs commandes : SHEIN leur donne le même numéro.
export const parcelSteps=[['asked','Demandé'],['dropped','Déposé'],['arrived','Reçu par SHEIN'],['refunded','Remboursé']]
const dropDays=5,moveDays=12,payDays=10
export function returnParcels(tracks,rows,today=purchaseDay()){
  const parcels=new Map()
  for(const t of tracks)parcels.set(t.parcel||t.id,[...(parcels.get(t.parcel||t.id)||[]),t])
  return [...parcels].map(([id,list])=>{
    const goods=list.flatMap(t=>(t.goods||[]).map(g=>{const row=rows.find(r=>r.ref===t.ref&&fits(g,r));return {...g,ref:t.ref,row:row?.id||null,title:row?.title||g.sku,photo:row?.photo||null,paid:row?.expected==null?null:row.expected/row.quantity*g.quantity}}))
    const every=f=>list.every(f),max=key=>Math.max(0,...list.map(t=>t[key]||0)),day=ms=>ms?purchaseDay(ms):''
    const step=every(t=>t.refunded)?'refunded':every(t=>t.arrived||t.refunded)?'arrived':list.some(trackDropped)?'dropped':'asked'
    const asked=day(list.map(t=>t.asked).filter(Boolean).sort((a,b)=>a-b)[0])
    // SHEIN ne donne que le dernier passage : la date de dépôt n'est montrée que tant que le colis voyage.
    const dates={asked,dropped:step==='dropped'?day(max('seen')):'',arrived:['arrived','refunded'].includes(step)?day(max('arrived')):'',refunded:step==='refunded'?day(max('refunded')):''}
    const since=dates[step]||asked,waited=since?gap(since,today):0
    const expected=goods.length&&goods.every(g=>g.paid!=null)?Math.round(goods.reduce((n,g)=>n+g.paid,0)*100)/100:null
    const amounts=list.map(t=>t.amount),amount=amounts.some(n=>n!=null)?Math.round(amounts.reduce((n,a)=>n+(a||0),0)*100)/100:null
    const late=step==='asked'&&waited>dropDays?'drop':step==='dropped'&&waited>moveDays?'move':step==='arrived'&&waited>payDays?'pay':''
    // Moins remboursé que payé : frais de retour, remise reprise ou article refusé. Au centime près, ce n'est pas une alerte.
    const short=step==='refunded'&&expected!=null&&amount!=null&&expected-amount>.5?Math.round((expected-amount)*100)/100:0
    return {id,ids:list.map(t=>t.id),refs:[...new Set(list.map(t=>t.ref))],tracking:list.map(t=>t.tracking).find(Boolean)||'',step,dates,waited,late,expected,amount,short,fee:Math.max(0,...list.map(t=>t.fee||0)),goods}
  }).filter(p=>p.step!=='asked'||p.goods.some(g=>['returning','lot'].includes(rows.find(r=>r.id===g.row)?.group)))
    .sort((a,b)=>Number(!!b.late)-Number(!!a.late)||(b.dates.asked||'').localeCompare(a.dates.asked||''))
}
// Colis conseillé : la robe la plus pressée, celles qui expirent dans les dix jours suivants, et toutes celles des mêmes commandes
// (un deuxième retour de la même commande est payant chez SHEIN). « wait » : trois jours avant, pour leur laisser une chance d'être vendues.
export function nextParcel(rows,today=purchaseDay()){
  const dated=rows.filter(r=>r.deadline&&r.daysLeft>=0).sort(order),first=dated[0]
  if(!first)return null
  const limit=shiftPurchaseDay(first.deadline,10),refs=new Set(dated.filter(r=>r.deadline<=limit).map(r=>r.ref)),mine=rows.filter(r=>refs.has(r.ref))
  const wait=shiftPurchaseDay(first.deadline,-3)
  const free=r=>r.quantity-r.linked>0?r.quantity-r.linked:r.quantity
  return {ids:mine.map(r=>r.id),units:mine.reduce((n,r)=>n+free(r),0),deadline:first.deadline,wait:wait>today?wait:'',value:Math.round(mine.reduce((n,r)=>n+(r.expected||0)/r.quantity*free(r),0)*100)/100}
}
