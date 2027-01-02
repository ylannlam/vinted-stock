import {useEffect,useState,useSyncExternalStore} from 'react'
import {catalogRequest} from '../lib/api'
import {museCost,museImages,museRoom,rivalEngine,rivalEngines,rivalPhotoCount,saveRivalEngine,watchRivalEngine} from '../lib/rivalPost'

// Qui crée les photos des annonces des Concurrents : ChatGPT ou Muse. Le même choix partout dans l'onglet.
export const dollars=n=>Number(n||0).toLocaleString('fr-FR',{minimumFractionDigits:2,maximumFractionDigits:2})+' $'
const plural=(n,one,many)=>n+' '+(n>1?many:one)

// photos : l'extension ChatGPT de ce navigateur. again : relit le crédit Muse quand il change.
// able : les photos peuvent partir maintenant. problem : sinon, pourquoi.
export function usePhotoEngine(photos,again=''){
  const engine=useSyncExternalStore(watchRivalEngine,rivalEngine),muse=engine==='muse'
  const [status,setStatus]=useState(null),[error,setError]=useState('')
  useEffect(()=>{
    if(!muse)return
    let live=true
    catalogRequest('GET',undefined,'?view=muse-status').then(s=>{if(live){setStatus(s);setError('')}}).catch(e=>{if(live){setStatus(null);setError(e.message||'Muse est indisponible. Réessaie.')}})
    return ()=>{live=false}
  },[muse,again])
  const room=museRoom(status)
  const problem=!muse?'':error||(!status?'':!status.ready?status.error||'Muse n’est pas branché sur ce site.':room<1?'Muse : le plafond du jour ou le crédit est épuisé. Passe à ChatGPT, ou attends demain.':'')
  return {engine,muse,name:rivalEngines[engine],status,room,images:museImages(status),problem,able:muse?room>0&&!problem:!!photos.usable}
}

// Les deux boutons, et ce que le choix coûte pour ce nombre d'images (une annonce en demande de 1 à 3, comme l'annonce vendue).
// Sans images : le coût d'une annonce, au plus.
export function EngineChoice({shoot,images:wanted=0,disabled=false}){
  const {engine,muse,status}=shoot,images=wanted?plural(wanted,'image','images'):'1 à '+rivalPhotoCount+' images par annonce'
  return <div className="pe" role="group" aria-label="Photos créées par">
    <span>Photos créées par</span>
    {Object.entries(rivalEngines).map(([key,name])=><button key={key} type="button" aria-pressed={engine===key} disabled={disabled} onClick={()=>saveRivalEngine(key)}>{name}</button>)}
    <small>{!muse?'Compris dans ton abonnement ChatGPT : '+images+', '+(wanted===1?'prise':'prises')+' sur ton quota.'
      :'Payant : '+images+', soit '+(wanted?'':'au plus ')+dollars(museCost(wanted||rivalPhotoCount,status))+'.'+(status?.ready?' Il te reste '+dollars(Math.max(0,Math.min(status.cap-status.spent,status.balance)))+' aujourd’hui.':'')}</small>
  </div>
}
