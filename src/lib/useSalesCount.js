import {useEffect,useState} from 'react'
import {query} from './scalency'
import {deadlineInfo,packStage} from './packing'
import {saleBucket} from './shopView'
import {onViewWrite,readViewCache} from './viewCache'

export function salesToPack(board){
  if(!board?.sales)return null
  const rows=board.sales.filter(r=>saleBucket(r)==='dispatch'&&packStage(r,!!(r.packed||r.localPacked))==='pack')
  // Un colis fermé mais pas déposé, ou sans bordereau, peut aussi être en retard : le menu passe au rouge pour lui aussi.
  const late=board.sales.filter(r=>saleBucket(r)==='dispatch'&&deadlineInfo(r.deadline).tone==='late').length
  return {n:rows.length,hot:late>0,title:'À emballer'+(late?' · '+late+' en retard':'')}
}
// Nombre de ventes à emballer affiché dans le menu : lu dans le tableau déjà en mémoire, jamais demandé au serveur.
export default function useSalesCount(){
  const [,again]=useState(0)
  useEffect(()=>onViewWrite((owner,key)=>{if(owner===query&&key==='shop-board')again(n=>n+1)}),[])
  return salesToPack(readViewCache(query,'shop-board'))
}
