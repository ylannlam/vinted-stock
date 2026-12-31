// Onglet Outils : les robots (un par PC), ce que chacun fait tourner, et le résultat du bouton « Relancer ».
import {clothesRobotName,collectorOnline,isClothesRobot} from './collector.js'

export const robotName='Robot Windows SHEIN'
export const isRobot=device=>isClothesRobot(device)||device?.name===robotName||!!device?.name?.startsWith(robotName+' · ')
// Ce qu'un robot fait tourner : nom envoyé au site, nom affiché. Un robot réservé aux vêtements n'a que sa fenêtre Vinted et
// son téléphone.
const names={shein:'SHEIN',vinted:'Vinted articles',clothes:'Vinted vêtements',temu:'Temu',phone:'Téléphone'}
export const robotParts=device=>(isClothesRobot(device)?[['vinted',names.clothes],['phone',names.phone]]:Object.entries(names)).map(([tool,label])=>({tool,label}))
// Les robots à montrer : ceux qui tournent. Aucun ne tourne : seulement le dernier vu. Un vieux PC encore associé n'apparaît
// pas ici ; il reste dans « Installer ou retirer un PC ».
export function shownRobots(devices,now=Date.now()){
  const robots=(devices||[]).filter(isRobot),on=robots.filter(d=>d.enabled&&collectorOnline(d,now)),seen=d=>Date.parse(d.last_seen_at)||0
  return on.length?on:[...robots].sort((x,y)=>seen(y)-seen(x)).slice(0,1)
}
const needs={login_required:'Reconnecte-toi à SHEIN dans la fenêtre du robot.',human_check:'SHEIN demande une vérification dans la fenêtre du robot.',refused:'SHEIN refuse les pages pour l’instant : le robot fait une pause.'}
// Une fiche par robot : son nom, s'il tourne, sa version, et ce qu'il attend de toi.
export function robotCard(device,release,now=Date.now()){
  const clothes=isClothesRobot(device),base=clothes?clothesRobotName:robotName,report=device.robot||null
  const online=!!device.enabled&&collectorOnline(device,now),need=online?needs[report?.needs]||'':''
  return {id:device.id,name:device.name.slice(base.length+3)||(clothes?'Robot des vêtements':'Robot Windows'),
    online,paused:!device.enabled,need,state:!device.enabled?{tone:'off',label:'En pause'}:need?{tone:'wait',label:'Attend'}:online?{tone:'on',label:'En marche'}:{tone:'off',label:'Éteint'},
    version:report?.version||'',update:!!report?.version&&!!release&&report.version!==release,seen:device.last_seen_at||report?.seen_at||''}
}
// Où en est une relance : rien demandé, envoyée, prise par le robot, ou jamais reçue (robot éteint).
export function restartLine(restart,time){
  if(!restart?.asked)return ''
  if(restart.done)return 'Relancé à '+time(restart.done)
  return restart.waiting?'Relance en cours…':'Pas relancé : le robot était éteint.'
}
// L'état d'une partie, à côté de son nom : en marche, à l'arrêt, ou en pause avec la raison. SHEIN vit avec le robot entier ;
// les autres viennent du site (parts), qui sait si chacune le rappelle à l'heure dite.
const pauses={vinted:'Vinted bloque',clothes:'Vinted bloque',temu:'Temu bloque',phone:'applis bloquées'}
const asks={login:'connecte-toi à Temu',check:'Temu demande une vérification',human_check:'Temu demande une vérification'}
export function partState(device,tool,time,now=Date.now()){
  const off={tone:'off',label:'À l’arrêt'},on={tone:'on',label:'En marche'},card=robotCard(device,'',now)
  if(!card.online)return off
  if(tool==='shein')return card.need?{tone:'wait',label:'En pause'}:on
  const part=device.parts?.[tool]
  if(!part)return {tone:'idle',label:'Vérification…'}
  if(part.state==='wait')return {tone:'wait',label:'En pause : '+(asks[part.why]||asks.check)}
  if(part.state==='pause')return {tone:'wait',label:'En pause : '+(tool==='temu'&&asks[part.why]||pauses[tool]+', reprise à '+time(part.until))}
  return part.state==='on'?on:off
}
export const restartPending=device=>Object.values(device?.restarts||{}).some(r=>r?.waiting)
// Le bouton : sans robot allumé, la relance ne peut pas arriver.
export const canRestart=card=>card.online&&!card.paused
