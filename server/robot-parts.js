// Onglet Outils : chaque partie du robot (Vinted, Temu, téléphone…) est-elle en marche ? (demandé le 31/12/2026)
// Une partie qui tourne rappelle le site : il lui dit dans combien de temps revenir. Elle est en marche tant qu'elle revient à
// l'heure dite, à l'arrêt quand elle ne revient plus. SHEIN n'est pas ici : il bat avec le robot lui-même.
//   robot-parts   {since, seen:{<id du PC>:{<partie>:{at, due, paused}}}} : dernier appel, heure limite du suivant, fin de pause
import {isClothesRobot} from '../src/lib/collector.js'
import {iso,queue,read,save} from './rival-log.js'

export const partsKey='robot-parts'
// late : retard permis (un téléphone met quelques minutes à démarrer). job : durée d'un travail donné. write : une écriture au
// plus par délai. learn : après la toute première mise en service, une partie jamais vue n'est dite à l'arrêt qu'après ce temps.
export const partsPace={late:10*60000,job:10*60000,write:2*60000,learn:3600000}
const locked=queue()
// Ce que le site a en mémoire depuis son démarrage ; la base garde le reste.
let live={},doc=null,saved=0
const time=t=>Date.parse(t||'')||0
const partOf=(device,body)=>{
  const [kind]=String(body?.action||'').split('_')
  return kind==='temu'||kind==='phone'?kind:kind!=='rival'?null:body.lane==='clothes'&&!isClothesRobot(device)?'clothes':'vinted'
}
const merged=()=>{
  const seen=structuredClone(doc?.seen||{})
  for(const [id,parts] of Object.entries(live))for(const [part,p] of Object.entries(parts))if(!(time(seen[id]?.[part]?.at)>time(p.at)))seen[id]={...seen[id],[part]:p}
  return seen
}
// Un appel du robot et la réponse du site. Une panne ici ne doit jamais coûter sa réponse au robot.
export async function notePart(db,device,body,answer,now=Date.now()){
  const part=partOf(device,body)
  if(!part||!device?.enabled)return
  // paused : vrai (la durée est dans wait) ou des secondes (contrôle de démarrage).
  const rest=answer?.paused?Number(answer?.paused)>1?Number(answer.paused):Number(answer.wait)||600:0,wait=rest||Number(answer?.wait)||0
  const before=live[device.id]?.[part]||doc?.seen?.[device.id]?.[part],p={at:iso(now),due:iso(now+(wait?wait*1000:partsPace.job)+partsPace.late),...(rest&&{paused:iso(now+rest*1000)})}
  live[device.id]={...live[device.id],[part]:p}
  if(doc&&before&&!before.paused===!p.paused&&now-saved<partsPace.write)return
  saved=now
  await locked(async()=>{
    doc||=await read(db,partsKey)||{since:iso(now)}
    doc={since:doc.since||iso(now),seen:merged()}
    await save(db,partsKey,doc)
  })
}
// Pour l'écran : l'état de chaque partie, par PC. state : on, off, pause (until, why) ou wait (why : ce que Temu demande).
// Absente : pas encore vue depuis la mise en service.
export async function listParts(db,now=Date.now()){
  const keys=[partsKey,'rival-state','rival-temu','temu-orders','rival-phone','rival-phone-clothes'],r=await db.from('scalency_settings').select('id,value').in('id',keys)
  if(r.error)throw r.error
  const of=new Map((r.data||[]).map(x=>[x.id,x.value||{}])),stored=of.get(partsKey)
  doc||=stored||null
  const vinted=of.get('rival-state')||{},photo=of.get('rival-temu')||{},orders=of.get('temu-orders')||{},seen=merged(),known=time(doc?.since)&&now-time(doc.since)>partsPace.learn
  const until=t=>time(t)>now?t:null
  const state=(device,part)=>{
    const p=seen[device.id]?.[part]
    if(!p)return known?{state:'off'}:null
    if(part!=='temu'&&part!=='phone'?vinted.on===false:part==='temu'?orders.on===false:photo.on===false)return {state:'off'}
    if(part==='temu'){
      // Temu attend une connexion ou une vérification : la fenêtre reste ouverte, le robot n'appelle plus pendant ce temps.
      if(orders.waiting?.kind&&now-time(orders.waiting.at)<40*60000)return {state:'wait',why:orders.waiting.kind}
      if(time(p.due)>now&&until(orders.paused_until))return {state:'pause',until:orders.paused_until,why:orders.reason||''}
    }
    if(time(p.due)<=now)return {state:'off'}
    if(part==='phone'){
      const shops=of.get(isClothesRobot(device)?'rival-phone-clothes':'rival-phone')?.shops||{},closed=['shein','temu'].map(s=>until(shops[s]?.until))
      if(closed.every(Boolean))return {state:'pause',until:closed.sort()[0],why:shops.temu?.problem||shops.temu?.reason||''}
    }
    if(until(p.paused))return {state:'pause',until:p.paused,why:part==='vinted'||part==='clothes'?vinted.reason||'refused':''}
    return {state:'on'}
  }
  return device=>Object.fromEntries(['vinted','clothes','temu','phone'].map(part=>[part,state(device,part)]).filter(([,s])=>s))
}
// Pour les essais : oublier ce que le site a en mémoire.
export const forgetParts=()=>{live={};doc=null;saved=0}
