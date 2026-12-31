// Onglet Outils : les robots (un par PC), ce que chacun fait tourner, et le résultat du bouton « Relancer ».
import {clothesRobotName,collectorOnline,isClothesRobot} from './collector.js'

export const robotName='Robot Windows SHEIN'
export const isRobot=device=>isClothesRobot(device)||device?.name===robotName||!!device?.name?.startsWith(robotName+' · ')
// Ce qu'un robot fait tourner : [nom envoyé au site, nom affiché, ce que ça fait]. Le robot des vêtements (VPS) n'a que sa
// fenêtre Vinted et son téléphone.
const parts={
  shein:['SHEIN','Fiches, commandes, panier et retours'],
  vinted:['Vinted · articles','Ventes des concurrents, objets'],
  clothes:['Vinted · vêtements','Ventes des concurrents, vêtements'],
  temu:['Temu','Recherche des produits et suivi de tes commandes'],
  phone:['Téléphone Android','Recherche par photo sur Temu et SHEIN'],
}
export const robotParts=device=>(isClothesRobot(device)?[['vinted',...parts.clothes],['phone',...parts.phone]]:Object.entries(parts).map(([key,text])=>[key,...text]))
  .map(([tool,label,does])=>({tool,label,does}))
const needs={login_required:'Reconnecte-toi à SHEIN dans la fenêtre du robot.',human_check:'SHEIN demande une vérification dans la fenêtre du robot.',refused:'SHEIN refuse les pages pour l’instant : le robot fait une pause.'}
// Une fiche par robot : son nom, s'il tourne, sa version, et ce qu'il attend de toi.
export function robotCard(device,release,now=Date.now()){
  const clothes=isClothesRobot(device),base=clothes?clothesRobotName:robotName,report=device.robot||null
  const online=!!device.enabled&&collectorOnline(device,now),need=online?needs[report?.needs]||'':''
  return {id:device.id,name:device.name.slice(base.length+3)||(clothes?'Robot des vêtements':'Robot Windows'),kind:clothes?'Vêtements des concurrents':'SHEIN, articles des concurrents, Temu',
    online,paused:!device.enabled,need,state:!device.enabled?{tone:'off',label:'En pause'}:need?{tone:'wait',label:'Attend'}:online?{tone:'on',label:'En marche'}:{tone:'off',label:'Éteint'},
    version:report?.version||'',update:!!report?.version&&!!release&&report.version!==release,seen:device.last_seen_at||report?.seen_at||''}
}
// Où en est une relance : rien demandé, envoyée, prise par le robot, ou jamais reçue (robot éteint).
export function restartLine(restart,time){
  if(!restart?.asked)return ''
  if(restart.done)return 'Relancé à '+time(restart.done)+'.'
  if(restart.waiting)return 'Relance envoyée à '+time(restart.asked)+' : le robot la prend…'
  return 'Relance de '+time(restart.asked)+' non reçue : le robot était éteint.'
}
export const restartPending=device=>Object.values(device?.restarts||{}).some(r=>r?.waiting)
// Le bouton : sans robot allumé, la relance ne peut pas arriver.
export const canRestart=card=>card.online&&!card.paused
