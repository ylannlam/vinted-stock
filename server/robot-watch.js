// Présence des robots des Concurrents. Deux rôles : le robot des articles (PC portable) et celui des vêtements (un VPS, ou la
// seconde fenêtre du robot du portable : c'est alors le même programme, une seule alerte suffit).
// Un robot qui se tait plus d'une demi-heure : une notification part sur les téléphones abonnés au résumé du matin, une
// seule fois par silence, jamais la nuit (elle attend 8 h). La page Concurrents montre le même état.
//   robot-alert-v1   pour chaque rôle, le silence déjà signalé (l'heure du dernier signe de vie du robot)
import {isClothesRobot} from '../src/lib/collector.js'
import {pushKeys,readDevices} from './morning-summary.js'
import {sendPush} from './web-push.js'

const check=r=>{if(r.error)throw r.error;return r.data}
const alertKey='robot-alert-v1',subject='https://vinted-stock.vercel.app',statusKey=id=>'collector-status:'+id
// quiet : silence qui déclenche l'alerte. live : au-delà, la page dit « muet ». forget : un robot plus vu depuis une
// semaine est un ancien PC, il ne compte plus.
export const watchPace={quiet:30*60000,live:10*60000,forget:7*86400000,from:8,to:22}
const roles={articles:{name:'Robot des articles',place:'le PC portable'},clothes:{name:'Robot des vêtements',place:'le VPS'}}

// Un état par rôle : celui du robot vu le plus récemment.
// check : son dernier contrôle de démarrage (fails : ce qui ne marche pas, notes : ce qu'il faut savoir).
// closed : sa fenêtre noire a été fermée (son dernier mot, dit au moment de son dernier signe de vie).
export async function readRobots(db,now=Date.now()){
  const rows=check(await db.from('catalog_collectors').select('id,name,last_seen_at,enabled,expires_at').is('revoked_at',null))
  const seen=new Map()
  for(const d of rows){
    const at=Date.parse(d.last_seen_at||'')
    if(!d.enabled||!Number.isFinite(at)||now-at>watchPace.forget||!(Date.parse(d.expires_at)>now))continue
    const role=isClothesRobot(d)?'clothes':'articles'
    if(!seen.has(role)||at>Date.parse(seen.get(role).seen_at))seen.set(role,{id:d.id,role,name:roles[role].name,seen_at:new Date(at).toISOString(),online:now-at<watchPace.live})
  }
  // Les vêtements lus par la seconde fenêtre du portable (rivals.js, clothes_by) : présente tant que le portable l'est et
  // qu'elle a demandé du travail depuis moins d'une heure.
  const lane=await (async()=>check(await db.from('scalency_settings').select('value').eq('id','rival-state').maybeSingle())?.value)().catch(()=>null)
  const host=rows.find(d=>d.id===lane?.clothes_by&&!isClothesRobot(d))&&seen.get('articles')?.id===lane.clothes_by?seen.get('articles'):null
  if(host){
    const live=now-(Date.parse(lane.clothes_at||'')||0)<3600000
    seen.set('clothes',{...host,role:'clothes',name:roles.clothes.name,window:true,online:host.online&&live,...(!live&&{seen_at:lane.clothes_at})})
  }
  const list=['articles','clothes'].filter(role=>seen.has(role)).map(role=>seen.get(role))
  // La fiche de chaque robot (contrôle, dernier mot). Illisible : la présence et l'alerte marchent quand même.
  const notes=list.length?await (async()=>check(await db.from('scalency_settings').select('id,value').in('id',[...new Set(list.map(r=>statusKey(r.id)))])))().catch(()=>[]):[]
  return list.map(({id,...robot})=>{
    if(robot.window)return robot
    const status=notes.find(n=>n.id===statusKey(id))?.value,steps=Array.isArray(status?.check?.steps)?status.check.steps:[]
    const texts=state=>steps.filter(s=>s?.s===state&&typeof s.t==='string'&&s.t).map(s=>s.t.slice(0,220))
    const bye=status?.bye,last=Math.abs(Date.parse(bye?.at||'')-Date.parse(robot.seen_at))<2*60000
    return {...robot,...(steps.length&&{check:{at:status.check.at,ok:!texts('fail').length,fails:texts('fail'),notes:texts('warn')}}),...(!robot.online&&last&&bye.why==='closed'&&{closed:true})}
  })
}
// L'heure de Paris, en nombre : en français elle s'écrit « 23 h », d'où la lecture par morceaux.
const parisHour=now=>Number(new Intl.DateTimeFormat('fr-FR',{timeZone:'Europe/Paris',hour:'numeric',hourCycle:'h23'}).formatToParts(new Date(now)).find(p=>p.type==='hour').value)
const clock=at=>new Intl.DateTimeFormat('fr-FR',{timeZone:'Europe/Paris',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}).format(new Date(at)).replace(/,? (?=\d\d:\d\d$)/,' à ')
export const silenceText=robot=>({title:robot.name+' muet',
  body:(robot.closed?'Sa fenêtre noire a été fermée le '+clock(robot.seen_at)+'. Sur '+roles[robot.role].place+', relance « run.bat ».'
    :'Il ne répond plus depuis le '+clock(robot.seen_at)+'. Sur '+roles[robot.role].place+', vérifie que sa fenêtre noire est ouverte, sinon relance « run.bat ».')})

// Une notification sur chaque téléphone abonné, jamais la nuit. Vrai dès qu'un téléphone l'a reçue.
export async function tellPhones(db,payload,{now=Date.now(),send=sendPush}={}){
  const hour=parisHour(now)
  if(hour<watchPace.from||hour>=watchPace.to)return false
  const [devices,keys]=await Promise.all([readDevices(db),pushKeys(db)])
  if(!devices.length||!keys)return false
  const results=await Promise.all(devices.map(async device=>{
    try{
      const result=await send(device.value,payload,keys,{subject,now})
      if(!result.ok&&result.gone)await db.from('scalency_settings').delete().eq('id',device.id)
      return !!result.ok
    }catch{return false}
  }))
  return results.some(Boolean)
}
// Un tour de garde. Renvoie les rôles signalés à ce tour.
export async function watchRobots(db,{now=Date.now(),send=sendPush}={}){
  const hour=parisHour(now)
  if(hour<watchPace.from||hour>=watchPace.to)return []
  const [robots,saved]=await Promise.all([readRobots(db,now),db.from('scalency_settings').select('value').eq('id',alertKey).maybeSingle().then(check)])
  const told=saved?.value&&typeof saved.value==='object'?saved.value:{}
  const silent=robots.filter(r=>!r.window&&now-Date.parse(r.seen_at)>=watchPace.quiet&&told[r.role]!==r.seen_at)
  if(!silent.length)return []
  const done=[]
  // Aucun téléphone ne l'a reçue : elle sera retentée au tour suivant.
  for(const robot of silent)if(await tellPhones(db,{...silenceText(robot),url:'/#concurrents',tag:'robot-'+robot.role},{now,send}))done.push(robot.role)
  if(done.length){
    const next={...told}
    for(const robot of silent)if(done.includes(robot.role))next[robot.role]=robot.seen_at
    check(await db.from('scalency_settings').upsert({id:alertKey,value:next},{onConflict:'id'}))
    console.log('robot-watch',JSON.stringify({told:done}))
  }
  return done
}
