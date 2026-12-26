import {remoteId,ScalencyError} from './scalency-api.js'
import {readAccountHealth,retiredPrefix} from './scalency-account-health.js'
import {resetUnfinished} from './reset-unfinished.js'

const checked=r=>{if(r.error)throw r.error;return r.data}
// « Retirer de partout » : un compte banni quitte d'un clic toutes les listes du site (comptes neufs, répartition,
// préparation, alertes). Rien n'est effacé chez Scalency ni sur Vinted : ses ventes, ses colis, ses annonces déjà
// parties et sa fiche de l'onglet Comptes restent. Seules ses robes encore en attente de préparation sortent de la
// file, puisque plus aucun écran ne les montrerait. « Remettre » annule le retrait.
export async function retireAccount(db,user,{account,retired=true}={},{read=readAccountHealth,clear=resetUnfinished}={}){
  const id=remoteId(account)
  if(typeof retired!=='boolean')throw new ScalencyError('Choisis « retirer » ou « remettre ».')
  const health=await read(db),away=(health.retired||[]).find(a=>a.id===id)
  if(!retired){
    if(!away)throw new ScalencyError('Ce compte n’est pas retiré.',404)
    checked(await db.from('scalency_settings').delete().eq('id',retiredPrefix+id))
    return {account:id,login:away.login||id,retired:false}
  }
  if(away)return {account:id,login:away.login||id,retired:true,removed:0}
  const found=health.accounts.find(a=>a.id===id)
  if(!found)throw new ScalencyError('Compte introuvable dans Scalency.',404)
  // Jamais un compte qui marche, ni un compte « à vérifier » : seulement un bannissement établi.
  if(found.block?.kind!=='banned')throw new ScalencyError((found.login||id)+' n’est pas banni : seul un compte banni peut être retiré de partout.',409)
  const {removedTasks}=await clear(db,user,{accounts:[id]})
  checked(await db.from('scalency_settings').upsert({id:retiredPrefix+id,value:{at:new Date().toISOString(),login:found.login||id}},{onConflict:'id'}))
  return {account:id,login:found.login||id,retired:true,removed:removedTasks||0}
}
