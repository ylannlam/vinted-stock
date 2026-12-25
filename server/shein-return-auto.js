import {AppError} from './dotb.js'
import {autoKey,readAuto,readSheinReturns} from './shein-returns.js'
import {createLot} from './shein-return-lots.js'
import {readPurchaseMatches} from './shein-sales.js'
import {defaultReason} from '../src/lib/returnLots.js'

// Retour automatique. Garde-fous, dans l'ordre : réglage allumé par l'utilisateur ; les ventes sont lisibles et toutes ont un SKU ;
// aucune vente, même incertaine, ne correspond à la robe ; un seul lot par jour ; aucun lot en cours. Par défaut le robot prépare
// et s'arrête avant l'envoi : il n'envoie seul que si ce choix a été fait à part et qu'un premier retour a déjà abouti, et même
// alors sans jamais accepter de frais (il s'arrête et demande). Voir autoPlan pour le choix des robes.
const check=r=>{if(r.error)throw r.error;return r.data}
const itemId=/^G[A-Z0-9]{7,39}:[a-f0-9]{64}$/
const dayKey=day=>autoKey+'-day:'+day
async function save(db,value){check(await db.from('scalency_settings').upsert({id:autoKey,value},{onConflict:'id'}));return value}
export async function setAuto(db,body,user,now=Date.now()){
  const old=await readAuto(db),next={...old,at:new Date(now).toISOString(),by:user?.id||null}
  for(const name of ['enabled','send'])if(body[name]!=null){if(typeof body[name]!=='boolean')throw new AppError('Réglage invalide.');next[name]=body[name]}
  if(body.skip!=null){
    if(!Array.isArray(body.skip)||body.skip.length>200||!body.skip.every(id=>itemId.test(id)))throw new AppError('Liste de robes invalide.')
    // « Pas ce colis » ajoute ; une liste vide remet tout dans le retour automatique.
    next.skip=body.skip.length?[...new Set([...(old.skip||[]),...body.skip])].slice(-200):[]
  }
  return save(db,next)
}
// Appelé au passage du robot. Toute lecture qui échoue arrête l'envoi : rien ne part sur une information incomplète.
export async function runAutoReturn(db,user,{now=Date.now(),matches=readPurchaseMatches,read=readSheinReturns}={}){
  const settings=await readAuto(db)
  if(!settings.enabled)return {state:'off'}
  const data=await read(db,undefined,{matches:await matches(db,user)})
  const plan=data.auto
  if(plan?.state!=='due')return plan||{state:'off'}
  // Un seul envoi par jour, même si deux passages du robot arrivent ensemble : la ligne du jour ne se crée qu'une fois.
  const mark=await db.from('scalency_settings').insert({id:dayKey(data.today),value:{at:new Date(now).toISOString()}})
  if(mark.error){if(mark.error.code==='23505')return {...plan,state:'planned'};throw mark.error}
  try{
    const lot=await createLot(db,{mode:plan.mode==='submit'?'submit':'check',items:plan.ids.map(id=>({id,...defaultReason}))},null,{readRows:async()=>data,now,auto:true})
    await save(db,{...settings,last_day:data.today,last_lot:lot.id}).catch(()=>{})
    return {state:'sent',mode:lot.mode,lot:lot.id,units:plan.units,value:plan.value}
  }catch(error){
    // Rien n'est parti : la marque du jour est retirée pour un nouvel essai au prochain passage.
    await db.from('scalency_settings').delete().eq('id',dayKey(data.today)).then(()=>{},()=>{})
    throw error
  }
}
// Les retours avec les ventes en face : sans les ventes, la lecture le dit (sales_unavailable) et rien ne part.
export const returnRowsFor=(db,user)=>async()=>readSheinReturns(db,undefined,{matches:await readPurchaseMatches(db,user).catch(error=>{console.warn('shein_sales_match_failed',{code:error.code||'unknown'});return null})})
// Au plus une vérification par demi-heure : le robot passe toutes les cinq minutes. L'heure du dernier calcul est gardée en base,
// car la mémoire d'un serveur repart de zéro à chaque démarrage à froid et le calcul relit ventes, commandes et suivis.
const tickKey=autoKey+'-tick',pause=30*60000
let nextRun=0
export async function autoReturnTick(db,user,now=Date.now(),run=runAutoReturn){
  if(now<nextRun)return null
  nextRun=now+pause
  try{
    if(!(await readAuto(db)).enabled)return null
    const last=Date.parse(check(await db.from('scalency_settings').select('value').eq('id',tickKey).maybeSingle())?.value?.at||0)
    if(now-last<pause){nextRun=last+pause;return null}
    check(await db.from('scalency_settings').upsert({id:tickKey,value:{at:new Date(now).toISOString()}},{onConflict:'id'}))
    return await run(db,user,{now})
  }catch(error){console.warn('shein_auto_return_failed',{code:error.code||error.status||'unknown'});return null}
}
export const resetAutoTick=()=>{nextRun=0}
