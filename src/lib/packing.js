import {closedLine} from './scalencyOrderStatus.js'
import {purchaseDay} from './dailyPurchases.js'

// Emballage : une vente est « à emballer » (bordereau prêt), « emballée » (à déposer) ou « en attente » de son bordereau.
export const packStages={pack:'À emballer',packed:'Emballées',waiting:'Sans bordereau'}
export const packStage=(row,packed=row.packed||row.localPacked)=>packed?'packed':row.hasLabel?'pack':'waiting'
const gap=(from,to)=>Math.round((Date.parse(to+'T12:00:00Z')-Date.parse(from+'T12:00:00Z'))/86400000)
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
// Ce qui va dans le colis : les lignes annulées d'un lot en sont exclues.
export const parcelLines=row=>(row.lines.length?row.lines:[row.article||{title:row.title}]).filter(line=>!closedLine(line))
const arrivalText={arrived:'Robe livrée',transit:'Robe en route',ordered:'Commandée chez SHEIN'}
const rank={arrived:3,transit:2,ordered:1}
export const arrivalMap=rows=>new Map((rows||[]).map(r=>[r.sale+'|'+r.sale_line,r]))
// Un lot n'est « livré » que si toutes ses robes le sont. Un achat introuvable ne prouve rien : c'est écrit comme tel.
export function arrivalInfo(row,arrivals){
  if(!arrivals)return null
  const lines=parcelLines(row),found=lines.map(line=>arrivals.get(row.id+'|'+line.id)).filter(Boolean)
  if(!lines.length)return null
  if(!found.length)return lines.some(l=>!l.sku)?{state:'unknown',label:'SKU manquant : achat non retrouvé'}:{state:'unknown',label:'Achat SHEIN non retrouvé'}
  const state=found.map(r=>r.state).sort((a,b)=>rank[a]-rank[b])[0],here=found.filter(r=>r.state==='arrived').length
  if(lines.length>1&&(found.length<lines.length||state!=='arrived'))return {state:'transit',label:here+' robe'+(here>1?'s':'')+' livrée'+(here>1?'s':'')+' sur '+lines.length}
  return {state,label:arrivalText[state]}
}
// Texte écrit sous le bordereau : de quoi retrouver la robe sans hésiter.
export function labelNote(row,arrivals){
  const lines=parcelLines(row),places=[...new Set(lines.map(l=>arrivals?.get(row.id+'|'+l.id)?.location||l.location).filter(Boolean))]
  const sizes=[...new Set(lines.map(l=>l.size).filter(Boolean))]
  const head=[row.account,sizes.length&&'Taille '+sizes.join(' + '),places.length&&'Empl. '+places.join(' + '),lines.length>1&&lines.length+' articles'].filter(Boolean).join(' · ')
  const skus=lines.map(l=>l.sku).filter(Boolean)
  return [head,lines.map((l,i)=>(lines.length>1?i+1+'. ':'')+(l.title||row.title||'Article')).join(' '),skus.length&&'SKU '+skus.join(' + ')].filter(Boolean)
}
export async function pool(rows,run,size=3){
  const queue=[...rows]
  await Promise.all(Array.from({length:Math.min(size,queue.length)},async()=>{while(queue.length)await run(queue.shift())}))
}
// Marque des ventes emballées, ou les remet à emballer. Un refus n'arrête pas les autres ventes.
export async function markPacked(rows,packed,{send,printed=false,onDone}){
  const failed=[];let local=0
  await pool(rows,async row=>{
    try{const r=await send(packed?'pack':'unpack',{id:row.id,...(packed&&(printed?{label:true}:{confirmed:true}))});if(r?.local)local++;onDone?.(row,packed)}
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
