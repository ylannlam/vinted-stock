import {useEffect,useRef,useState} from 'react'
import {collectionLabels,collectorOnline,latestCollections,collectorConnectionState} from '../lib/collector'
import {collectorBridge} from '../lib/collectorBridge'
import CollectorConnection from './CollectorConnection'
import CollectorProgress from './CollectorProgress'
import ResourceDialog from './ResourceDialog'
import {sheinProduct,sheinSearchUrl} from '../lib/catalog'
const defaultRequest=(...args)=>import('../lib/api').then(m=>m.collectorRequest(...args))
const button='rounded-lg border px-3 py-2 text-sm bg-white hover:bg-gray-50 disabled:opacity-40'
const primary='rounded-lg px-4 py-2 text-sm font-medium bg-teal-700 text-white hover:bg-teal-800 disabled:opacity-40'
const date=value=>value?new Date(value).toLocaleString('fr-FR',{dateStyle:'short',timeStyle:'short'}):'Pas encore lancé'

export default function CollectionManager({isAdmin,full=false,compact=false,disclosure=false,indicator=false,initiallyOpen=false,request=defaultRequest,bridge=collectorBridge,onCollected,onManage}) {
  const [state,setState]=useState({devices:[],jobs:[],pending:0}),[browser,setBrowser]=useState(null)
  const [error,setError]=useState(''),[readError,setReadError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false)
  const [filter,setFilter]=useState('pending'),[showAll,setShowAll]=useState(false)
  const [selected,setSelected]=useState([])
  const [opened,setOpened]=useState(initiallyOpen)
  const alive=useRef(true),stateRef=useRef(null),running=useRef(false),latest=useRef(''),callback=useRef(onCollected)
  callback.current=onCollected
  async function refresh() {
    const next=await request()
    if(!alive.current)return
    setState(next);stateRef.current=next
    const retryable=new Set(latestCollections(next.jobs).filter(j=>['blocked','failed'].includes(j.status)).map(j=>j.id))
    setSelected(previous=>previous.filter(id=>retryable.has(id)))
    const completed=JSON.stringify([next.progress?.completed,next.jobs.filter(j=>j.status==='completed').map(j=>j.id).sort()])
    if(latest.current&&latest.current!==completed)callback.current?.()
    latest.current=completed
  }
  useEffect(()=>{
    alive.current=true;let loading=false,checking=false
    const poll=async()=>{if(loading||document.visibilityState!=='visible')return;loading=true;try{await refresh();if(alive.current)setReadError('')}catch(e){if(alive.current)setReadError(e.message)}finally{loading=false}}
    const check=async()=>{if(checking||document.visibilityState!=='visible')return;checking=true;try{const s=await bridge('status');if(alive.current)setBrowser(s)}catch{if(alive.current)setBrowser(null)}finally{checking=false}}
    // Every 5 s while a reading runs, every 2 min with an empty queue (each read costs several requests to the daily-limited relay).
    let quietPolls=0
    const tick=()=>{const s=stateRef.current,busy=!s||(s.pending||0)>0||(s.jobs||[]).some(j=>['queued','running','claimed'].includes(j.status))
      if(busy||++quietPolls>=24){quietPolls=0;poll()}}
    poll();check();const timer=setInterval(tick,5000),browserTimer=setInterval(check,3000)
    const resume=()=>{if(document.visibilityState==='visible'){poll();check()}};document.addEventListener('visibilitychange',resume)
    return()=>{alive.current=false;clearInterval(timer);clearInterval(browserTimer);document.removeEventListener('visibilitychange',resume)}
  },[request,bridge])
  async function perform(work) {
    if(running.current)return
    running.current=true;setBusy(true);setError('');setNotice('')
    try{await work();await refresh()}catch(e){if(alive.current)setError(e.message)}finally{running.current=false;if(alive.current)setBusy(false)}
  }
  async function command(action) {const s=await bridge(action);if(alive.current)setBrowser(s);return s}
  async function connect() {
    const created=await request('POST',{action:'create_device',name:'Mon navigateur'})
    try{await bridge('connect',{token:created.token})}catch(e){
      // A lost acknowledgement must not create unused credentials or revoke a successful pairing.
      const actual=await bridge('status').catch(()=>null)
      if(actual?.device_id!==created.id){await request('POST',{action:'revoke_device',id:created.id});throw e}
    }
    await command('start');setNotice('Navigateur connecté. Les fiches de tes ventes seront récupérées automatiquement.')
  }
  async function action(body) {
    const result=await request('POST',body)
    if(result.queued!==undefined){
      setSelected([]);setFilter('pending');setShowAll(true)
      setNotice(result.queued?`${result.queued} demande(s) enregistrée(s). Suis leur résultat ci-dessous.`:'Ces références sont déjà en attente ou à jour.')
      if(browser?.connected)try{await command('start')}catch{setNotice('Demandes enregistrées. La connexion au navigateur doit être reprise ci-dessous.')}
    }
  }
  const recent=latestCollections(state.jobs)
  const buckets={pending:recent.filter(j=>['queued','running'].includes(j.status)),review:recent.filter(j=>['blocked','failed'].includes(j.status)),done:recent.filter(j=>j.status==='completed')}
  const visible=buckets[filter]||[]
  const content=<section className="space-y-3">
    {!compact&&<div className="rounded-xl border border-teal-200 bg-teal-50/60 p-4 text-sm"><p className="font-semibold">Récupération automatique après chaque vente</p><p className="mt-1 text-teal-900">Dotb transmet la vente, puis le navigateur recherche son SKU sur Shein. Les références ajoutées à la bibliothèque sont également traitées. Les demandes attendent le retour du navigateur s’il est fermé.</p></div>}
    <CollectorConnection devices={state.devices} browser={browser} busy={busy} isAdmin={isAdmin} onCommand={a=>perform(()=>command(a))} onConnect={()=>perform(connect)}/>
    {(error||readError)&&<p role="alert" className="text-sm text-red-800 bg-red-50 rounded-lg p-3">{error||readError}</p>}
    {notice&&<p role="status" className="text-sm text-teal-800">{notice}</p>}
    {!compact&&!!recent.length&&<div className="rounded-xl border bg-white overflow-hidden">
      <div className="px-4 pt-3 flex flex-wrap items-center justify-between gap-2"><h2 className="text-sm font-semibold">Récupérations SHEIN</h2><span className="text-xs text-gray-500">Dernière tentative par article · demandes récentes</span></div>
      <div className="flex flex-wrap gap-2 border-b p-3">{[['pending','En cours'],['review','À vérifier'],['done','Ajoutés']].map(([key,label])=><button key={key} className={`px-3 py-2 text-sm rounded-lg ${filter===key?'bg-teal-700 text-white':'bg-gray-50 text-gray-600'}`} onClick={()=>{setFilter(key);setShowAll(false);setSelected([])}} aria-pressed={filter===key}>{label} {key==='pending'?state.pending:buckets[key].length}</button>)}</div>
      {isAdmin&&filter==='review'&&!!visible.length&&<div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-teal-50/60 border-b">
        <label className="flex items-center gap-3 text-sm cursor-pointer"><input type="checkbox" className="h-4 w-4 accent-teal-700" disabled={busy} checked={selected.length===visible.length} ref={node=>{if(node)node.indeterminate=selected.length>0&&selected.length<visible.length}} onChange={e=>setSelected(e.target.checked?visible.map(j=>j.id):[])}/>Tout sélectionner ({visible.length})</label>
        <div className="flex items-center gap-3"><span className="text-xs text-gray-600" role="status">{selected.length} sélectionné{selected.length>1?'s':''}</span><button className={primary} disabled={busy||!selected.length} onClick={()=>perform(()=>action({action:'retry',ids:selected}))}>Relancer la sélection ({selected.length})</button></div>
      </div>}
      <div className="divide-y">{visible.slice(0,filter==='review'||full||showAll?100:3).map(j=><div key={j.id} className={`p-4 flex flex-wrap justify-between gap-3 ${selected.includes(j.id)?'bg-teal-50/40':''}`}>
        {isAdmin&&filter==='review'&&<input type="checkbox" className="h-4 w-4 mt-1 accent-teal-700 shrink-0" aria-label={`Sélectionner ${j.expected_sku||j.input}`} disabled={busy} checked={selected.includes(j.id)} onChange={e=>setSelected(previous=>e.target.checked?[...previous,j.id]:previous.filter(id=>id!==j.id))}/>}
        <div className="min-w-0 flex-1"><p className="text-sm font-medium break-all">{j.expected_sku||j.input}</p>{j.message&&<p className="text-xs text-amber-800 mt-2">{j.message}</p>}<p className="text-xs text-gray-400 mt-1">{date(j.finished_at||j.created_at)}</p></div>
        <div className="flex items-start gap-2"><span className={`text-xs rounded-full px-3 py-1 ${j.status==='completed'?'bg-teal-50 text-teal-800':['failed','blocked'].includes(j.status)?'bg-amber-50 text-amber-800':'bg-slate-100 text-slate-700'}`}>{collectionLabels[j.status]}</span>{isAdmin&&['blocked','failed'].includes(j.status)&&<button className={button} disabled={busy} onClick={()=>perform(()=>action({action:'retry',id:j.id}))}>Relancer</button>}{filter==='review'&&(sheinProduct(j.input)||sheinSearchUrl(j.expected_sku))&&<a className={`${button} text-teal-700`} href={sheinProduct(j.input)?.supplier_url||sheinSearchUrl(j.expected_sku)} target="_blank" rel="noreferrer">Voir l’article</a>}</div>
      </div>)}{!visible.length&&<p className="p-5 text-sm text-gray-500">{filter==='pending'?'Aucun article en attente.':filter==='review'?'Aucun article à vérifier dans les demandes récentes.':'Les fiches importées apparaîtront ici et dans la bibliothèque.'}</p>}</div>
      {filter!=='review'&&!full&&!showAll&&visible.length>3&&<button className="text-sm text-teal-700 p-3 w-full border-t" onClick={()=>setShowAll(true)}>Afficher les {visible.length} demandes</button>}
    </div>}
    {compact?<p className="text-xs text-gray-500">{state.pending} fiche(s) en attente ou en cours · {buckets.review.length} à vérifier. Les détails sont dans Produits Shein → Outils → Connexion Shein.</p>:full||disclosure?<details className="rounded-xl border bg-white p-4 text-sm"><summary className="cursor-pointer text-gray-500">Appareils et réglages</summary><div className="space-y-3 mt-4"><p className="text-xs text-gray-500">Les fiches de la bibliothèque sont revérifiées toutes les 4 h quand le robot est disponible. Les vérifications Shein nécessitent ton intervention.</p>{state.devices.map(d=><div key={d.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3"><div>{d.name}<span className="ml-2 text-xs text-gray-500">{Date.parse(d.expires_at)<Date.now()?'Expiré':!d.enabled?'Désactivé':collectorOnline(d)?'Joignable':'Hors ligne'}</span></div>{isAdmin&&<div className="flex gap-2"><button className={button} disabled={busy} onClick={()=>perform(()=>action({action:'pause_device',id:d.id,enabled:!d.enabled}))}>{d.enabled?'Désactiver':'Réactiver'}</button><button className={`${button} text-rose-700`} disabled={busy} onClick={()=>perform(()=>action({action:'revoke_device',id:d.id}))}>Déconnecter</button></div>}</div>)}</div></details>:<button className="text-xs text-gray-500 underline" onClick={onManage}>Appareils et réglages</button>}
  </section>
  if(indicator)return <><CollectorProgress state={state} browser={browser} error={error||readError} onOpen={()=>setOpened(true)}/>{opened&&<ResourceDialog title="Extension Shein" busy={busy} onClose={()=>setOpened(false)}>{content}</ResourceDialog>}</>
  if(!disclosure)return content
  const connection=collectorConnectionState(browser,state.devices)
  return <details className="rounded-xl border bg-white text-sm">
    <summary className="cursor-pointer px-4 py-3 text-slate-600"><span className="font-medium">Connexion Shein</span><span className="ml-2 text-xs">{error||readError?'À vérifier':connection.label}{state.pending?' · '+state.pending+' en attente':''}{buckets.review.length?' · '+buckets.review.length+' à vérifier':''}</span></summary>
    <div className="px-4 pb-4">{content}</div>
  </details>
}
