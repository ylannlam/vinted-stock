// Répartition du matin des Concurrents : tant que le site est ouvert dans le navigateur où l'extension photo est installée,
// il regarde toutes les 5 minutes si la liste du jour reste à lancer (rivalLaunch.js), quelle que soit la page affichée.
import {watchRivalPhotos} from './rivalPhotos'
import {autoDue,runAuto} from './rivalLaunch'

let started=false
export function startRivalAuto({first=20000,every=5*60000}={}){
  if(started||typeof window==='undefined')return
  started=true
  let usable=false,busy=false
  watchRivalPhotos(state=>{usable=state.usable})
  const tick=async()=>{
    if(busy)return
    busy=true
    try{
      for(const kind of ['articles','clothes']){
        if(!autoDue(kind))continue
        const run=()=>runAuto(kind,{usable})
        // Deux onglets du site ouverts : un seul lance la liste.
        const done=navigator.locks?await navigator.locks.request('stock-vinted-rival-auto',{ifAvailable:true},lock=>lock?run():null):await run()
        if(done)window.dispatchEvent(new CustomEvent('stock-vinted:rival-auto',{detail:{kind}}))
      }
    }catch{/* nouvel essai au prochain passage */}finally{busy=false}
  }
  // unref : sous Node (tests), ces minuteries ne retiennent pas le programme ; dans un navigateur, la méthode n'existe pas.
  for(const timer of [setTimeout(tick,first),setInterval(tick,every)])timer?.unref?.()
}
