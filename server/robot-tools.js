// Onglet Outils : « Relancer » un robot depuis le site (demandé le 31/12/2026 : « un bouton pour relancer chacun, par exemple
// le robot temu ou le robot shein, et ça en instantané »).
// Le site note la demande, lève ses propres pauses pour ce robot (les mêmes que « Reprendre maintenant », « Réessayer
// maintenant » et « Relire maintenant »), puis prévient le robot par le signal de réveil. Le signal ne dit pas quoi relancer :
// le robot le demande lui-même avec son jeton (action « commands ») ; sans signal, il l'apprend au battement suivant.
//   robot-commands   {<id du PC>:{<outil>:{asked, done}}} : demandé à, pris par le robot à
import {AppError,isId} from './dotb.js'
import {iso,queue,read,save} from './rival-log.js'
import {notifyCollector} from './collector-wake.js'

export const commandsKey='robot-commands'
// all : le robot entier (il redémarre avec des fenêtres neuves). shein : fiches, commandes, panier, retours. vinted : la
// fenêtre Vinted des articles. clothes : la fenêtre Vinted des vêtements. temu : recherche et commandes. phone : le téléphone.
export const robotTools=['all','shein','vinted','clothes','temu','phone']
// Une demande que le robot n'a pas prise au bout de ce délai ne compte plus : un robot rallumé le lendemain ne relance rien.
export const commandLife=10*60000
const locked=queue()
// Les PC qui ont une demande en attente. null : pas encore lu depuis le démarrage du site.
let waiting=null
const pending=(doc,id,now)=>Object.entries(doc?.[id]||{}).filter(([tool,c])=>robotTools.includes(tool)&&c?.asked&&!(c.done>=c.asked)&&now-Date.parse(c.asked)<commandLife).map(([tool])=>tool)
const remember=(doc,now)=>{waiting=new Set(Object.keys(doc||{}).filter(id=>pending(doc,id,now).length))}
// Le battement du robot : y a-t-il une demande pour lui ? La base n'est lue qu'une fois, au démarrage du site. Lecture en
// panne : on répond oui, le robot viendra demander.
export async function hasCommands(db,id,now=Date.now()){
  if(waiting===null){try{remember(await read(db,commandsKey)||{},now)}catch{return true}}
  return waiting.has(id)
}

// Les pauses que le site tient lui-même pour chaque robot. Une panne ici n'empêche pas la relance.
async function resume(db,tool,now){
  const quiet=()=>{}
  const jobs=[]
  if(['all','vinted','clothes'].includes(tool))jobs.push(import('./rivals.js').then(m=>m.saveRivals(db,{action:'rival-config',resume:true},now,quiet)))
  if(['all','temu','phone'].includes(tool))jobs.push(import('./rivals.js').then(m=>m.saveRivals(db,{action:'rival-config',temu_resume:true},now,quiet)))
  if(['all','temu'].includes(tool))jobs.push(import('./temu-orders.js').then(m=>m.configTemuOrders(db,{now:true},now)))
  for(const r of await Promise.allSettled(jobs))if(r.status==='rejected')console.warn('robot_restart_resume_failed',{tool,code:r.reason?.code||'unknown'})
}
// Le site demande une relance. device : le PC (fiche de catalog_collectors, non révoquée). clothesRobot : ce PC est le robot
// des vêtements, qui n'a ni SHEIN, ni Temu, ni seconde fenêtre.
export async function askRestart(db,{device,tool,clothesRobot=false},now=Date.now(),{wake=notifyCollector,lift=resume}={}){
  if(!isId(device)||!robotTools.includes(tool))throw new AppError('Relance invalide.')
  if(clothesRobot&&!['all','vinted','phone'].includes(tool))throw new AppError('Le robot des vêtements n’a pas cette partie.')
  await locked(async()=>{
    const doc=await read(db,commandsKey)||{}
    doc[device]={...doc[device],[tool]:{...doc[device]?.[tool],asked:iso(now)}}
    await save(db,commandsKey,doc)
    remember(doc,now)
  })
  await lift(db,tool,now)
  await Promise.resolve(wake(db,{command:true})).catch(()=>{})
  return {asked:iso(now)}
}
// Le robot prend ses demandes : chacune une seule fois.
export const takeCommands=(db,device,now=Date.now())=>locked(async()=>{
  const doc=await read(db,commandsKey)||{},restart=pending(doc,device,now)
  if(restart.length){
    for(const tool of restart)doc[device][tool]={...doc[device][tool],done:iso(now)}
    await save(db,commandsKey,doc)
  }
  remember(doc,now)
  return {restart}
})
// Pour l'écran : où en est chaque demande, par PC. waiting : demandée, pas encore prise par le robot.
export async function listCommands(db,now=Date.now()){
  const doc=await read(db,commandsKey)||{},out={}
  for(const [id,tools] of Object.entries(doc)){
    out[id]={}
    for(const [tool,c] of Object.entries(tools||{})){
      if(!robotTools.includes(tool)||!c?.asked)continue
      const taken=c.done>=c.asked
      out[id][tool]={asked:c.asked,...(taken?{done:c.done}:now-Date.parse(c.asked)<commandLife?{waiting:true}:{missed:true})}
    }
  }
  return out
}
// Pour les essais : oublier ce que le site a en mémoire.
export const forgetCommands=()=>{waiting=null}
