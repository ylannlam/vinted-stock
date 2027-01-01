// Memory only: a display snapshot, always revalidated by the page. Going back to a page shows its last content
// at once while the fresh one is read; it is forgotten after half an hour, on sign-out and on reload.
export const VIEW_LIFETIME=30*60000
const VIEWS_PER_OWNER=40
let owners=new WeakMap(),epoch=0,scope=''
const listeners=new Set()
// Prévenu à chaque nouvelle copie ; renvoie de quoi se désabonner.
export function onViewWrite(heard){listeners.add(heard);return ()=>{listeners.delete(heard)}}
export function viewCacheEpoch(){return epoch}
// Dernière écriture faite depuis cette page (SKU, emballage, association…) : les tableaux la relisent au lieu de servir leur copie.
let writeAt=0
export function noteWrite(now=Date.now()){writeAt=now}
export function lastWriteAt(){return writeAt}
// Robes arrivées, relues au plus toutes les 5 minutes dans Ventes, sauf si une pièce vient d'être reçue, affectée ou renvoyée ici.
let parcelAt=0
export function noteParcel(now=Date.now()){parcelAt=now}
export const arrivalsFresh=(readAt,now=Date.now())=>now-readAt<300000&&readAt>parcelAt
export function clearViewCache(){owners=new WeakMap();epoch++}
// Copie gardée d'une visite à l'autre (rechargement, réouverture sur le téléphone) : l'écran s'affiche tout de suite avec
// ses derniers chiffres pendant que les nouveaux sont lus. Petites réponses seulement ; ignorée après 12 h ou pour un
// autre utilisateur, effacée à la déconnexion.
const KEPT='sv-vue:'
export const KEPT_LIFETIME=12*3600000,KEPT_MAX=60000
const box=()=>{try{return globalThis.localStorage||null}catch{return null}}
export function keepView(name,value,now=Date.now(),store=box()){
  if(!scope||!store)return
  try{
    const text=JSON.stringify({scope,at:now,value})
    if(text.length<=KEPT_MAX)store.setItem(KEPT+name,text);else store.removeItem(KEPT+name)
  }catch{}
}
export function keptView(name,now=Date.now(),store=box()){
  if(!scope||!store)return undefined
  try{
    const kept=JSON.parse(store.getItem(KEPT+name)||'null')
    if(kept&&kept.scope===scope&&now-kept.at>=0&&now-kept.at<KEPT_LIFETIME)return kept.value
    if(kept)store.removeItem(KEPT+name)
  }catch{}
  return undefined
}
export function forgetKeptViews(store=box()){
  try{for(let i=(store?.length||0)-1;i>=0;i--){const key=store.key(i);if(key?.startsWith(KEPT))store.removeItem(key)}}catch{}
}
export function setViewCacheScope(next){if(next!==scope){scope=next;clearViewCache()}}
export function readViewCache(owner,key,now=Date.now()) {
  const entry=owners.get(owner)?.get(key)
  return entry&&now-entry.at<VIEW_LIFETIME?entry.value:undefined
}
export function writeViewCache(owner,key,value,version,now=Date.now()) {
  if(version!==epoch)return
  let entries=owners.get(owner)
  if(!entries){entries=new Map();owners.set(owner,entries)}
  entries.delete(key);entries.set(key,{value,at:now})
  for(const heard of listeners)heard(owner,key)
  if(entries.size>VIEWS_PER_OWNER)entries.delete(entries.keys().next().value)
}
