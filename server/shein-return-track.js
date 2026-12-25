import {AppError} from './dotb.js'
import {readBoardRows} from './team-board.js'
import {closeVanished,markDropped,readLots,unmarkDropped} from './shein-return-lots.js'
import {trackDropped} from '../src/lib/sheinReturns.js'
import {purchaseDay} from '../src/lib/dailyPurchases.js'

// Suivi des retours lu par le robot dans l'historique SHEIN : un enregistrement par retour, et la date de lecture de chaque commande.
// Aucune adresse, aucun nom : seulement des dates, un montant, un numéro de suivi et les SKU.
export const trackPrefix='shein-return-track:'
const readPrefix='shein-return-read:',every=3*3600000,oldest=90*86400000,batch=4
const check=r=>{if(r.error)throw r.error;return r.data}
const orderRef=/^G[A-Z0-9]{7,39}$/,code=/^[A-Z0-9_-]{4,60}$/i
const settings=(db,prefix)=>readBoardRows(()=>db.from('scalency_settings').select('id,value',{count:'exact'}).like('id',prefix+'%').order('id'))
const reads=async db=>new Map((await settings(db,readPrefix)).map(r=>[r.id.slice(readPrefix.length),r.value]))
// Un retour absent de la dernière lecture a été annulé chez SHEIN : il n'est plus rendu.
export async function readTracks(db){
  const [rows,marks]=await Promise.all([settings(db,trackPrefix),reads(db)])
  const tracks=rows.map(r=>({...r.value,id:r.id.slice(trackPrefix.length)})).filter(t=>marks.get(t.ref)?.ids?.includes(t.id))
  return {tracks,read_at:[...marks.values()].map(m=>m.at).filter(Boolean).sort().at(-1)||null}
}
// Remboursements SHEIN reçus, prêts pour le budget : le montant et le jour donnés par SHEIN, rien de calculé.
export const refundIncome=tracks=>tracks.filter(t=>t.refunded&&t.amount>0).map(t=>({id:'shein-refund-'+t.id,date:purchaseDay(t.refunded),type:'in',cat:'Remboursements SHEIN',
  label:'Robe renvoyée · commande '+t.ref,amount:t.amount,source:'shein',order_ref:t.ref})).sort((a,b)=>b.date.localeCompare(a.date)||a.id.localeCompare(b.id))
// Commandes dont l'historique est à (re)lire : retours en cours toutes les 3 h, remboursements anciens une seule fois.
export async function refsToRead(db,now=Date.now()){
  const [items,marks,lots]=await Promise.all([
    db.from('shein_order_items').select('id,status_text').eq('present',true).or('status_text.ilike.%retour%,status_text.ilike.%rembours%').limit(500).then(check),reads(db),readLots(db)])
  const want=new Map(),add=(ref,live)=>want.set(ref,want.get(ref)||live)
  for(const i of items)add(i.id.split(':')[0],/retour/i.test(i.status_text))
  // Un lot pas encore déposé est relu régulièrement : c'est ce qui révèle un retour annulé chez SHEIN.
  for(const l of lots)if(['submitted','ready','deposited'].includes(l.state))for(const r of l.returns||[])add(r.ref,l.state!=='deposited')
  return [...want].filter(([ref,live])=>{
    const m=marks.get(ref)
    if(!orderRef.test(ref))return false
    if(!m)return true
    const age=now-Date.parse(m.at)
    // Lecture ratée : la commande passe en fin de file et s'espace (3 h, 6 h… un jour au plus), sans bloquer les autres.
    if(m.fails){
      if(age<every*Math.min(m.fails,8))return false
      if(m.never)return true
    }
    // Tout est remboursé, ou rien à suivre : la page de commande finira par le dire aussi.
    if(!m.open)return live&&age>=(m.ids?.length?4:1)*every
    return age>=every&&!(m.asked&&now-m.asked>oldest)
  }).sort(([a,x],[b,y])=>Number(y)-Number(x)||String(marks.get(a)?.at||'').localeCompare(String(marks.get(b)?.at||''))).slice(0,batch).map(([ref])=>ref)
}
const time=v=>Number.isFinite(v)&&v>1e12&&v<4e12?Math.round(v):null
const money=v=>Number.isFinite(v)&&v>=0&&v<10000?Math.round(v*100)/100:null
const short=(v,max=60)=>typeof v==='string'?v.replace(/\s+/g,' ').trim().slice(0,max):''
export async function saveReturnTrack(db,device,body,now=Date.now()){
  if(!device.enabled)throw new AppError('PC désactivé.',403)
  const ref=String(body.ref||'')
  if(!orderRef.test(ref)||body.failed!==true&&(!Array.isArray(body.returns)||body.returns.length>40))throw new AppError('Suivi de retour illisible.')
  if(!check(await db.from('shein_orders').select('ref').eq('ref',ref).maybeSingle()))throw new AppError('Commande SHEIN inconnue.',404)
  const at=new Date(now).toISOString()
  // Le robot n'a pas pu lire l'historique de cette commande : rien n'est effacé, seule la date et le nombre d'échecs sont notés.
  if(body.failed===true){
    const old=check(await db.from('scalency_settings').select('value').eq('id',readPrefix+ref).maybeSingle())?.value
    check(await db.from('scalency_settings').upsert({id:readPrefix+ref,value:{ids:[],open:0,asked:null,...old,at,fails:Math.min(99,(old?.fails||0)+1),...((!old||old.never)&&{never:true})}},{onConflict:'id'}))
    return {saved:true}
  }
  const list=body.returns.filter(r=>code.test(r?.id||'')).map(r=>({id:r.id,value:{ref,parcel:code.test(r.parcel||'')?r.parcel:r.id,tracking:code.test(r.tracking||'')?r.tracking:'',code:short(r.code,40),
    shipping:Number.isInteger(r.shipping)?r.shipping:0,asked:time(r.asked),seen:time(r.seen),arrived:time(r.arrived),refunded:time(r.refunded),amount:money(r.amount),fee:money(r.fee)||0,read_at:at,
    goods:(Array.isArray(r.goods)?r.goods:[]).slice(0,40).map(g=>({sku:short(g?.sku),size:short(g?.size),color:short(g?.color),quantity:Number.isInteger(g?.quantity)&&g.quantity>0&&g.quantity<100?g.quantity:1})).filter(g=>g.sku)}}))
  const open=list.filter(r=>!r.value.refunded)
  check(await db.from('scalency_settings').upsert([...list.map(r=>({id:trackPrefix+r.id,value:r.value})),
    {id:readPrefix+ref,value:{at,ids:list.map(r=>r.id),open:open.length,asked:Math.max(0,...open.map(r=>r.value.asked||0))||null}}],{onConflict:'id'}))
  const dropped=new Set(list.filter(r=>trackDropped(r.value)).map(r=>r.id))
  if(dropped.size)await markDropped(db,dropped,now)
  const waiting=new Set(list.filter(r=>!trackDropped(r.value)).map(r=>r.id))
  if(waiting.size)await unmarkDropped(db,waiting,now)
  await closeVanished(db,ref,new Set(list.map(r=>r.id)),now).catch(error=>console.warn('shein_return_vanished_failed',{code:error.code||error.status||'unknown'}))
  return {saved:true}
}
