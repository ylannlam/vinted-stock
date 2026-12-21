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
export function clearViewCache(){owners=new WeakMap();epoch++}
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
