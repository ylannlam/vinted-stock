import {joinFrom,noteJoin} from './db-meter.js'

// Une même lecture lourde demandée par plusieurs appels arrivés en même temps (l'accueil, le compteur du menu, les colis)
// n'est faite qu'une fois : le tableau des boutiques pèse environ 2,5 Mo par la connexion de la maison, et trois lectures
// en parallèle se ralentissaient l'une l'autre.
// Règle : un appel ne réutilise qu'une lecture COMMENCÉE APRÈS SON ARRIVÉE au serveur. Elle est donc au moins aussi
// fraîche que celle qu'il aurait faite lui-même — y compris juste après un enregistrement, puisque le site ne redemande
// les listes qu'une fois la réponse de l'enregistrement reçue. Un appel qui enregistre (autre que GET) ne réutilise rien.
// Le résultat est partagé tel quel : celui qui le reçoit ne doit pas le modifier.
const flights=new Map(),keep=10000
export function sharedRead(name,read,{now=Date.now(),arrived=joinFrom()}={}){
  const flight=flights.get(name)
  if(flight&&flight.started>=arrived&&now-flight.started<keep){noteJoin();return flight.result}
  const entry={started:now}
  entry.result=Promise.resolve().then(read)
  flights.set(name,entry)
  const drop=()=>{if(flights.get(name)===entry)flights.delete(name)}
  // Une lecture ratée n'est pas gardée ; une lecture réussie l'est dix secondes au plus.
  entry.result.then(()=>{setTimeout(drop,keep).unref?.()},drop)
  return entry.result
}
export const forgetSharedReads=()=>flights.clear()
