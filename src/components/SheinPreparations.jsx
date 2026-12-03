import {useEffect,useRef,useState} from 'react'
import {catalogRequest,uploadListingPhoto} from '../lib/api'
import {safeUrl} from '../lib/fulfillment'
import {variantForSize} from '../lib/library'
import {supplierPriceIntervalHours} from '../lib/sheinRules'
import {awaitPriceCheck} from '../lib/preparationPriceCheck'
import {usePersistedState} from '../lib/usePersistedState'
import PreparationPhotos,{acceptsPhotoDrag} from './PreparationPhotos'
import PhotoRobot from './PhotoRobot'
import {mergeGalleryPhotos} from '../../tools/shein-collector/photos.mjs'
import {preparationLink} from './PreparationGoals'
import {Shortage} from './SupplierRules'
export {default as PreparationGoals} from './PreparationGoals'
import './SheinPreparations.css'

const get=(view,fields={})=>catalogRequest('GET',undefined,'?'+new URLSearchParams({view,...fields}))
const getTaskResources=id=>get('task-resources',{id})
const post=(action,body)=>catalogRequest('POST',{...body,action})
const requestPriceCheck=id=>post('task-recheck',{id})
const readPriceCheck=reference=>get('collection-status',{reference})
const trayKey=row=>JSON.stringify([row.id,row.sku,row.size_label])
const draftStatus={ready:'Brouillon prêt',review:'Brouillon à compléter',error:'Rédaction à reprendre',running:'Rédaction en cours',interrupted:'Rédaction interrompue',absent:'Brouillon supprimé',transferred:'Transmis'}
const imageOf=p=>safeUrl(p?.photo_url)||safeUrl(p?.first_photo)||safeUrl(p?.photos?.[0])
const fileWord=n=>n+' photo'+(n>1?'s':'')
function sizeState(p,size){
  const v=variantForSize(p,size)
  if(v?.availability==='unavailable')return 'Cette taille est épuisée.'
  const time=Date.parse(p?.last_checked_at)
  if(v?.availability!=='available'||!Number.isFinite(time)||Date.now()-time>supplierPriceIntervalHours*3600000||['blocked','failed'].includes(p?.collection_status))return 'La disponibilité de cette taille doit être revérifiée.'
  return ''
}

function DraftCopy({draft,onRetry,onNext,busy,row}){
  return <section className="sh-copy" aria-label="Brouillon enregistré">
    <div className="sh-section-head"><h3>{draftStatus[draft.status]||'Photos enregistrées'}</h3>
      {row.can_open_draft&&<a href={'#alicia/annonces?'+new URLSearchParams({account:row.account,draft:row.id})}>Modifier le brouillon ↗</a>}</div>
    {draft.title&&<><h4>Titre enregistré</h4><p className="sh-copy-title">{draft.title}</p></>}
    {draft.description&&<><h4>Bio enregistrée</h4><p className="sh-bio">{draft.description}</p></>}
    {!!draft.missing?.length&&<p className="sh-warning">À compléter · {draft.missing.join(' · ')}</p>}
    {['error','interrupted'].includes(draft.status)&&<button type="button" className="sh-secondary" disabled={busy} onClick={onRetry}>{busy?'Rédaction en cours…':'Reprendre la rédaction'}</button>}
    {draft.status==='running'&&<p role="status">Les photos sont enregistrées. La bio s’affichera ici après la rédaction.</p>}
    <button className="sh-primary" type="button" disabled={busy} onClick={onNext}>Article suivant →</button>
  </section>
}

function AccountResources({id}){
  const [open,setOpen]=useState(false),[resources,setResources]=useState(null),[error,setError]=useState('')
  useEffect(()=>{
    if(!open||resources)return
    let current=true;setError('')
    get('task-resources',{id}).then(r=>{if(current)setResources(r)}).catch(e=>{if(current)setError(e.message)})
    return ()=>{current=false}
  },[open,id,resources])
  return <details className="sh-source" onToggle={e=>{if(e.target===e.currentTarget)setOpen(e.currentTarget.open)}}><summary>Fond et prompts du compte</summary>
    {error?<p role="alert">{error}</p>:!resources?<p>Chargement…</p>:<>
    {safeUrl(resources.background)&&<a href={resources.background} target="_blank" rel="noreferrer">Ouvrir le fond photo ↗</a>}
    {resources.front&&<><h4>Vue de face</h4><p>{resources.front}</p></>}{resources.back&&<><h4>Vue de dos</h4><p>{resources.back}</p></>}
    {!resources.front&&!resources.back&&!resources.background&&<p>Aucun fond ou prompt enregistré pour ce compte.</p>}</>}</details>
}
function Task({row,login,tray,onLock,onSaved,onNext,watchSince,priceRevision,onPriceChecked,retained}){
  const [info,setInfo]=useState(null),[loadError,setLoadError]=useState(''),[revision,setRevision]=useState(0),[receipt,setReceipt]=useState(null)
  const [price,setPrice]=useState(tray.price??''),[busy,setBusy]=useState(false),[phase,setPhase]=useState(''),[error,setError]=useState('')
  const [importing,setImporting]=useState(false),[checkMessage,setCheckMessage]=useState('')
  const manualCheck=useRef(null)
  const [,paint]=useState(0),items=useRef(tray.files),locked=useRef(false),live=useRef(true)
  function change(files){items.current=files;tray.files=files;paint(x=>x+1)}
  useEffect(()=>{live.current=true;return()=>{live.current=false;manualCheck.current?.abort()}},[])
  useEffect(()=>{
    let current=true
    get('task',{id:row.id,resources:'lazy'}).then(r=>{if(current){setInfo(r);setLoadError('');setPrice(tray.price??r.price??'');if(r.draft)setReceipt(r.draft)}})
      .catch(e=>{if(current)setLoadError(e.message)})
    return ()=>{current=false}
  },[row.id,revision,tray,priceRevision])
  useEffect(()=>{
    if(receipt?.status!=='running')return
    const timer=setTimeout(()=>setRevision(n=>n+1),6000)
    return ()=>clearTimeout(timer)
  },[receipt?.status,revision])
  useEffect(()=>{
    if(watchSince===undefined||!info||Date.parse(info.product.last_checked_at)>(Date.parse(watchSince)||0))return
    const timer=setInterval(()=>setRevision(n=>n+1),15000)
    const stop=setTimeout(()=>clearInterval(timer),180000)
    return ()=>{clearInterval(timer);clearTimeout(stop)}
  },[watchSince,info?.product.last_checked_at,!!info])
  async function recheck(){
    if(manualCheck.current)return
    const control=new AbortController()
    manualCheck.current=control;setError('')
    try{await awaitPriceCheck(row.id,requestPriceCheck,readPriceCheck,control.signal,setCheckMessage)}
    catch(e){if(live.current&&e.name!=='AbortError')setError(e.message)}
    finally{manualCheck.current=null;if(live.current){setCheckMessage('');onPriceChecked()}}
  }
  async function finish(e){
    e?.preventDefault()
    if(locked.current||importing)return
    if(!row.submitted_at&&!receipt&&(retained||!info||info.rule_reason||info.rule_warning||sizeState(info.product,row.size_label)))return
    locked.current=true;setBusy(true);onLock(true);setError('')
    try{
      let photos=[]
      if(!row.submitted_at&&!receipt){
        const entries=items.current.slice()
        if(!entries.length)throw Error('Ajoute au moins une photo.')
        setPhase('Contrôle du prix SHEIN…')
        const fresh=await get('task',{id:row.id,resources:'lazy'})
        if(fresh.sku!==row.sku||fresh.size!==row.size_label)throw Error('Cette attribution a changé. Les photos restent dans la fiche ouverte.')
        setInfo(fresh)
        if(fresh.draft){setReceipt(fresh.draft);onPriceChecked();return}
        const reason=fresh.rule_warning||fresh.rule_reason||sizeState(fresh.product,row.size_label)
        if(reason||!(fresh.verified_purchase_price>0)){
          onPriceChecked()
          throw Error(reason||'Le prix SHEIN pour cette taille reste à confirmer.')
        }
        let cursor=0,count=entries.filter(a=>a.upload).length
        const update=()=>{if(live.current)setPhase('Envoi des photos · '+count+' / '+entries.length)}
        update()
        const jobs=Array.from({length:Math.min(3,entries.length)},async()=>{
          while(cursor<entries.length){
            const item=entries[cursor++]
            if(item.upload)continue
            item.upload=await uploadListingPhoto(item.file,body=>post('task-upload',{id:row.id,type:body.type,size:body.size}))
            count++;update()
          }
        })
        const results=await Promise.allSettled(jobs),failed=results.find(r=>r.status==='rejected')
        if(failed)throw failed.reason
        photos=entries.map(item=>item.upload)
      }
      setPhase('Rédaction de la bio…')
      const result=await post('task-submit',{id:row.id,price,photos})
      if(live.current){setReceipt(result);change([]);onSaved(row,result)}
    }catch(e){if(live.current)setError(e.message)}finally{locked.current=false;onLock(false);if(live.current){setBusy(false);setPhase('')}}
  }
  if(!info)return <section className="sh-focus sh-empty" aria-live="polite">{loadError?<><p role="alert">{loadError}</p><button onClick={()=>setRevision(n=>n+1)}>Réessayer</button></>:'Ouverture de la fiche…'}</section>
  const warning=sizeState(info.product,row.size_label)
  const refs=mergeGalleryPhotos([info.product.photo_url],info.product.photos)
  const cover=imageOf(info.product)
  return <article className="sh-focus">
    <header className="sh-product">{cover&&<a href={cover} target="_blank" rel="noreferrer"><img src={cover} alt="" referrerPolicy="no-referrer"/></a>}
      <div><p className="sh-account-name">{login}</p><h2>{info.product.title||row.sku}</h2><div className="sh-tags"><strong>Taille {row.size_label}</strong><code>{row.sku}</code></div></div></header>
    {loadError&&<p role="alert">{loadError}</p>}
    {retained&&<p className="sh-warning" role="status">Cette robe est sortie de la file. Tes photos restent dans cette fiche ouverte.</p>}
    {info.rule_warning&&<p className="sh-warning" role="status">Contrôle SHEIN pour la taille {row.size_label} · {info.rule_warning}</p>}
    {!!info.measure_conflicts?.length&&<details className="sh-warning"><summary>Mesures contradictoires pour cette taille · écartées de la bio</summary>
      {info.measure_conflicts.map(m=><p key={m.name}>{m.name} · {m.values.join(' / ')}</p>)}</details>}
    {receipt?<DraftCopy draft={receipt} onRetry={finish} onNext={onNext} busy={busy} row={row}/>:row.submitted_at?<p role="status">Lecture du brouillon…</p>:
    <form className="sh-editor" onSubmit={finish}>
      <PreparationPhotos items={items} change={change} disabled={busy} onImporting={value=>{setImporting(value);onLock(value||locked.current)}} title={info.product.title||row.sku} destination={login+' · Taille '+row.size_label+' · '+row.sku}/>
      {(warning||info.rule_reason==='unverified')&&<div className="sh-warning"><p>{warning||'Le prix SHEIN de cette taille doit être confirmé.'} Tu peux déjà déposer tes photos.</p>
        {checkMessage?<p role="status">{checkMessage}</p>:
        <button type="button" disabled={busy} onClick={recheck}>Revérifier cette fiche sur SHEIN</button>}</div>}
      <div className="sh-save"><label>Prix de vente (€)<input type="number" step=".01" min=".01" max="99999.99" required value={price} disabled={busy}
        onChange={e=>{tray.price=e.target.value;setPrice(e.target.value)}}/></label>
        <button className="sh-primary" disabled={busy||importing||retained||!!warning||!!info.rule_reason||!!info.rule_warning||!items.current.length}>{busy?phase:importing?'Import de la photo…':'Enregistrer et rédiger l’annonce'}</button></div>
    </form>}
    {error&&<p role="alert">{error}</p>}
    <details className="sh-source"><summary>Photos SHEIN <span>{refs.length}</span></summary>
      <div className="sh-references">{refs.map((url,i)=><a key={url} href={url} target="_blank" rel="noreferrer"><img src={url} alt={'Vue fournisseur '+(i+1)} loading="lazy" referrerPolicy="no-referrer"/></a>)}</div>
      {safeUrl(info.product.supplier_url)&&<a href={info.product.supplier_url} target="_blank" rel="noreferrer">Ouvrir la fiche SHEIN ↗</a>}</details>
    <AccountResources id={row.id}/>
  </article>
}

export default function SheinPreparations({initialAccount='',initialOrder=''}){
  const [stored,setStored]=usePersistedState('shein-preparation-account','')
  const [account,setAccount]=useState(initialAccount||stored),[order,setOrder]=useState(initialOrder),[stage,setStage]=useState('pending'),[page,setPage]=useState(0)
  const [list,setList]=useState(null),[id,setId]=useState(''),[revision,setRevision]=useState(0),[error,setError]=useState(''),[busy,setBusy]=useState(false)
  const [mobileList,setMobileList]=useState(false),[notice,setNotice]=useState('')
  const focus=useRef(null)
  useEffect(()=>{
    function guard(event){
      if(event.defaultPrevented||!acceptsPhotoDrag(event.dataTransfer))return
      event.preventDefault()
      if(event.type==='drop')setNotice('Ouvre un article dans « À préparer » pour y déposer tes photos.')
    }
    window.addEventListener('dragover',guard);window.addEventListener('drop',guard)
    return ()=>{window.removeEventListener('dragover',guard);window.removeEventListener('drop',guard)}
  },[])
  const trays=useRef(new Map())
  const [lotCheck,setLotCheck]=useState(null)
  const pendingLot=stage==='pending'&&order&&list?.requestOrder===order&&list?.requestAccount===account&&(list?.order?.pending>0||list?.order?.blocked>0)
  useEffect(()=>{
    if(!pendingLot)return
    let current=true
    post('refresh-preparation-lot',{account,lot:order}).then(r=>{if(current)setLotCheck({order,account,...r})})
      .catch(()=>{if(current)setLotCheck({order,account,error:'Le contrôle anticipé des prix n’a pas pu démarrer.'})})
    return ()=>{current=false}
  },[account,order,!!pendingLot])
  const activeCheck=order&&lotCheck?.order===order&&lotCheck?.account===account?lotCheck:null
  const waiting=stage==='pending'&&(list?.waitingLots?.length>0||list?.blocked>0||!!order&&list?.order?.assigned<list?.order?.requested)
  useEffect(()=>{
    let timer
    function refresh(){
      clearTimeout(timer)
      if(!document.hidden)timer=setTimeout(()=>setRevision(n=>n+1),100)
    }
    document.addEventListener('visibilitychange',refresh)
    window.addEventListener('focus',refresh)
    const interval=stage==='pending'?setInterval(refresh,waiting?20000:60000):null
    return ()=>{clearInterval(interval);clearTimeout(timer);document.removeEventListener('visibilitychange',refresh);window.removeEventListener('focus',refresh)}
  },[stage,waiting])
  useEffect(()=>{if(initialAccount){setAccount(initialAccount);setOrder(initialOrder);setId('');setStage('pending');setPage(0)}},[initialAccount,initialOrder])
  useEffect(()=>{
    let live=true;setError('')
    get('tasks',{account,page:String(page),stage,...(order?{lot:order}:{})}).then(r=>{
      if(!live)return
      const last=Math.max(0,Math.ceil(r.total/24)-1)
      if(page>last)setPage(last)
      else{setList({...r,requestAccount:account,requestOrder:order,page,stage});if(r.account)setStored(r.account)}
    }).catch(e=>{if(live)setError(e.message)})
    return ()=>{live=false}
  },[account,order,page,stage,revision,setStored])
  const active=list?.account,group=list?.groups.find(a=>a.remote_id===active),login=group?.login||active
  const loaded=list&&list.requestAccount===account&&list.requestOrder===order&&list.stage===stage&&list.page===page
  const rows=loaded?list.rows:[]
  const scope=JSON.stringify([active,account,order,stage,page])
  const last=focus.current?.scope===scope?focus.current.row:null,previousTray=last&&trays.current.get(trayKey(last))
  const retained=!!(loaded&&stage==='pending'&&previousTray&&(busy||previousTray.files.length||previousTray.price!=null)&&
    !rows.some(r=>trayKey(r)===trayKey(last)))
  const row=retained?last:rows.find(r=>r.id===id)||rows[0]
  if(row){
    focus.current={scope,row}
    if(!trays.current.has(trayKey(row)))trays.current.set(trayKey(row),{files:[]})
  }else if(loaded)focus.current=null
  function chooseAccount(value){if(order)window.location.hash=preparationLink(value);setOrder('');setAccount(value);setStage('pending');setId('');setPage(0);setNotice('');setMobileList(false)}
  function chooseStage(value){setStage(value);setPage(0);setId('');setNotice('');setMobileList(false)}
  function saved(r,result){setId(r.id);setPage(0);setStage('submitted');setNotice(result.status==='error'?'Photos enregistrées. La rédaction peut être reprise ci-dessous.':'Photos enregistrées sur '+login+'.');setRevision(n=>n+1)}
  return <main className="sh-prep sh-work"><header className="sh-heading"><div><h1>Articles à préparer</h1><p>Prépare les photos et le texte de chaque annonce par compte.</p></div>
    <button className="sh-secondary" onClick={()=>setRevision(n=>n+1)} disabled={busy}>Actualiser</button></header>
    {error&&<p role="alert">{error}</p>}{notice&&<p className="sh-notice" role="status">{notice}</p>}
    {group&&<div className="sh-toolbar"><label>Compte<select disabled={busy} aria-label="Compte" value={account||active} onChange={e=>chooseAccount(e.target.value)}>
      {list.groups.map(a=><option key={a.remote_id} value={a.remote_id}>{a.login||a.remote_id}{a.count?' · '+a.count+' à préparer':''}</option>)}</select></label>
      <div className="sh-stages" role="group" aria-label="État des articles">{[['pending','À préparer',list.order?.pending??group.count],['submitted','Photos déposées',list.submitted]].map(([key,label,count])=>
        <button key={key} disabled={busy} aria-pressed={stage===key} onClick={()=>chooseStage(key)}>{label} <span>{count}</span></button>)}</div></div>}
    {order&&<div className="sh-lot"><span><strong>Articles de cette répartition</strong>{loaded&&list.order&&' · '+list.order.assigned+' sur '+list.order.requested+' attribués'}</span><a href={preparationLink(account)} onClick={()=>chooseAccount(account)}>Voir toute la file</a></div>}
    {loaded&&stage==='pending'&&list.waitingLots?.length>0&&<section aria-label="Répartitions en attente">
      <h2>Répartitions en attente</h2>
      {list.waitingLots.map(lot=><Shortage key={lot.lot} order={lot}>
        {!order&&<a href={preparationLink(active,lot.lot)}>Suivre ce lot →</a>}
      </Shortage>)}
    </section>}
    {stage==='pending'&&loaded&&<PhotoRobot key={[active,order,page].join('/')} rows={rows} getTask={id=>get('task',{id,resources:'lazy'})} getResources={getTaskResources} requestPriceCheck={requestPriceCheck} readPriceCheck={readPriceCheck}
      onTaskChecked={()=>setRevision(n=>n+1)}/>}
    {activeCheck?.error&&<p role="status">{activeCheck.error}</p>}
    {!!Object.keys(activeCheck?.watching||{}).length&&stage==='pending'&&<p role="status" className="text-sm">Contrôle anticipé demandé pour les prix du lot à actualiser.</p>}
    {!loaded&&!error&&<p className="sh-empty" role="status">Chargement des articles…</p>}
    {loaded&&stage==='pending'&&list.blocked>0&&<p className="sh-notice" role="status">{list.blocked} {list.blocked>1?'articles hors de la file':'article hors de la file'} · critères SHEIN non remplis ou prix à confirmer.</p>}
    {loaded&&!rows.length&&!retained&&<div className="sh-empty"><h2>{group?(stage==='pending'?(list.waitingLots?.length?'Les articles apparaîtront ici dès leur attribution.':list.blocked>0?'Aucun article éligible à préparer pour le moment.':order?(list.order?.assigned<list.order?.requested?'La répartition attend des articles éligibles.':'Tous les articles de cette répartition ont été traités.'):'Tous les articles de ce compte sont à jour.'):'Aucune photo déposée pour ce compte.'):'Aucun compte disponible.'}</h2>
      {group&&stage==='pending'&&list.submitted>0&&<button onClick={()=>chooseStage('submitted')}>Voir les photos déposées</button>}</div>}
    {row&&<div className="sh-layout"><aside className={'sh-queue'+(mobileList?' sh-expanded':'')}>
      <div className="sh-queue-head"><h2>{stage==='pending'?'File du compte':'Articles traités'}</h2><span>{list.total}</span>
        <button type="button" className="sh-mobile-toggle" aria-expanded={mobileList} onClick={()=>setMobileList(!mobileList)}>{mobileList?'Fermer':'Changer d’article'}</button></div>
      <div className="sh-queue-body">{rows.map(r=><button type="button" key={r.id} disabled={busy} className="sh-queue-item" aria-pressed={r.id===row.id}
        onClick={()=>{focus.current=null;setId(r.id);setMobileList(false);setNotice('')}}>
        {imageOf(r.product)?<img src={imageOf(r.product)} alt="" loading="lazy" referrerPolicy="no-referrer"/>:<span className="sh-no-photo" aria-label="Photo fournisseur manquante">◇</span>}
        <span><strong>{r.product?.title||r.sku}</strong><small>Taille {r.size_label} · {r.sku}</small>{r.submitted_at&&draftStatus[r.draft_status]&&<em>{draftStatus[r.draft_status]}</em>}</span></button>)}
      {list.total>24&&<nav aria-label="Pages des préparations"><button disabled={busy||!page} onClick={()=>setPage(n=>n-1)}>←</button><span>{page+1} / {Math.ceil(list.total/24)}</span><button disabled={busy||(page+1)*24>=list.total} onClick={()=>setPage(n=>n+1)}>→</button></nav>}</div>
    </aside><Task key={trayKey(row)} row={row} login={login} watchSince={activeCheck?.watching?.[row.id]} priceRevision={revision} onPriceChecked={()=>setRevision(n=>n+1)}
      tray={trays.current.get(trayKey(row))} retained={retained} onLock={setBusy} onSaved={saved} onNext={()=>chooseStage('pending')}/></div>}
  </main>
}
