import {useCallback,useEffect,useRef,useState} from 'react'
import {query} from '../lib/scalency'
import {lastWriteAt,readViewCache,viewCacheEpoch,writeViewCache} from '../lib/viewCache'

// « masquees » : la liste des annonces masquées par Vinted (une demande, au plus toutes les 15 minutes côté serveur).
const sources=['ventes','annulations','articles','retraits','publications','references','masquees']
// Le tableau complet coûte une vingtaine de lectures en base : il n’est relu que si la synchronisation a vu
// un changement, si un autre poste vient de synchroniser, ou au plus tard toutes les 10 minutes.
let boardReadAt=0,readAsked=0,readShown=0
export default function useShopBoard(salesOnly=false){
  const interval=salesOnly?120000:180000
  const [board,setBoard]=useState(()=>readViewCache(query,'shop-board')||null),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const generation=useRef(0),working=useRef(false),latest=useRef(board),again=useRef(false),self=useRef(null),mounted=useRef(false)
  latest.current=board
  const refresh=useCallback(async(force=false)=>{
    // « Actualiser » ou une impression terminée pendant un passage : la demande est rejouée à la fin, jamais perdue.
    if(!mounted.current)return
    if(working.current){if(force)again.current=true;return}
    const stampOf=value=>Date.parse(salesOnly?value?.salesCheckedAt:value?.checkedAt)
    // Le cache de page expire après une minute : le tableau affiché sert alors de base.
    const cached=readViewCache(query,'shop-board')||latest.current||undefined
    // Retour sur l'onglet ou sur l'écran pendant que le tableau en mémoire est encore frais : aucune relecture.
    // Une écriture faite ici depuis la dernière lecture (SKU, emballage…) : le tableau est relu, comme sur « Actualiser ».
    const dirty=lastWriteAt()>boardReadAt
    if(!force&&!dirty){
      const age=cached?Date.now()-stampOf(cached):NaN
      if(age>=0&&age<interval){setBoard(cached);return}
    }
    working.current=true
    const ticket=generation.current,epoch=viewCacheEpoch(),live=()=>generation.current===ticket&&epoch===viewCacheEpoch()
    let loaded=false,imported=false,fresh=false
    setBusy(true);setError('')
    // Une réponse plus ancienne qu’un tableau déjà affiché (relecture après une action) est écartée.
    const read=async()=>{const asked=Date.now(),turn=++readAsked,value=await query('shop-board');if(live()&&turn>readShown){readShown=turn;writeViewCache(query,'shop-board',value,epoch);setBoard(value);loaded=true;fresh=true;boardReadAt=Math.max(boardReadAt,asked)}return value}
    try{
      let current=cached
      if(current)setBoard(old=>old||current)
      else{
        current=await read()
        if(!live())return
        const age=Date.now()-stampOf(current)
        if(!force&&!dirty&&age>=0&&age<interval)return
      }
      // Le tableau déjà affiché sert de base : il est relu une fois par passage, dès que ventes et annulations sont lues
      // (les références sont longues à lire), puis une seconde fois seulement si la suite a changé quelque chose.
      let changed=false
      for(const source of salesOnly?['ventes','annulations','references']:sources){
        let cursor=''
        const seen=new Set()
        do{
          const ask=()=>query('shop-refresh',{source,cursor,force:force?'1':'0'})
          // Limite Scalency (60 demandes par minute) : la même page est redemandée après la pause annoncée,
          // au lieu d'abandonner la lecture en route.
          const page=await ask().catch(async e=>{
            if(!(e.retryAfterSeconds>0&&e.retryAfterSeconds<=60)||!live())throw e
            await new Promise(resolve=>setTimeout(resolve,e.retryAfterSeconds*1000))
            if(!live())throw e
            return ask()
          })
          if(!live())return
          // Sans résumé (articles, retraits, publications), une page lue compte comme un changement.
          if(!page.skipped&&(!page.summary||page.summary.changed>0||page.summary.added>0))changed=true
          if(!page.skipped)imported=true
          cursor=page.next
          if(cursor&&seen.has(cursor))throw Error('Page de synchronisation répétée.')
          // Lecture due à chaque passage : un autre poste a pu emballer, imprimer ou saisir un SKU sans que Scalency change.
          if(source==='annulations'&&!cursor&&(imported||!fresh)){await read();changed=false}
          seen.add(cursor)
        }while(cursor)
      }
      if(changed||!fresh)await read()
    }catch(e){
      // Une partie des ventes a été importée avant l’erreur : on l’affiche quand même.
      if(live()&&imported)await read().catch(()=>{})
      if(live())setError((loaded||cached?'Dernières données disponibles. ':'')+(e.message||'Lecture interrompue.'))
    }
    finally{if(generation.current===ticket){working.current=false;setBusy(false);if(again.current){again.current=false;self.current?.(true)}}}
  },[salesOnly,interval])
  self.current=refresh
  const reread=useCallback(async()=>{
    const ticket=generation.current,epoch=viewCacheEpoch(),asked=Date.now(),turn=++readAsked,next=await query('shop-board')
    if(generation.current===ticket&&epoch===viewCacheEpoch()&&turn>readShown){readShown=turn;writeViewCache(query,'shop-board',next,epoch);setBoard(next);boardReadAt=Math.max(boardReadAt,asked)}
  },[])
  useEffect(()=>{
    generation.current++
    mounted.current=true
    refresh()
    const tick=()=>{if(document.visibilityState==='visible')refresh()}
    const timer=setInterval(tick,interval)
    window.addEventListener('focus',tick)
    document.addEventListener('visibilitychange',tick)
    return ()=>{generation.current++;mounted.current=false;working.current=false;again.current=false;window.removeEventListener('focus',tick);clearInterval(timer);document.removeEventListener('visibilitychange',tick)}
  },[refresh,interval])
  return {board,busy,error,refresh,reread}
}
