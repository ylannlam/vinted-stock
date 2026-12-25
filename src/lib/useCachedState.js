import {useState,useEffect,useRef,useCallback} from 'react'
import {readViewCache,writeViewCache,viewCacheEpoch,keepView,keptView} from './viewCache'

// `keep` : nom sous lequel cette valeur est aussi gardée d'une visite à l'autre (voir keepView). À ne donner que pour
// la clé exacte qu'il désigne : la copie gardée sert de départ quand la mémoire de page est vide.
export function useCachedState(owner,key,initial,keep) {
  const fallback=useRef(initial),version=useRef(viewCacheEpoch()),kept=useRef(null)
  if(keep&&kept.current?.name!==keep)kept.current={name:keep,value:keptView(keep)}
  const start=()=>readViewCache(owner,key)??(keep?kept.current.value:undefined)??fallback.current
  const [snapshot,setSnapshot]=useState(()=>({owner,key,value:start(),fresh:false}))
  const value=snapshot.owner===owner&&snapshot.key===key?snapshot.value:start()
  const setValue=useCallback(update=>setSnapshot(previous=>{
    const before=previous.owner===owner&&previous.key===key?previous.value:readViewCache(owner,key)??fallback.current
    return {owner,key,keep,value:typeof update==='function'?update(before):update,fresh:true}
  }),[owner,key,keep])
  useEffect(()=>{
    if(!snapshot.fresh)return
    writeViewCache(snapshot.owner,snapshot.key,snapshot.value,version.current)
    if(snapshot.keep&&version.current===viewCacheEpoch())keepView(snapshot.keep,snapshot.value)
  },[snapshot])
  return [value,setValue]
}
