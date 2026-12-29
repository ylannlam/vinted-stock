import {useEffect,useState} from 'react'
import {clothesRobotName,collectorOnline,isClothesRobot} from '../lib/collector'
import release from '../../public/downloads/shein-collector-version.json'

const robotName='Robot Windows SHEIN'
const button='rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40'
const primary='inline-flex items-center justify-center rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-40'
const failureLabel={page_hidden:'onglet du robot caché (fenêtre réduite)',size_readings_missing:'aucun prix ni mesure lus',sku_mismatch:'SKU différent sur la fiche',
  sku_not_found:'SKU introuvable',price_unreadable:'prix illisible',photos_unreadable:'photos illisibles',human_check:'vérification SHEIN',page_unavailable:'fiche inaccessible'}
export const robotNeed={login_required:'Reconnecte-toi à SHEIN dans la fenêtre du robot : les achats et les retours attendent.',human_check:'SHEIN demande une vérification dans la fenêtre du robot. Il reprendra tout seul après.',refused:'SHEIN refuse les pages pour l’instant. Le robot fait une pause et reprendra tout seul.'}
function when(at){
  const date=new Date(at);if(!at||!Number.isFinite(date.getTime()))return ''
  const time=date.toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'})
  return date.toDateString()===new Date().toDateString()?'aujourd’hui à '+time:'le '+date.toLocaleDateString('fr-FR',{day:'2-digit',month:'2-digit'})+' à '+time
}
export const isRobot=device=>device.name===robotName||device.name?.startsWith(robotName+' · ')
const Badge=({tone,children})=><span className={'inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold '+(tone==='on'?'bg-teal-50 text-teal-800':tone==='wait'?'bg-amber-50 text-amber-900':'bg-slate-100 text-slate-600')}>
  <span aria-hidden="true" className={'h-2 w-2 rounded-full '+(tone==='on'?'bg-teal-600':tone==='wait'?'bg-amber-500':'bg-slate-400')}/>{children}</span>

// One associated PC: where it stands, its version and last failure, and the way to remove it (asked twice).
function Device({device,busy,onRevoke}){
  const [asking,setAsking]=useState(false)
  const clothes=isClothesRobot(device),robot=clothes||isRobot(device),online=device.enabled&&collectorOnline(device),report=device.robot,failure=report?.last_failure
  const name=robot?device.name.slice((clothes?clothesRobotName:robotName).length+3)||(clothes?clothesRobotName:'Robot Windows'):device.name
  const seen=device.last_seen_at||report?.seen_at,need=online?robotNeed[report?.needs]:null
  return <li className="space-y-2 p-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0"><p className="font-semibold text-slate-900 break-words">{name}</p>
        <p className="mt-0.5 text-sm text-slate-600">{robot?(clothes?clothesRobotName:'Robot')+(report?.version?' '+report.version:seen?' (version inconnue)':''):'Extension du navigateur'}{seen?' · vu '+when(seen):' · code pas encore utilisé'}{device.created_at?' · associé '+when(device.created_at).replace(/ à .*/,''):''}</p></div>
      <div className="flex items-center gap-2"><Badge tone={need?'wait':online?'on':'off'}>{need?'Attend':online?'En marche':'Éteint'}</Badge>
        {!asking&&<button type="button" className={button} disabled={busy} onClick={()=>setAsking(true)} aria-label={'Dissocier '+name}>Dissocier</button>}</div>
    </div>
    {need&&<p role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{need}</p>}
    {robot&&report?.version&&report.version!==release.version&&<p className="text-sm text-amber-900">Mise à jour {release.version} en attente : elle se fait toute seule quand le robot tourne.</p>}
    {robot&&!report&&seen&&<p className="text-sm text-slate-600">Robot ancien ? Ferme sa fenêtre, puis <a className="font-semibold text-teal-800 underline" href="/downloads/activer-mises-a-jour-shein.cmd" download>active les mises à jour automatiques</a>.</p>}
    {failure&&<p className="text-sm text-slate-600">Dernière erreur {when(failure.at)} : {failureLabel[failure.code]||failure.code}{failure.retried?', après un second essai':''}{failure.sku&&<span className="block break-all text-xs text-slate-500">{failure.sku}</span>}</p>}
    {asking&&<div className="flex flex-wrap items-center gap-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900"><p className="w-full sm:w-auto sm:flex-1">Ce PC ne pourra plus rien lire tant que tu ne l’associes pas à nouveau.</p>
      <button type="button" className={button} disabled={busy} onClick={()=>setAsking(false)}>Annuler</button><button type="button" className={primary} disabled={busy} onClick={()=>onRevoke(device.id)}>Oui, dissocier</button></div>}
  </li>
}
const Step=({n,title,children})=><li className="flex gap-3"><span aria-hidden="true" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-teal-50 text-sm font-bold text-teal-800">{n}</span>
  <div className="min-w-0 flex-1 space-y-2 pt-0.5"><p className="font-semibold text-slate-900">{title}</p>{children}</div></li>

function Install({request,onCreated}){
  const [clothes,setClothes]=useState(false),[label,setLabel]=useState(''),[code,setCode]=useState(''),[copied,setCopied]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false)
  async function create(e){
    e.preventDefault();setBusy(true);setError('')
    try{const name=label.trim(),data=await request('POST',{action:'create_device',name:(clothes?clothesRobotName:robotName)+(name?' · '+name:'')});setCode(data.token);setCopied(false);onCreated()}
    catch(e){setError(e.message)}finally{setBusy(false)}
  }
  async function copy(){try{await navigator.clipboard.writeText(code);setCopied(true)}catch{setError('Clique dans la case du code, puis copie avec Ctrl+C.')}}
  return <ol className="space-y-5 text-sm text-slate-600">
    <Step n="1" title="Installe Node.js"><p>Prends l’installateur Windows (.msi) sur <a className="font-semibold text-teal-800 underline" href="https://nodejs.org/fr/download" target="_blank" rel="noreferrer">nodejs.org</a>. Déjà installé ? Passe à la suite.</p></Step>
    <Step n="2" title="Télécharge le robot"><a className={primary} href={'/downloads/shein-collector.zip?v='+release.version} download>Télécharger le robot {release.version}</a>
      <p>Clic droit sur le fichier, puis <strong>Extraire tout</strong>, dans un dossier que tu gardes.</p></Step>
    <Step n="3" title="Crée le code de ce PC">
      {code?<div className="flex flex-wrap items-center gap-2"><input aria-label="Code d’association" type="password" readOnly value={code} onFocus={e=>e.target.select()} className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 sm:max-w-xs"/>
        <button type="button" className={primary} onClick={copy}>{copied?'Code copié':'Copier le code'}</button><p className="w-full">Il ne s’affiche qu’une fois. Garde-le pour toi.</p></div>:
      <form onSubmit={create} className="flex flex-wrap items-center gap-2">
        <fieldset className="w-full space-y-1"><legend className="sr-only">Travail de ce robot</legend>
          <label className="flex items-center gap-2"><input type="radio" name="robot-work" checked={!clothes} onChange={()=>setClothes(false)}/>SHEIN et les articles des concurrents</label>
          <label className="flex items-center gap-2"><input type="radio" name="robot-work" checked={clothes} onChange={()=>setClothes(true)}/>Seulement les vêtements des concurrents (VPS)</label></fieldset><input aria-label="Nom de ce PC" value={label} maxLength={40} onChange={e=>setLabel(e.target.value)} placeholder="Nom du PC (ex. PC portable)" className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 sm:max-w-xs"/>
        <button className={primary} disabled={busy}>{busy?'Création…':'Créer le code'}</button></form>}
      {error&&<p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">{error}</p>}</Step>
    <Step n="4" title="Lance run.bat et colle le code"><p>Double-clique sur <strong>run.bat</strong> dans le dossier du robot, puis colle le code dans la fenêtre noire. {clothes?'Une fenêtre Vinted s’ouvre : laisse-la ouverte.':'Connecte-toi ensuite à SHEIN dans la fenêtre qui s’ouvre.'}</p>
      <p>Pour qu’il démarre avec Windows : clic droit sur <strong>demarrage.ps1</strong>, puis <strong>Exécuter avec PowerShell</strong>.</p></Step>
    <li className="rounded-lg bg-slate-50 p-3">Seulement sur le PC qui héberge la base de Stock Vinted : lance <strong>installer.cmd</strong> à la place de run.bat.</li>
  </ol>
}

export default function SheinRobot({request}){
  const [state,setState]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[installing,setInstalling]=useState(null)
  const load=()=>request().then(data=>{setState(data);setError('')})
  useEffect(()=>{
    let live=true
    const refresh=()=>request().then(data=>{if(live){setState(data);setError('')}}).catch(e=>{if(live)setError(e.message)})
    refresh();const id=setInterval(()=>{if(document.visibilityState==='visible')refresh()},20000)
    return()=>{live=false;clearInterval(id)}
  },[request])
  async function revoke(id){setBusy(true);setError('');try{await request('POST',{action:'revoke_device',id});await load()}catch(e){setError(e.message)}finally{setBusy(false)}}
  const devices=[...(state?.devices||[])].sort((a,b)=>isRobot(b)-isRobot(a)),robots=devices.filter(isRobot),running=robots.filter(d=>d.enabled&&collectorOnline(d)).length
  const open=installing??(!!state&&!robots.length)
  return <section aria-labelledby="shein-robot-title" className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h3 id="shein-robot-title" className="text-base font-bold text-slate-900">Robot Windows</h3>
      <p className="text-sm text-slate-600">Il lit les fiches et les commandes SHEIN tout seul, tant que son PC est allumé.</p></div>
      {state&&<div className="flex flex-wrap items-center gap-2"><Badge tone={running?'on':robots.length?'off':'wait'}>{running?'Robot en marche':robots.length?'Robot éteint':'Robot à installer'}</Badge>
        <span className="text-sm text-slate-600">{state.pending?state.pending+' fiche'+(state.pending>1?'s':'')+' à lire':'Aucune fiche en attente'}</span></div>}</div>
    {error&&<p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    {!state&&!error&&<p role="status" className="text-sm text-slate-600">Chargement…</p>}
    {running>1&&<p role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{running} robots tournent en même temps. Ferme la fenêtre de ceux dont tu n’as pas besoin : un seul suffit.</p>}
    {!!devices.length&&<ul aria-label="PC associés" className="divide-y divide-slate-200 rounded-xl border border-slate-200">{devices.map(d=><Device key={d.id} device={d} busy={busy} onRevoke={revoke}/>)}</ul>}
    {state&&<div className="rounded-xl border border-slate-200">
      <button type="button" aria-expanded={open} aria-controls="shein-robot-install" onClick={()=>setInstalling(!open)} className="flex w-full items-center justify-between gap-3 rounded-xl px-4 py-3 text-left text-sm font-semibold text-teal-800 hover:bg-slate-50">{robots.length?'Installer le robot sur un autre PC':'Installer le robot'}<span aria-hidden="true">{open?'−':'+'}</span></button>
      {open&&<div id="shein-robot-install" className="border-t border-slate-200 p-4"><Install request={request} onCreated={()=>{setInstalling(true);load().catch(e=>setError(e.message))}}/></div>}
    </div>}
  </section>
}
