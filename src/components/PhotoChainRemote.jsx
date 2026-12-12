import {useEffect,useState} from 'react'
import {catalogRequest} from '../lib/api'

const time=at=>at?new Date(at).toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/Paris'}):'—'
const ago=at=>{if(!at)return '';const m=Math.round((Date.now()-Date.parse(at))/60000);return m<1?'à l’instant':m<60?'il y a '+m+' min':'il y a '+Math.floor(m/60)+' h '+String(m%60).padStart(2,'0')}

// Phone (or any page without the extension): follow the PC generation and restart it from here.
export default function PhotoChainRemote(){
  const [info,setInfo]=useState(null),[sent,setSent]=useState(''),[error,setError]=useState('')
  useEffect(()=>{
    let current=true,timer,reading=false
    // One reading at a time: coming back to the page during a reading must not start a second chain of timers.
    const load=()=>{if(reading)return;reading=true;clearTimeout(timer)
      catalogRequest('GET',undefined,'?view=photo-chain').then(r=>{if(current){setInfo(r);setError('')}})
      .catch(e=>{if(current)setError(e.message)}).finally(()=>{reading=false;if(current)timer=setTimeout(tick,30000)})}
    // Hidden page: no reading until it is shown again.
    const tick=()=>{if(document.visibilityState==='visible')load();else timer=setTimeout(tick,30000)}
    const shown=()=>{if(document.visibilityState==='visible'){clearTimeout(timer);load()}}
    load();document.addEventListener('visibilitychange',shown)
    return ()=>{current=false;clearTimeout(timer);document.removeEventListener('visibilitychange',shown)}
  },[])
  async function restart(){
    if(!window.confirm('Recharger la page Stock Vinted ouverte sur le PC pour relancer la génération ?'))return
    try{const r=await catalogRequest('POST',{action:'photo-chain-restart'});setSent(r.restart_at);setError('')
      setTimeout(()=>catalogRequest('GET',undefined,'?view=photo-chain').then(setInfo).catch(()=>{}),25000)}
    catch(e){setError(e.message)}
  }
  const seen=info?.active
  const done=sent&&info?.restart_at===sent&&info?.restart_ack
  // Page active, robes en attente, mais plus aucun dépôt depuis 30 min : la chaîne est bloquée (le 11/12/2026,
  // ChatGPT avait changé sa page et l'extension attendait sans fin, sans aucun signal sur le téléphone).
  // Les 30 min partent du dernier dépôt ou de la prise en main de la page, le plus récent des deux : pas d'alerte
  // au premier lancement du matin sous prétexte que le dernier dépôt date de la veille.
  const idleFrom=info?.active_since?Math.max(Date.parse(info.active_since),Date.parse(info.last_deposit||0)||0):0
  const stuck=seen&&info.waiting>0&&idleFrom>0&&Date.now()-idleFrom>30*60000
  return <div className="sh-chain-remote" role="status">
    <strong>Génération sur le PC</strong>
    {info&&<p>{seen?'Page du PC active':'Aucune page du PC ne génère en ce moment'} · dernière robe déposée à {time(info.last_deposit)} ({ago(info.last_deposit)})
      {info.waiting!=null&&' · '+info.waiting+' robe'+(info.waiting>1?'s':'')+' en attente'}</p>}
    {stuck&&<p role="alert"><strong>Génération bloquée :</strong> aucune robe déposée depuis 30 min alors que {info.waiting} attend{info.waiting>1?'ent':''}. Essaie « Relancer ». Si rien ne bouge, mets à jour l’extension photo sur le PC (ChatGPT change parfois sa page).</p>}
    <button type="button" className="sh-primary" onClick={restart}>Relancer la génération sur le PC</button>
    {sent&&<p>{done?'Le PC a repris la main.':seen?'Demande envoyée : le PC se recharge sous 30 secondes et reprend la génération en 2 minutes environ.':'Demande envoyée, mais aucune page du PC ne génère : ouvre Stock Vinted sur le PC (À préparer, génération automatique cochée).'}</p>}
    {!seen&&info&&<p className="sh-muted">Il faut Stock Vinted ouvert sur le PC avec l’extension, et ChatGPT connecté.</p>}
    {error&&<p role="alert">{error}</p>}
  </div>
}
