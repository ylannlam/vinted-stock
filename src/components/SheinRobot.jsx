import {useEffect,useState} from 'react'
import {collectorRequest} from '../lib/api'
import {collectorOnline} from '../lib/collector'

export default function SheinRobot(){
  const [open,setOpen]=useState(false),[state,setState]=useState(null),[code,setCode]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false)
  useEffect(()=>{if(!open)return;let live=true;async function refresh(){try{const data=await collectorRequest();if(live)setState(data)}catch(e){if(live)setError(e.message)}}refresh();const id=setInterval(refresh,20000);return()=>{live=false;clearInterval(id)}},[open])
  async function connect(){
    setBusy(true);setError('');try{const data=await collectorRequest('POST',{action:'create_device',name:'Robot Windows SHEIN'});setCode(data.token)}
    catch(e){setError(e.message)}finally{setBusy(false)}
  }
  const robots=state?.devices.filter(d=>d.name==='Robot Windows SHEIN')||[]
  return <details className="sh-prep" onToggle={e=>{setOpen(e.currentTarget.open);if(!e.currentTarget.open)setCode('')}}><summary>Robot Windows</summary>
    {open&&<><p>{robots.some(d=>d.enabled&&collectorOnline(d))?'Robot connecté':robots.length?'Robot hors ligne':'Robot à associer'}{state&&' · '+state.pending+' en file ou en cours'}</p>
    <a href="/downloads/shein-collector.zip?v=1.3.1" download>Télécharger le robot Windows 1.3.1</a><p>Décompresse le dossier sur le PC qui héberge Stock Vinted, puis lance <strong>installer.cmd</strong>. Il active la bibliothèque et le démarrage du robot à l’ouverture de ta session. Colle le code d’association dans la fenêtre du robot.</p>
    {code?<label>Code d’association<input aria-label="Code d’association" type="password" readOnly value={code} onFocus={e=>e.target.select()}/><button onClick={()=>navigator.clipboard.writeText(code).catch(()=>setError('Sélectionne le code et copie-le avec Ctrl+C.'))}>Copier le code</button></label>:<button disabled={busy} onClick={connect}>Associer le robot</button>}
    {!!state?.devices?.length&&<details><summary>Appareils associés ({state.devices.length}/5)</summary>{state.devices.map(d=><div key={d.id}>{d.name} · {collectorOnline(d)?'Joignable':'Hors ligne'} <button disabled={busy} onClick={async()=>{setBusy(true);setError('');try{await collectorRequest('POST',{action:'revoke_device',id:d.id});setState(await collectorRequest());setCode('')}catch(e){setError(e.message)}finally{setBusy(false)}}}>Déconnecter {d.name}</button></div>)}</details>}
    {robots.length>0&&<p>Robot déjà installé en version 1.1.0 ? Ferme sa fenêtre et <a href="/downloads/activer-mises-a-jour-shein.cmd" download>active les mises à jour automatiques</a>. Ensuite, le robot se met à jour au démarrage ou après la fiche en cours.</p>}{error&&<p role="alert">{error}</p>}</>}
  </details>
}
