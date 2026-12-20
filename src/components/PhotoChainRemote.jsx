import {useEffect,useRef,useState} from 'react'
import {catalogRequest} from '../lib/api'

const time=at=>at?new Date(at).toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/Paris'}):'—'
const ago=at=>{if(!at)return '';const m=Math.round((Date.now()-Date.parse(at))/60000);return m<1?'à l’instant':m<60?'il y a '+m+' min':'il y a '+Math.floor(m/60)+' h '+String(m%60).padStart(2,'0')}

const recent=at=>at&&Date.now()-Date.parse(at)<30*60000

// Phone (or any page without the extension): follow the PC generation, start it or restart it from here.
// No page generating on the PC: its Windows robot opens one in the browser that holds the photo extension.
export default function PhotoChainRemote({waiting=null}){
  const [info,setInfo]=useState(null),[sent,setSent]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false)
  const pending=useRef(false),reload=useRef(()=>{})
  useEffect(()=>{
    let current=true,timer,reading=false
    const next=()=>{timer=setTimeout(tick,pending.current?10000:30000)}
    // One reading at a time: coming back to the page during a reading must not start a second chain of timers.
    const load=()=>{if(reading)return;reading=true;clearTimeout(timer)
      catalogRequest('GET',undefined,'?view=photo-chain').then(r=>{if(current){setInfo(r);setError('')}})
      .catch(e=>{if(current)setError(e.message)}).finally(()=>{reading=false;if(current)next()})}
    // Hidden page: no reading until it is shown again.
    const tick=()=>{if(document.visibilityState==='visible')load();else next()}
    const shown=()=>{if(document.visibilityState==='visible'){clearTimeout(timer);load()}}
    reload.current=load
    load();document.addEventListener('visibilitychange',shown)
    return ()=>{current=false;clearTimeout(timer);document.removeEventListener('visibilitychange',shown)}
  },[])
  const seen=info?.active,left=waiting??info?.waiting
  // The request is kept on the site: closing the phone page does not lose its follow-up.
  const asked=sent||(recent(info?.restart_at)?info.restart_at:'')
  const same=!!asked&&info?.restart_at===asked
  const done=same&&!!(info.restart_ack||seen&&info.active_since&&Date.parse(info.active_since)>=Date.parse(asked))
  const opened=same&&!!info.opened_at,late=opened&&Date.now()-Date.parse(info.opened_at)>4*60000
  pending.current=!!asked&&!done||!!info?.stop_at&&!info.stop_ack&&!!recent(info.stop_at)
  async function start(){
    if(busy||!window.confirm(seen?'Recharger la page Stock Vinted ouverte sur le PC pour relancer la génération ?'
      :'Ouvrir la page de génération sur le PC et lancer les robes en attente ?'))return
    setBusy(true)
    try{const r=await catalogRequest('POST',{action:'photo-chain-restart'});setSent(r.restart_at);setError('');pending.current=true;reload.current()}
    catch(e){setError(e.message)}finally{setBusy(false)}
  }
  async function stop(){
    if(busy)return
    setBusy(true)
    try{const r=await catalogRequest('POST',{action:'photo-chain-stop'});setSent('');setInfo(old=>({...old,active:false,restart_at:null,opened_at:null,stop_at:r.stop_at,stop_ack:null}));setError('');pending.current=true;reload.current()}
    catch(e){setError(e.message)}finally{setBusy(false)}
  }
  const halted=info?.stop_at,unheard=halted&&!info.stop_ack&&recent(halted)
  // Page active, robes en attente, mais plus aucun dépôt depuis 30 min : la chaîne est bloquée (le 11/12/2026,
  // ChatGPT avait changé sa page et l'extension attendait sans fin, sans aucun signal sur le téléphone).
  // Les 30 min partent du dernier dépôt ou de la prise en main de la page, le plus récent des deux : pas d'alerte
  // au premier lancement du matin sous prétexte que le dernier dépôt date de la veille.
  const idleFrom=info?.active_since?Math.max(Date.parse(info.active_since),Date.parse(info.last_deposit||0)||0):0
  const stuck=seen&&left>0&&idleFrom>0&&Date.now()-idleFrom>30*60000
  const follow=done?'C’est parti : le PC a pris la main.'
    :seen?'Demande envoyée : le PC se recharge sous 30 secondes et reprend la génération en 2 minutes environ.'
    :late?'La page a été ouverte sur le PC, mais la génération n’a pas démarré. Vérifie sur le PC que Stock Vinted et ChatGPT sont connectés.'
    :opened?'Le PC a ouvert la page : la génération démarre dans 2 minutes environ.'
    :info?.pc_ready?'Demande envoyée : le PC ouvre la page dans 1 à 2 minutes.'
    :'Demande envoyée, mais le PC ne répond pas. Allume-le et ouvre le robot SHEIN : la demande reste valable 30 minutes.'
  return <div className="sh-chain-remote" role="status">
    <strong>Génération sur le PC</strong>
    {info&&<p>{seen?'Génération en cours':'Aucune génération en cours'} · dernière robe déposée à {time(info.last_deposit)} ({ago(info.last_deposit)})
      {left!=null&&' · '+left+' robe'+(left>1?'s':'')+' à préparer'}</p>}
    {stuck&&<p role="alert"><strong>Génération bloquée :</strong> aucune robe déposée depuis 30 min alors que {left} attend{left>1?'ent':''}. Essaie « Relancer ». Si rien ne bouge, mets à jour l’extension photo sur le PC (ChatGPT change parfois sa page).</p>}
    <button type="button" className="sh-primary" disabled={busy||!info} onClick={start}>{seen?'Relancer la génération sur le PC':'Lancer la génération sur le PC'}</button>
    {info&&(seen||asked&&!done)&&<button type="button" className="sh-stop" disabled={busy} onClick={stop}>Arrêter la génération</button>}
    {halted&&<p>{unheard?'Arrêt demandé : plus aucune robe ne part. La page ouverte sur le PC s’arrête dans la minute.':'Génération arrêtée. Elle reprendra quand tu la relanceras.'} Les robes déjà envoyées à ChatGPT se terminent.</p>}
    {asked&&info&&!(done&&!seen)&&<p>{follow}</p>}
    {!seen&&!halted&&info&&(!asked||done)&&<p className="sh-muted">{info.pc_ready?'PC prêt : il ouvrira la page tout seul.':'Le PC ne répond pas : il doit être allumé, avec le robot SHEIN ouvert.'}</p>}
    {error&&<p role="alert">{error}</p>}
  </div>
}
