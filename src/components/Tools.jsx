import {lazy,Suspense,useEffect,useRef,useState} from 'react'
import {authenticatedFetch,collectorRequest} from '../lib/api'
import {extensionVersion} from '../lib/collector'
import {watchPhotoExtension} from '../lib/chatPhotoExtension'
import {canRestart,isRobot,restartLine,restartPending,robotCard,robotParts} from '../lib/tools'
import {ShopHeader} from './ShopControls'
import release from '../../public/downloads/shein-collector-version.json'
import photoExtension from '../../extensions/chat-photo/manifest.json'
import './ShopBoard.css'
import './Tools.css'

// Onglet Outils : tous les robots et toutes les extensions au même endroit, avec un bouton « Relancer » par robot.
const SheinRobot=lazy(()=>import('./SheinRobot'))
const time=t=>new Date(t).toLocaleTimeString('fr-FR',{timeZone:'Europe/Paris',hour:'2-digit',minute:'2-digit'})
const seen=t=>{
  const d=new Date(t);if(!t||!Number.isFinite(d.getTime()))return ''
  return d.toDateString()===new Date().toDateString()?'vu à '+time(t):'vu le '+d.toLocaleDateString('fr-FR',{timeZone:'Europe/Paris',day:'numeric',month:'short'})+' à '+time(t)
}
async function readTools(){
  const response=await authenticatedFetch('/api/collector?tools=1'),result=await response.json().catch(()=>({}))
  if(!response.ok)throw new Error(result.error||'Lecture des robots impossible.')
  return result
}
function Robot({device,busy,onRestart}){
  const card=robotCard(device,release.version),ready=canRestart(card),done=tool=>restartLine(device.restarts?.[tool],time)
  const whole=done('all')
  return <li className="tl-card" aria-label={card.name}>
    <div className="tl-head">
      <div><h3>{card.name}</h3><small>{card.kind}{card.version?' · version '+card.version:''}{card.seen?' · '+seen(card.seen):''}</small></div>
      <span className={'tl-badge '+card.state.tone}>{card.state.label}</span>
      <button type="button" className="shop-button" disabled={!ready||busy==='all'} onClick={()=>onRestart(device.id,'all')}>{busy==='all'?'Relance…':'Relancer tout le robot'}</button>
    </div>
    {card.need&&<p className="tl-note" role="status">{card.need}</p>}
    {card.update&&ready&&<p className="tl-note" role="status">Mise à jour {release.version} en attente : elle se fait toute seule quand le robot tourne.</p>}
    {!ready&&<p className="tl-note" role="status">{card.paused?'Ce PC est en pause : réactive-le pour pouvoir le relancer.':'Ce robot est éteint : allume son PC et lance run.bat. Une relance ne peut pas lui arriver tant qu’il est éteint.'}</p>}
    {whole&&<p className={'tl-done'+(device.restarts.all.done?'':' wait')} role="status">Tout le robot : {whole}</p>}
    <ul className="tl-parts" aria-label={'Parties de '+card.name}>{robotParts(device).map(p=>{
      const line=done(p.tool)
      return <li key={p.tool} className="tl-part">
        <div><strong>{p.label}</strong><small>{p.does}</small></div>
        <button type="button" className="shop-button" disabled={!ready||busy===p.tool} aria-label={'Relancer '+p.label+' sur '+card.name} onClick={()=>onRestart(device.id,p.tool)}>{busy===p.tool?'Relance…':'Relancer'}</button>
        {line&&<p className={'tl-done'+(device.restarts[p.tool].done?'':' wait')} role="status">{line}</p>}
      </li>})}</ul>
  </li>
}
export default function Tools(){
  const [data,setData]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState({}),[loading,setLoading]=useState(false),[photo,setPhoto]=useState(null),[setup,setSetup]=useState(false),asked=useRef(0)
  const load=async()=>{
    const mine=++asked.current
    try{const next=await readTools();if(mine===asked.current){setData(next);setError('')}}
    catch(e){if(mine===asked.current)setError(e.message||'Lecture des robots impossible.')}
  }
  const robots=(data?.devices||[]).filter(isRobot),waiting=robots.some(restartPending)
  // Une relance en attente est relue toutes les deux secondes : le robot répond en un instant.
  useEffect(()=>{load()},[])
  useEffect(()=>{const timer=setInterval(()=>{if(document.visibilityState==='visible')load()},waiting?2000:20000);return ()=>clearInterval(timer)},[waiting])
  useEffect(()=>watchPhotoExtension(setPhoto),[])
  const restart=async(id,tool)=>{
    setBusy(b=>({...b,[id]:tool}))
    try{await collectorRequest('POST',{action:'restart_tool',id,tool});await load()}
    catch(e){setError(e.message||'Relance impossible.')}
    finally{setBusy(b=>({...b,[id]:''}))}
  }
  const refresh=async()=>{setLoading(true);await load();setLoading(false)}
  const browser=(data?.devices||[]).filter(d=>!isRobot(d))
  return <main className="shop-work"><ShopHeader title="Outils" busy={loading} refresh={refresh}><p>Tes robots et tes extensions, au même endroit.</p></ShopHeader>
    {error&&<p className="shop-alert" role="alert">{error}</p>}
    <div className="tl">
      <section aria-labelledby="tl-robots"><h2 id="tl-robots">Robots</h2>
        <p className="tl-lead">« Relancer » lève les pauses de cette partie et la fait repartir tout de suite, sans toucher au reste. Pour Vinted, Temu et le téléphone, sa fenêtre se ferme puis se rouvre. « Relancer tout le robot » le redémarre en entier.</p>
        {!data&&!error&&<p role="status" className="shop-empty">Chargement des robots…</p>}
        {data&&!robots.length&&<p className="shop-empty">Aucun robot installé pour l’instant. Ouvre « Installer un robot » juste en dessous.</p>}
        {robots.length>0&&<ul className="tl-list" aria-label="Robots installés">{robots.map(d=><Robot key={d.id} device={d} busy={busy[d.id]||''} onRestart={restart}/>)}</ul>}
        {data&&<details className="tl-more" style={{marginTop:12}} onToggle={e=>setSetup(e.currentTarget.open)}><summary>Installer un robot sur un PC, ou dissocier un PC</summary>
          {setup&&<div><Suspense fallback={<p role="status">Chargement…</p>}><SheinRobot request={collectorRequest}/></Suspense></div>}</details>}
      </section>
      <section aria-labelledby="tl-files"><h2 id="tl-files">Extensions et programmes</h2>
        <p className="tl-lead">Ce qui s’installe dans un navigateur ou sur un PC. Une extension se relance toute seule quand tu actualises la page où elle travaille.</p>
        <ul className="tl-files">
          <li className="tl-file"><h3>Robot Windows</h3><small>Version {release.version}</small>
            <p>Lit SHEIN, Vinted et Temu tout seul sur un PC allumé. Il se met à jour tout seul.</p>
            <a className="shop-button" href={'/downloads/shein-collector.zip?v='+release.version} download>Télécharger le robot</a></li>
          <li className="tl-file"><h3>Extension photos ChatGPT</h3><small>Version {photoExtension.version} · {photo?(photo==='0'?'installée ici, version ancienne':'installée ici, version '+photo):'pas détectée dans ce navigateur'}</small>
            <p>Crée les photos des annonces dans ChatGPT et les dépose sur le site.</p>
            <a className="shop-button" href="/downloads/extension-photos-chatgpt.zip" download>Télécharger l’extension</a></li>
          <li className="tl-file"><h3>Extension SHEIN du navigateur</h3><small>Version {extensionVersion}{browser.length?' · '+browser.length+' navigateur'+(browser.length>1?'s':'')+' associé'+(browser.length>1?'s':''):''}</small>
            <p>Récupère les fiches SHEIN depuis ton navigateur. Elle se règle dans <a href="#catalogue">Catalogue</a>.</p>
            <a className="shop-button" href={'/downloads/shein-catalogue.zip?v='+extensionVersion} download>Télécharger l’extension</a></li>
          <li className="tl-file"><h3>Connecteur AdsPower</h3><small>Pour le PC où AdsPower est installé</small>
            <p>Ouvre et ferme les profils AdsPower depuis le site. Il se règle dans <a href="#comptes">Comptes</a>.</p>
            <a className="shop-button" href="/downloads/adspower-companion.zip" download>Télécharger le connecteur</a></li>
        </ul>
      </section>
    </div>
  </main>
}
