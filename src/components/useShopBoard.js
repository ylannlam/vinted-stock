import {useCallback,useEffect,useRef,useState} from 'react'
import {query} from '../lib/scalency'
import {readViewCache,viewCacheEpoch,writeViewCache} from '../lib/viewCache'

const sources=['ventes','annulations','articles','retraits','publications','references']
export default function useShopBoard(salesOnly=false){
  const interval=salesOnly?60000:180000
  const [board,setBoard]=useState(()=>readViewCache(query,'shop-board')||null),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const generation=useRef(0),working=useRef(false)
  const refresh=useCallback(async(force=false)=>{
    if(working.current)return
    // Retour sur l'onglet ou sur l'écran dans la minute : le tableau en mémoire est encore frais, aucune relecture.
    if(!force){
      const cached=readViewCache(query,'shop-board'),age=cached?Date.now()-Date.parse(salesOnly?cached.salesCheckedAt:cached.checkedAt):NaN
      if(age>=0&&age<interval){setBoard(old=>old||cached);return}
    }
    working.current=true
    const ticket=generation.current,epoch=viewCacheEpoch(),live=()=>generation.current===ticket&&epoch===viewCacheEpoch()
    let loaded=false
    setBusy(true);setError('')
    const read=async()=>{const value=await query('shop-board');if(live()){writeViewCache(query,'shop-board',value,epoch);setBoard(value);loaded=true}return value}
    try{
      const current=await read()
      if(!live())return
      const age=Date.now()-Date.parse(salesOnly?current.salesCheckedAt:current.checkedAt)
      if(!force&&age>=0&&age<interval)return
      let refreshed=false
      for(const source of salesOnly?['ventes','annulations','references']:sources){
        let cursor=''
        const seen=new Set()
        do{
          const page=await query('shop-refresh',{source,cursor,force:force?'1':'0'})
          if(!live())return
          if(!page.skipped)refreshed=true
          cursor=page.next
          if(cursor&&seen.has(cursor))throw Error('Page de synchronisation répétée.')
          if(source==='annulations'&&!cursor&&refreshed){await read();refreshed=false}
          seen.add(cursor)
        }while(cursor)
      }
      if(refreshed)await read()
    }catch(e){if(live())setError((loaded?'Dernières données disponibles. ':'')+(e.message||'Lecture interrompue.'))}
    finally{if(generation.current===ticket){working.current=false;setBusy(false)}}
  },[salesOnly,interval])
  const reread=useCallback(async()=>{
    const ticket=generation.current,epoch=viewCacheEpoch(),next=await query('shop-board')
    if(generation.current===ticket&&epoch===viewCacheEpoch()){writeViewCache(query,'shop-board',next,epoch);setBoard(next)}
  },[])
  useEffect(()=>{
    generation.current++
    refresh()
    const tick=()=>{if(document.visibilityState==='visible')refresh()}
    const timer=setInterval(tick,interval)
    window.addEventListener('focus',tick)
    document.addEventListener('visibilitychange',tick)
    return ()=>{generation.current++;working.current=false;window.removeEventListener('focus',tick);clearInterval(timer);document.removeEventListener('visibilitychange',tick)}
  },[refresh,interval])
  return {board,busy,error,refresh,reread}
}
