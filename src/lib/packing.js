import {closedLine} from './scalencyOrderStatus.js'
import {purchaseDay} from './dailyPurchases.js'
import {isRealSku,isDropSku,dropLink} from './realArticles.js'

// Emballage : une vente est « à emballer » (bordereau prêt), « emballée » (à déposer) ou « en attente » de son bordereau.
export const packStages={pack:'À emballer',packed:'Emballées',waiting:'Sans bordereau'}
export const packStage=(row,packed=row.packed||row.localPacked)=>packed?'packed':row.hasLabel?'pack':'waiting'
const gap=(from,to)=>Math.round((Date.parse(to+'T12:00:00Z')-Date.parse(from+'T12:00:00Z'))/86400000)
// Vente payée que Vinted n'a pas fait avancer : ni bordereau ni date limite plus d'une semaine après le paiement.
// Vrai cas du 25/12/2026 : payée le 02/12, toujours « paiement reçu », et comptée parmi les robes à acheter. Il n'y a rien
// à acheter ni à emballer pour elle : elle reste dans les ventes, signalée « à vérifier sur Vinted ».
export const stalledAfter=7
export function stalledSale(row,today=purchaseDay()){
  if(row.hasLabel||row.packed||row.localPacked||Number.isFinite(Date.parse(row.deadline))||!Number.isFinite(Date.parse(row.date)))return null
  const days=gap(purchaseDay(row.date),today)
  return days>stalledAfter?{days}:null
}
const short=new Intl.DateTimeFormat('fr-FR',{day:'numeric',month:'short',timeZone:'Europe/Paris'})
const hour=new Intl.DateTimeFormat('fr-FR',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/Paris'})
// Échéance d'envoi en jours de Paris. `soon` : en retard, aujourd'hui ou demain.
export function deadlineInfo(deadline,now=Date.now()){
  const at=Date.parse(deadline)
  if(!Number.isFinite(at))return {tone:'none',label:'Date limite inconnue',days:null,soon:false}
  const days=gap(purchaseDay(new Date(now).toISOString()),purchaseDay(new Date(at).toISOString())),timed=/[T ]\d{2}:\d{2}/.test(deadline)
  if(days<0||timed&&at<now)return {tone:'late',label:days<0?'En retard de '+-days+' jour'+(days<-1?'s':''):'En retard depuis '+hour.format(at),days,soon:true}
  if(days===0)return {tone:'today',label:'À envoyer aujourd’hui'+(timed?' avant '+hour.format(at):''),days,soon:true}
  if(days===1)return {tone:'today',label:'À envoyer avant demain'+(timed?' '+hour.format(at):''),days,soon:true}
  return {tone:'later',label:'À envoyer avant le '+short.format(at),days,soon:false}
}
const dueDay=new Intl.DateTimeFormat('fr-FR',{weekday:'short',day:'numeric',month:'short',timeZone:'Europe/Paris'})
// Date limite d'envoi écrite telle quelle, sans « en retard » (demande du 31/12/2026) : « À envoyer avant le sam. 2 janv. à 17:40 ».
export function dueText(deadline){
  const at=Date.parse(deadline)
  if(!Number.isFinite(at))return 'Date limite inconnue'
  return 'À envoyer avant le '+dueDay.format(at)+(/[T ]\d{2}:\d{2}/.test(deadline)?' à '+hour.format(at):'')
}
// Vente dont un article reste à commander : ni emballée, ni bloquée chez Vinted, et au moins un article du colis sans achat livré, en route ou commandé.
// Un lot compte dès qu'il lui manque un seul achat, même si le reste est déjà en route.
export const toBuy=(row,arrivals)=>!!arrivals&&packStage(row)!=='packed'&&!stalledSale(row)&&parcelLines(row).some(line=>!isRealSku(line.sku)&&!['arrived','transit','ordered'].includes(arrivals.get(row.id+'|'+line.id)?.state))
// Ce qui va dans le colis : les lignes annulées d'un lot en sont exclues.
export const parcelLines=row=>(row.lines.length?row.lines:[row.article||{title:row.title}]).filter(line=>!closedLine(line))
// Rayon où prendre la robe : celui de la réception, sinon celui de la vente. Un lot se range à son premier rayon.
export const placeOf=(row,line,arrivals)=>arrivals?.get(row.id+'|'+line.id)?.location||line.location||''
const byPlace=(a,b)=>a.localeCompare(b,'fr',{numeric:true})
export const rackOf=(row,arrivals)=>parcelLines(row).map(line=>placeOf(row,line,arrivals)).filter(Boolean).sort(byPlace)[0]||''
export const sortByRack=(rows,arrivals)=>[...rows].sort((a,b)=>{const x=rackOf(a,arrivals),y=rackOf(b,arrivals);return x&&y?byPlace(x,y):x?-1:y?1:0})
// Titres de la liste : par urgence, ou par allée quand on range le tri par rayon. Les autres tris restent sans titre.
export function packGroups(rows,sort,arrivals,now=Date.now()){
  const name=row=>{
    if(sort==='place'){const rack=rackOf(row,arrivals);return rack?['Allée '+rack[0].toUpperCase(),'']:['Rayon inconnu','']}
    const {tone,days}=deadlineInfo(row.deadline,now)
    return tone==='late'?['En retard','late']:days===0?['À envoyer aujourd’hui','today']:days===1?['À envoyer d’ici demain','']:days===null?['Date limite inconnue','']:['Plus tard','']
  }
  if(sort!=='due'&&sort!=='place')return rows.length?[{title:'',tone:'',rows}]:[]
  const groups=new Map()
  for(const row of rows){const [title,tone]=name(row);if(!groups.has(title))groups.set(title,{title,tone,rows:[]});groups.get(title).rows.push(row)}
  return [...groups.values()]
}
const arrivalText={arrived:'Robe livrée',transit:'Robe en route',ordered:'Commandée chez SHEIN',returned:'Robe renvoyée à SHEIN'}
const rank={arrived:3,transit:2,ordered:1,returned:0}
// Articles repris d'un concurrent, commandés sur Temu : mêmes états, dits autrement.
const temuText={arrived:'Article livré par Temu',transit:'Article en route depuis Temu',ordered:'Commandé sur Temu'}
const shortDay=value=>new Date(value).toLocaleDateString('fr-FR',{timeZone:'Europe/Paris',day:'numeric',month:'short'})
const temuLabel=r=>temuText[r.state]+(r.state==='arrived'?'':r.eta_from&&r.eta_to?' · arrivée prévue entre le '+shortDay(r.eta_from)+' et le '+shortDay(r.eta_to):r.eta_to?' · arrivée prévue avant le '+shortDay(r.eta_to):r.at?' le '+shortDay(r.at):'')
const stamp=value=>Number.isFinite(Date.parse(value))?Date.parse(value):0
// Chaque vente d'un article repris d'un concurrent prend la première commande Temu du même produit passée après elle (les plus
// vieilles ventes d'abord). Une commande sert autant de ventes qu'elle a d'exemplaires, pas plus, même si deux annonces
// (deux comptes) vendent ce produit. bySku : ce que rend le site (commandes Temu rangées sous le SKU de l'annonce).
// slack : une commande passée un peu avant l'heure notée de la vente compte quand même (horloges, vente lue en retard).
export function temuArrivals(sales,bySku,slack=2*3600000){
  if(!bySku||!Object.keys(bySku).length)return []
  const wanted=[],used=new Map(),rows=[],bought=o=>o.sn+'|'+o.goods+'|'+(o.line??'')
  for(const row of sales||[]){
    for(const line of parcelLines(row))if(isDropSku(line.sku)&&bySku[line.sku]?.length)wanted.push({row,line,at:stamp(row.date)})
  }
  wanted.sort((a,b)=>a.at-b.at)
  for(const {row,line,at} of wanted){
    const order=[...bySku[line.sku]].sort((a,b)=>stamp(a.at)-stamp(b.at)).find(o=>stamp(o.at)>=at-slack&&(used.get(bought(o))||0)<(o.qty||1))
    if(!order)continue
    used.set(bought(order),(used.get(bought(order))||0)+1)
    rows.push({sale:row.id,sale_line:line.id,shop:'temu',state:order.state==='delivered'?'arrived':order.state==='shipped'?'transit':'ordered',ref:order.sn,at:order.at,eta_from:order.eta_from||null,eta_to:order.eta_to||null,delivered_at:order.delivered_at||null})
  }
  return rows
}
// Les arrivées SHEIN et les commandes Temu dans la même table : une arrivée déjà connue (pièce réceptionnée) passe d'abord.
export const withTemuArrivals=(arrivals,sales,bySku)=>{
  const extra=temuArrivals(sales,bySku).filter(r=>!arrivals?.has(r.sale+'|'+r.sale_line))
  return arrivals&&extra.length?new Map([...arrivals,...extra.map(r=>[r.sale+'|'+r.sale_line,r])]):arrivals
}
export const arrivalMap=rows=>new Map((rows||[]).map(r=>[r.sale+'|'+r.sale_line,r]))
// Un lot n'est « livré » que si toutes ses robes le sont. Un achat introuvable ne prouve rien : c'est écrit comme tel.
export function arrivalInfo(row,arrivals){
  if(!arrivals)return null
  const lines=parcelLines(row),own=lines.filter(line=>isRealSku(line.sku)).length
  if(own&&own===lines.length)return {state:'arrived',label:'Article réel, déjà chez toi'}
  // Article repris d'un concurrent : il n'est ni chez l'utilisateur ni chez SHEIN.
  if(lines.length&&lines.every(line=>isDropSku(line.sku))&&!lines.some(line=>arrivals.get(row.id+'|'+line.id))){
    const shop=[...new Set(lines.map(line=>dropLink(line.dropUrl)?.name||'Temu'))].join(' et ')
    return {state:'unknown',label:'Article '+shop+' : à commander sur '+shop}
  }
  const found=lines.map(line=>isRealSku(line.sku)?{state:'arrived'}:arrivals.get(row.id+'|'+line.id)).filter(Boolean)
  if(!lines.length)return null
  if(!found.length)return lines.some(l=>!l.sku)?{state:'unknown',label:'SKU manquant : achat non retrouvé'}:{state:'unknown',label:'Achat SHEIN non retrouvé'}
  const state=found.map(r=>r.state).sort((a,b)=>rank[a]-rank[b])[0],here=found.filter(r=>r.state==='arrived').length
  if(found.every(r=>r.shop==='temu')){
    if(lines.length>1&&(found.length<lines.length||state!=='arrived'))return {state:found.length<lines.length?'unknown':'transit',label:here+' article'+(here>1?'s':'')+' livré'+(here>1?'s':'')+' sur '+lines.length+(found.length<lines.length?' : le reste est à commander sur Temu':'')}
    return {state,label:lines.length>1?'Articles livrés par Temu':temuLabel(found.find(r=>r.state===state))}
  }
  if(lines.length>1&&state==='returned'){const back=found.filter(r=>r.state===state).length;return {state,label:back+' robe'+(back>1?'s':'')+' renvoyée'+(back>1?'s':'')+' à SHEIN sur '+lines.length}}
  if(lines.length>1&&(found.length<lines.length||state!=='arrived'))return {state:'transit',label:here+' robe'+(here>1?'s':'')+' livrée'+(here>1?'s':'')+' sur '+lines.length}
  return {state,label:arrivalText[state]}
}
// La robe n'est sûrement pas là : en route, commandée, renvoyée, ou jamais achetée alors que le SKU et la taille sont connus.
// Sans SKU, le site ne peut rien affirmer : la vente se comporte comme d'habitude.
export function dressMissing(row,arrivals){
  const info=arrivalInfo(row,arrivals)
  if(!info||info.state==='arrived')return false
  return info.state!=='unknown'||parcelLines(row).every(l=>l.sku&&l.size)
}
// Le colis à fermer en premier : la vente la plus haute dont la robe est livrée, sinon celle dont rien ne dit qu'elle manque.
export function nextParcel(rows,arrivals){
  const ready=rows.filter(r=>r.hasLabel)
  return ready.find(r=>arrivalInfo(r,arrivals)?.state==='arrived')||ready.find(r=>!dressMissing(r,arrivals))||null
}
// Texte écrit sous le bordereau : de quoi retrouver la robe sans hésiter.
export function labelNote(row,arrivals){
  const lines=parcelLines(row),places=[...new Set(lines.map(l=>placeOf(row,l,arrivals)).filter(Boolean))]
  const sizes=[...new Set(lines.map(l=>l.size).filter(Boolean))]
  const head=[row.account,sizes.length&&'Taille '+sizes.join(' + '),places.length&&'Empl. '+places.join(' + '),lines.length>1&&lines.length+' articles'].filter(Boolean).join(' · ')
  const skus=lines.map(l=>l.sku).filter(Boolean)
  return [head,lines.map((l,i)=>(lines.length>1?i+1+'. ':'')+(l.title||row.title||'Article')).join(' '),skus.length&&'SKU '+skus.join(' + ')].filter(Boolean)
}
export async function pool(rows,run,size=3){
  const queue=[...rows]
  await Promise.all(Array.from({length:Math.min(size,queue.length)},async()=>{while(queue.length)await run(queue.shift())}))
}
// Scalency accepte 60 demandes par minute : un gros lot attend le temps indiqué puis reprend, au lieu d'échouer.
export async function patient(run,{wait=s=>new Promise(done=>setTimeout(done,s*1000)),onWait,tries=3}={}){
  for(let k=1;;k++){
    try{return await run()}
    catch(error){
      if(!(error.retryAfterSeconds>0)||k>=tries)throw error
      const seconds=Math.min(75,error.retryAfterSeconds+1)
      onWait?.(seconds);await wait(seconds)
    }
  }
}
// Marque des ventes emballées, ou les remet à emballer. Un refus n'arrête pas les autres ventes.
export async function markPacked(rows,packed,{send,printed=false,onDone,wait}){
  const failed=[];let local=0
  await pool(rows,async row=>{
    try{const r=await patient(()=>send(packed?'pack':'unpack',{id:row.id,...(packed&&(printed?{label:true}:{confirmed:true}))}),{wait});if(r?.local)local++;onDone?.(row,packed)}
    catch(error){failed.push({row,message:error.message})}
  })
  return {failed,local}
}
export function packFailure(failed,packed){
  if(!failed.length)return ''
  const many=failed.length>1
  return failed.length+' vente'+(many?'s':'')+(packed?' non marquée'+(many?'s':'')+' emballée'+(many?'s':''):' non remise'+(many?'s':'')+' à emballer')+' : '+
    failed.map(f=>(parcelLines(f.row)[0]?.title||f.row.title||f.row.id)+' ('+f.message+')').join(' ; ')
}
