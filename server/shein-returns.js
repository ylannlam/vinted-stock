import {AppError} from './dotb.js'
import {readBoardRows} from './team-board.js'
import {purchaseDay} from '../src/lib/dailyPurchases.js'
import {salesCount} from './shein-sales.js'
import {heldByLot,lotFacts,publicLot,readLots} from './shein-return-lots.js'
import {readTracks} from './shein-return-track.js'
import {autoPlan,returnParcels,returnRow,returnStage,trackUnits} from '../src/lib/sheinReturns.js'

const check=r=>{if(r.error)throw r.error;return r.data}
const choicePrefix='shein-return:',seenPrefix='shein-return-seen:'
// Réglage du retour automatique : {enabled, skip:[articles écartés], last_day}. Sans deux-points : aucun préfixe ci-dessus ne le lit.
export const autoKey='shein-return-auto'
export const readAuto=async db=>check(await db.from('scalency_settings').select('id,value').eq('id',autoKey).maybeSingle())?.value||{enabled:false}
const itemId=/^G[A-Z0-9]{7,39}:[a-f0-9]{64}$/
// Premier relevé où SHEIN affiche « Retour en cours » ou « Remboursé » : sert à repérer un remboursement qui tarde.
// Sans effet sur l'enregistrement de la commande : une panne ici se rattrape au relevé suivant.
export async function noteReturnStages(db,items,at){
  const rows=items.map(i=>({id:i.id,stage:returnStage(i.status_text)})).filter(i=>['returning','refunded'].includes(i.stage))
  if(!rows.length)return
  try{check(await db.from('scalency_settings').upsert(rows.map(r=>({id:seenPrefix+r.id+':'+r.stage,value:{at}})),{onConflict:'id',ignoreDuplicates:true}))}
  catch(error){console.warn('shein_return_stage_failed',{code:error.code||'unknown'})}
}
// `matches` peut être une promesse : les lectures des retours partent alors sans attendre le rapprochement des achats.
export async function readSheinReturns(db,today=purchaseDay(),{matches:given}={}){
  const settings=prefix=>readBoardRows(()=>db.from('scalency_settings').select('id,value',{count:'exact'}).like('id',prefix+'%').order('id'))
  const [orders,links,choices,seen,runs,lots,{tracks,read_at:tracked_at},devices,auto,matches]=await Promise.all([
    readBoardRows(()=>db.from('shein_orders').select('ref,order_date,observed_at,shipment_observations,shein_order_items(id,sku,product_url,title,size,color,photo,quantity,unit_price,paid_amounts,status,status_text,present,return_observation)',{count:'exact'}).order('order_date',{ascending:false}).order('ref')),
    readBoardRows(()=>db.from('shein_order_links').select('item_id,line_id',{count:'exact'}).order('item_id').order('line_id')),
    settings(choicePrefix),settings(seenPrefix),
    db.from('shein_sync_runs').select('state,started_at,updated_at').order('started_at',{ascending:false}).limit(1).then(check),
    readLots(db),readTracks(db),
    db.from('catalog_collectors').select('name,last_seen_at,enabled').is('revoked_at',null).then(check),
    readAuto(db),given
  ])
  const linked=new Map();for(const l of links)linked.set(l.item_id,(linked.get(l.item_id)||0)+1)
  const held=heldByLot(lots),chosen=new Map(choices.map(r=>[r.id.slice(choicePrefix.length),r.value?.choice])),stages=new Map()
  for(const r of seen){
    const key=r.id.slice(seenPrefix.length),cut=key.lastIndexOf(':'),id=key.slice(0,cut)
    stages.set(id,{...stages.get(id),[key.slice(cut+1)]:r.value?.at})
  }
  const rows=orders.flatMap(({shein_order_items,...order})=>(shein_order_items||[]).filter(i=>i.present!==false)
    .map(item=>returnRow({order,item,linked:matches?salesCount(matches,item.id):linked.get(item.id)||0,
      sales:matches?.matches.get(item.id)||[],maybe:matches?.unsure.get(item.id)||[],choice:chosen.get(item.id)||null,seen:stages.get(item.id)||{},lot:held.get(item.id)||null,tracks:tracks.filter(t=>trackUnits(t,order.ref,item))},today))).filter(r=>r.group)
  // Date du dernier relevé enregistré : une seule commande refusée ne doit pas faire croire que rien n'a été lu.
  const read_at=orders.map(o=>o.observed_at).filter(Boolean).sort((a,b)=>Date.parse(b)-Date.parse(a))[0]||null
  // Lots terminés : gardés un mois à l'écran.
  // Un lot fermé parce que SHEIN a annulé le retour reste une semaine à l'écran, pour que ce soit dit.
  const recent=lots.filter(l=>!['cancelled','deposited'].includes(l.state)||l.state==='deposited'&&Date.now()-Date.parse(l.updated_at)<30*86400000
    ||l.state==='cancelled'&&l.gone_at&&Date.now()-Date.parse(l.gone_at)<7*86400000).map(publicLot)
  const seen_at=devices.filter(d=>d.enabled&&d.last_seen_at&&/^Robot Windows/.test(d.name||'')).map(d=>d.last_seen_at).sort().at(-1)||null
  // Liste des ventes sans SKU qui ont pu prendre une robe ; les écrans n'en reçoivent que le nombre.
  const doubtful=matches?.nameless||[],nameless=doubtful.length
  return {rows,today,lots:recent,parcels:returnParcels(tracks,rows,today),nameless,auto:{...autoPlan(rows,auto,today,{...lotFacts(lots),nameless:doubtful,unavailable:!matches}),skipped:(auto.skip||[]).length},...(matches===null&&{sales_unavailable:true}),sync:{read_at,tracked_at,seen_at,blocked:runs?.[0]?.state==='blocked'}}
}
export async function saveReturnChoice(db,body,user){
  const id=String(body.item||''),choice=body.choice??null
  if(!itemId.test(id)||!(choice===null||['keep','return'].includes(choice)))throw new AppError('Choix de retour invalide.')
  if(!check(await db.from('shein_order_items').select('id').eq('id',id).maybeSingle()))throw new AppError('Cet article ne figure plus dans tes commandes SHEIN. Actualise la liste.',409)
  const settings=db.from('scalency_settings')
  if(choice===null)check(await settings.delete().eq('id',choicePrefix+id))
  else check(await settings.upsert({id:choicePrefix+id,value:{choice,at:new Date().toISOString(),by:user?.id||null}},{onConflict:'id'}))
  return {saved:true}
}
