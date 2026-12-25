import {useEffect,useState} from 'react'
import {query} from '../lib/scalency'
import {readPush,testPush,turnPushOff,turnPushOn} from '../lib/morningPush'

const request=(method,body)=>method==='GET'?query('push'):query('',{},{...body,action:'push-'+body.action})

// Accueil : recevoir chaque matin, sur cet appareil, ce qu'il y a à faire. Un appareil qui ne sait pas recevoir de
// notification ne voit pas ce bloc (sauf l'iPhone, qui doit d'abord avoir le site sur son écran d'accueil).
export const pushCopy={
  off:'Chaque matin, une notification sur cet appareil : colis à emballer, robes à payer, messages en attente.',
  on:'Activé sur cet appareil. Le résumé arrive chaque matin entre 7 h et 8 h (une heure plus tard en été).',
  blocked:'Les notifications de ce site sont bloquées dans ce navigateur. Autorise-les dans les réglages du site, puis reviens ici.',
  install:'Sur iPhone : ajoute d’abord le site à l’écran d’accueil (Partager, puis « Sur l’écran d’accueil »), ouvre-le depuis cette icône et reviens ici.'
}
export function MorningPushView({state,busy,note,onTurnOn,onTurnOff,onTest}){
  if(!pushCopy[state])return null
  return <section className="day-card day-push" aria-label="Résumé du matin">
    <h2>Résumé du matin</h2>
    <p>{pushCopy[state]}</p>
    {state==='off'&&<div><button type="button" className="sc-primary" disabled={busy} onClick={onTurnOn}>{busy?'Activation…':'Activer sur cet appareil'}</button></div>}
    {state==='on'&&<div><button type="button" disabled={busy} onClick={onTest}>{busy?'Envoi…':'Envoyer un essai'}</button><button type="button" disabled={busy} onClick={onTurnOff}>Désactiver</button></div>}
    {note&&<p className="day-push-note" role="status">{note}</p>}
  </section>
}
export default function MorningPush(){
  const [state,setState]=useState('none'),[busy,setBusy]=useState(false),[note,setNote]=useState('')
  useEffect(()=>{let live=true;readPush().then(value=>{if(live)setState(value)}).catch(()=>{});return ()=>{live=false}},[])
  const run=work=>async()=>{
    setBusy(true);setNote('')
    try{await work()}catch(error){setNote(error.message||'Impossible pour l’instant. Réessaie.')}
    finally{setBusy(false)}
  }
  return <MorningPushView state={state} busy={busy} note={note}
    onTurnOn={run(async()=>{const next=await turnPushOn(request);setState(next);if(next==='on')setNote('C’est activé. Appuie sur « Envoyer un essai » pour voir la notification.')})}
    onTurnOff={run(async()=>setState(await turnPushOff(request)))}
    onTest={run(async()=>{const result=await testPush(request);setNote(result.sent?'Essai envoyé : la notification arrive dans quelques secondes.':'L’essai n’est pas parti. Désactive puis réactive le résumé sur cet appareil.')})}/>
}
