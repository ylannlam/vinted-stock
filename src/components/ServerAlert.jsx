import {useEffect,useState} from 'react'
import {query} from '../lib/scalency'

// Grande alerte quand le serveur Ubuntu (base de données) commence à manquer de mémoire.
// La mesure vient du serveur lui-même, toutes les 5 minutes, chaque minute quand la mémoire est serrée.
const giga=mb=>(mb/1024).toLocaleString('fr-FR',{maximumFractionDigits:1})+' Go'
export default function ServerAlert(){
  const [info,setInfo]=useState(null),[hiddenUntil,setHiddenUntil]=useState(0),[now,setNow]=useState(()=>Date.now())
  useEffect(()=>{
    let live=true,last=0
    const read=()=>{last=Date.now();query('server-status').then(r=>{if(live)setInfo(r)}).catch(()=>{})}
    // Une lecture toutes les 5 minutes, page visible seulement ; au retour sur la page, pas plus d’une par minute.
    const tick=()=>{if(document.visibilityState==='visible'&&Date.now()-last>60000)read()}
    read()
    const timer=setInterval(tick,300000)
    // L’heure avance même si le site ne répond plus : une alerte de plus de 15 minutes disparaît d’elle-même.
    const clock=setInterval(()=>setNow(Date.now()),60000)
    document.addEventListener('visibilitychange',tick)
    return ()=>{live=false;clearInterval(timer);clearInterval(clock);document.removeEventListener('visibilitychange',tick)}
  },[])
  if(info?.level!=='saturated'||now<hiddenUntil||!(now-Date.parse(info.at)<900000))return null
  const hour=new Date(info.at).toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'})
  return <div role="alert" className="server-alert">
    <div><strong>Serveur saturé — augmente la RAM</strong>
      <p>Mémoire disponible : {info.available} Mo sur {giga(info.total)} · échange utilisé : {info.swapUsed} Mo{info.pressure>=1?' · programmes ralentis '+Math.round(info.pressure)+' % du temps':''} · relevé à {hour}.</p>
      <p>Le site peut ralentir ou couper. Sur le PC du serveur : augmenter la ligne « memory » du fichier .wslconfig, puis redémarrer Ubuntu.</p></div>
    <button type="button" onClick={()=>{setNow(Date.now());setHiddenUntil(Date.now()+1800000)}}>Masquer 30 min</button>
  </div>
}
