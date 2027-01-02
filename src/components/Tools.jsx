import {lazy,Suspense,useEffect,useRef,useState} from 'react'
import {authenticatedFetch,collectorRequest} from '../lib/api'
import {extensionVersion} from '../lib/collector'
import {canRestart,restartLine,partState,restartPending,robotCard,robotParts,shownRobots} from '../lib/tools'
import {ShopHeader} from './ShopControls'
import release from '../../public/downloads/shein-collector-version.json'
import photoExtension from '../../extensions/chat-photo/manifest.json'
import './ShopBoard.css'
import './Tools.css'

// Onglet Outils : le robot, une ligne par partie avec son bouton « Relancer », puis ce qui se télécharge. Rien de plus
// (31/12/2026 : « c'est tellement brouillon, pourquoi autant de choses »).
const SheinRobot=lazy(()=>import('./SheinRobot'))
const time=t=>new Date(t).toLocaleTimeString('fr-FR',{timeZone:'Europe/Paris',hour:'2-digit',minute:'2-digit'})
async function readTools(){
  const response=await authenticatedFetch('/api/collector?tools=1'),result=await response.json().catch(()=>({}))
  if(!response.ok)throw new Error(result.error||'Lecture des robots impossible.')
  return result
}
// Dessins au trait, sur une grille de 24, comme ceux du menu.
// Tes liens : nom, adresse. Une ligne de plus ici, un lien de plus à l'écran.
const links=[
  ['Gmail','https://www.z2u.com/items-12962625/E-Mail-Accounts-product-title-9hPG1.html'],
]
const drawings={
  robot:'M5 9h14v10H5zM12 9V5M12 5h.01M9 13.5h.01M15 13.5h.01M9.5 16.5h5M2.5 12.5v3M21.5 12.5v3',
  shein:'M12 8.5V7a2 2 0 1 0-2-2M12 8.5 3.5 15a1.4 1.4 0 0 0 .9 2.5h15.2a1.4 1.4 0 0 0 .9-2.5z',
  vinted:'M8.5 4h7l3 8h-13zM12 12v7M8 20h8',
  clothes:'M8.5 4 3.5 7l2 4 2-1v10h9V10l2 1 2-4-5-3a3.5 3.5 0 0 1-7 0z',
  temu:'M3.5 5H6l2.2 10.5h9.3L19.5 8H6.8M9.5 19.5h.01M16.5 19.5h.01',
  phone:'M7.5 3h9a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM11 18h2',
  photo:'M4 7.5h3.5L9 5h6l1.5 2.5H20V19H4zM12 16a3 3 0 1 0 0-6 3 3 0 0 0 0 6',
  link:'M10 14a4 4 0 0 0 6 .5l2.5-2.5a4 4 0 0 0-5.7-5.7L11.5 7.6M14 10a4 4 0 0 0-6-.5L5.5 12a4 4 0 0 0 5.7 5.7L12.5 16.4',
  again:'M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 3.5v4h-4',
  down:'M12 4v11M7.5 11l4.5 4.5 4.5-4.5M5 20h14',
  out:'M9 5H5v14h14v-4M13 5h6v6M19 5l-8.5 8.5',
}
const Draw=({name})=><svg className={'tl-draw '+name} viewBox="0 0 24 24" aria-hidden="true"><path d={drawings[name]}/></svg>
function Robot({device,title,busy,onRestart}){
  const card=robotCard(device,release.version),ready=canRestart(card),restarts=device.restarts||{}
  const turning=tool=>busy===tool||!!restarts[tool]?.waiting
  const state=tool=>{const text=restartLine(restarts[tool],time);return text&&<span className={'tl-state'+(restarts[tool].done?'':' wait')} role="status">{text}</span>}
  return <section className="tl-card" aria-label={title}>
    <div className={'tl-hero '+card.state.tone}><span className="tl-face"><Draw name="robot"/></span>
      <div><h2>{title}</h2><p><i aria-hidden="true"/>{card.state.label}{state('all')}</p></div>
      <button type="button" className={'tl-all'+(turning('all')?' turning':'')} disabled={!ready||turning('all')} onClick={()=>onRestart(device.id,'all')}><Draw name="again"/>Tout relancer</button></div>
    {card.need&&<p className="tl-note" role="status">{card.need}</p>}
    {!ready&&<p className="tl-note" role="status">{card.paused?'Le robot est en pause sur ce PC.':'Le robot est éteint : lance run.bat sur le PC portable.'}</p>}
    <ul>{robotParts(device).map(p=><li key={p.tool} className="tl-row"><span className={'tl-tile '+p.tool}><Draw name={p.tool}/></span><div><strong>{p.label}</strong><p className={'tl-live '+partState(device,p.tool,time).tone}><span><i aria-hidden="true"/>{partState(device,p.tool,time).label}</span>{state(p.tool)}</p></div>
      <button type="button" className={'tl-again'+(turning(p.tool)?' turning':'')} disabled={!ready||turning(p.tool)} aria-label={'Relancer '+p.label} onClick={()=>onRestart(device.id,p.tool)}><Draw name="again"/>Relancer</button></li>)}</ul>
  </section>
}
const files=[
  ['robot','Robot du PC',release.version,'/downloads/shein-collector.zip?v='+release.version],
  ['photo','Photos ChatGPT',photoExtension.version,'/downloads/extension-photos-chatgpt.zip'],
  ['shein','Extension SHEIN',extensionVersion,'/downloads/shein-catalogue.zip?v='+extensionVersion],
  ['link','Connecteur AdsPower','','/downloads/adspower-companion.zip'],
]
export default function Tools(){
  const [data,setData]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState({}),[loading,setLoading]=useState(false),[setup,setSetup]=useState(false),asked=useRef(0)
  const load=async()=>{
    const mine=++asked.current
    try{const next=await readTools();if(mine===asked.current){setData(next);setError('')}}
    catch(e){if(mine===asked.current)setError(e.message||'Lecture des robots impossible.')}
  }
  const robots=shownRobots(data?.devices),waiting=robots.some(restartPending)
  // Une relance en attente est relue toutes les deux secondes : le robot répond en un instant.
  useEffect(()=>{load()},[])
  useEffect(()=>{const timer=setInterval(()=>{if(document.visibilityState==='visible')load()},waiting?2000:20000);return ()=>clearInterval(timer)},[waiting])
  const restart=async(id,tool)=>{
    setBusy(b=>({...b,[id]:tool}))
    try{await collectorRequest('POST',{action:'restart_tool',id,tool});await load()}
    catch(e){setError(e.message||'Relance impossible.')}
    finally{setBusy(b=>({...b,[id]:''}))}
  }
  const refresh=async()=>{setLoading(true);await load();setLoading(false)}
  return <main className="shop-work tl"><ShopHeader title="Outils" busy={loading} refresh={refresh}/>
    {error&&<p className="shop-alert" role="alert">{error}</p>}
    {!data&&!error&&<p role="status" className="shop-empty">Chargement…</p>}
    {data&&!robots.length&&<p className="shop-empty">Aucun robot installé. Ouvre « Installer ou retirer un PC » en bas de la page.</p>}
    {robots.map(d=><Robot key={d.id} device={d} title={robots.length>1?robotCard(d,release.version).name:'Robot'} busy={busy[d.id]||''} onRestart={restart}/>)}
    <section aria-labelledby="tl-links"><h2 id="tl-links" className="tl-title">Liens</h2>
      <ul className="tl-files">{links.map(([name,href])=><li key={name}><a href={href} target="_blank" rel="noopener noreferrer"><span className="tl-tile file"><Draw name="link"/></span><strong>{name}</strong><Draw name="out"/></a></li>)}</ul></section>
    <section aria-labelledby="tl-files"><h2 id="tl-files" className="tl-title">Téléchargements</h2>
      <ul className="tl-files">{files.map(([icon,name,version,href])=><li key={name}><a href={href} download aria-label={'Télécharger '+name}><span className="tl-tile file"><Draw name={icon}/></span><span><strong>{name}</strong><small>{version?'Version '+version:'Programme pour PC'}</small></span><Draw name="down"/></a></li>)}</ul></section>
    {data&&<details className="tl-card tl-more" onToggle={e=>setSetup(e.currentTarget.open)}><summary>Installer ou retirer un PC</summary>
      {setup&&<div><Suspense fallback={<p role="status">Chargement…</p>}><SheinRobot request={collectorRequest}/></Suspense></div>}</details>}
  </main>
}
