import {useCallback,useEffect,useRef,useState,useSyncExternalStore} from 'react'
import {catalogRequest} from '../lib/api'
import {queuePreparation,recoverPreparation,retryIntake,watchIntake} from '../lib/batchIntake'
import {safeUrl} from '../lib/fulfillment'
import {usePersistedState} from '../lib/usePersistedState'
import PreparationPhotos,{acceptsPhotoDrag} from './PreparationPhotos'
import TitleAiNotice from './TitleAiNotice'
import PhotoRobot,{forgetChainTried} from './PhotoRobot'
import MusePhotos from './MusePhotos'
import MoreMenu from './MoreMenu'
import {museStore} from '../lib/musePhotos.js'
import {requestPhotoExtension} from '../lib/chatPhotoExtension'
import {samePhoto} from '../lib/dressViews'
import {mergeGalleryPhotos} from '../../tools/shein-collector/photos.mjs'
import {preparationLink} from './PreparationGoals'
import {Shortage} from './SupplierRules'
export {default as PreparationGoals} from './PreparationGoals'
import {readViewCache,viewCacheEpoch,writeViewCache} from '../lib/viewCache'
import SmallPhoto from './SmallPhoto'
import './SheinPreparations.css'

const get=(view,fields={})=>catalogRequest('GET',undefined,'?'+new URLSearchParams({view,...fields}))
// Every account's robes to prepare, account after account, for one continuous generation run.
// accept: robes the robot can still send. Only those count toward the 50, so an already tried page never hides the next ones.
async function loadAllRows(accept=()=>true){
  // Une seule lecture pour tous les comptes. Si tout ce qu'elle renvoie a déjà été essayé et qu'il en reste
  // au-delà, on revient à la lecture compte par compte, qui va plus loin.
  const all=await get('tasks-all'),ready=all.rows.filter(accept)
  if(ready.length||all.total<=all.rows.length)return ready.slice(0,50)
  const first=await get('tasks',{stage:'pending'}),rows=[]
  for(const group of first.groups.filter(g=>g.count>0&&!g.unavailable)){
    for(let page=0;page<20;page++){
      const list=await get('tasks',{stage:'pending',account:group.remote_id,page:String(page)})
      // The account became unavailable meanwhile: its articles wait to be moved, never generated.
      if(list.account!==group.remote_id||list.groups?.find(g=>g.remote_id===group.remote_id)?.unavailable)break
      rows.push(...list.rows.filter(accept))
      if(!list.rows.length||(page+1)*24>=list.total||rows.length>=50)break
    }
    if(rows.length>=50)break
  }
  return rows
}
const getTaskResources=id=>get('task-resources',{id})
const getTaskViews=id=>get('task-views',{id})
const post=(action,body)=>catalogRequest('POST',{...body,action})
const trayKey=row=>JSON.stringify([row.id,row.sku,row.size_label])
const draftStatus={ready:'Brouillon prêt',review:'Brouillon à compléter',error:'Rédaction à reprendre',running:'Rédaction en cours',interrupted:'Rédaction interrompue',absent:'Brouillon supprimé',transferred:'Transmis'}
const imageOf=p=>safeUrl(p?.photo_url)||safeUrl(p?.first_photo)||safeUrl(p?.photos?.[0])
const fileWord=n=>n+' photo'+(n>1?'s':'')
function DraftCopy({draft,onRetry,onNext,busy,row}){
  return <section className="sh-copy" aria-label="Brouillon enregistré">
    <div className="sh-section-head"><h3>{draftStatus[draft.status]||'Photos enregistrées'}</h3>
      {row.can_open_draft&&<a href={'#annonces?'+new URLSearchParams({account:row.account,draft:row.id})}>Modifier le brouillon ↗</a>}</div>
    {!!draft.previews?.length&&<div><h4>{fileWord(draft.previews.length)} déposée{draft.previews.length>1?'s':''}</h4>
      <ol className="sh-film">{draft.previews.filter(item=>item.url).map(({photo,url},i)=><li key={photo.path}>
        <a href={url} target="_blank" rel="noreferrer"><img src={url} loading="lazy" alt={'Photo '+(i+1)+' de '+row.sku}/></a>
        <span className="sh-photo-index">{i===0?'Couverture':i+1}</span></li>)}</ol></div>}
    {draft.writing&&<p className="text-xs text-slate-500">{draft.writing.local?'Rédaction locale · 0 $':draft.writing.cached?'Description réutilisée · 0 jeton supplémentaire':draft.writing.model+(draft.writing.input!=null?' · '+draft.writing.input+' jetons envoyés · '+draft.writing.output+' reçus':' · consommation non communiquée')}</p>}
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
// Only the front and back views go to ChatGPT. The automatic choice can be corrected here; it is kept for every account.
function SupplierPhotos({id,refs,children}){
  const [open,setOpen]=useState(false),[views,setViews]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState('')
  useEffect(()=>{
    if(!open)return
    let current=true
    get('task-views',{id,peek:'1'}).then(v=>{if(current)setViews(v)}).catch(e=>{if(current)setError(e.message)})
    return ()=>{current=false}
  },[open,id])
  async function choose(patch){
    if(busy)return
    const next={front:views.front,back:views.back,...patch}
    if(patch.front&&samePhoto(patch.front,next.back))next.back=null
    if(patch.back&&samePhoto(patch.back,next.front))return setError('Choisis d’abord une autre photo de face.')
    setBusy(true);setError('')
    try{setViews(await post('dress-views',{id,...next}))}catch(e){setError(e.message)}finally{setBusy(false)}
  }
  const tag=url=>samePhoto(url,views?.front)?'Face':samePhoto(url,views?.back)?'Dos':''
  return <details className="sh-source" onToggle={e=>{if(e.target===e.currentTarget)setOpen(e.currentTarget.open)}}><summary>Photos SHEIN <span>{refs.length}</span></summary>
    {views&&<p>Seules la face et le dos partent à ChatGPT, avec le fond du compte.{views.by==='usual'?' Choix provisoire : il sera vérifié au lancement.':''}{!views.back&&' Aucune photo de dos choisie.'}</p>}
    <div className="sh-references">{refs.map((url,i)=><div key={url} className="sh-view"><a href={url} target="_blank" rel="noreferrer"><img src={url} alt={'Vue fournisseur '+(i+1)} loading="lazy" referrerPolicy="no-referrer"/></a>
      {views&&['Face','Dos'].map(name=><button key={name} type="button" disabled={busy} aria-pressed={tag(url)===name} aria-label={name+' : photo '+(i+1)}
        onClick={()=>tag(url)!==name&&choose(name==='Face'?{front:url}:{back:url})}>{name}</button>)}</div>)}</div>
    {error&&<p role="alert">{error}</p>}{children}</details>
}
// One wrong article: remove it, replace it or move it, without touching the rest of the queue.
function TaskActions({row,actions,disabled,hasPhotos=false}){
  const [to,setTo]=useState(''),[size,setSize]=useState(''),[running,setRunning]=useState(''),[message,setMessage]=useState(''),[ask,setAsk]=useState(''),[moving,setMoving]=useState(false)
  const others=actions.accounts.filter(a=>a.remote_id!==row.account)
  async function run(kind,fn){
    if(running)return
    setRunning(kind);setMessage('')
    try{await fn()}catch(e){setMessage(e.message)}finally{setRunning('')}
  }
  function confirm(kind,fn){setAsk('');return run(kind,fn)}
  return <div className="sh-task-actions" style={{display:'flex',flexWrap:'wrap',gap:'.4rem .8rem',alignItems:'center',fontSize:'.82rem',margin:'.4rem 0 .6rem'}}>
    <MoreMenu label="Autres actions pour cette robe">
      <button type="button" disabled={disabled||!!running} aria-expanded={ask==='remove'} onClick={()=>setAsk(ask==='remove'?'':'remove')}>{running==='remove'?'Retrait…':'Supprimer la robe'}</button>
      {(row.problem==='staged'||row.images_generated&&!hasPhotos)&&!row.blocked&&<button type="button" disabled={disabled||!!running} aria-expanded={ask==='redo'} onClick={()=>setAsk(ask==='redo'?'':'redo')}>{running==='redo'?'Remise en file…':row.problem==='staged'?'Supprimer les photos et refaire':'Refaire la génération'}</button>}
      {actions.canAllocate&&<button type="button" disabled={disabled||!!running||hasPhotos} title={hasPhotos?'Cette fiche a déjà des photos : retire-les avant de la remplacer.':undefined} onClick={()=>run('replace',()=>actions.replace(row))}>{running==='replace'?'Remplacement…':'Remplacer par un autre article'}</button>}
      {actions.canAllocate&&others.length>0&&<button type="button" aria-expanded={moving} onClick={()=>setMoving(!moving)}>Déplacer vers un autre compte</button>}
    </MoreMenu>
    {moving&&actions.canAllocate&&others.length>0&&<div className="sh-notice" role="group" aria-label="Déplacer vers un autre compte" style={{flexBasis:'100%'}}>
      <div style={{display:'flex',flexWrap:'wrap',gap:'.4rem',alignItems:'end'}}>
        <label>Compte <select value={to} onChange={e=>setTo(e.target.value)}><option value="">Choisir…</option>{others.map(a=><option key={a.remote_id} value={a.remote_id}>{a.login||a.remote_id}</option>)}</select></label>
        <label>Taille <input value={size} maxLength={80} placeholder="Taille du compte" onChange={e=>setSize(e.target.value)} style={{maxWidth:'8rem'}}/></label>
        <button type="button" className="sh-secondary" disabled={disabled||!!running||!to||hasPhotos} onClick={()=>run('move',()=>actions.move(row,to,size.trim()||null))}>{running==='move'?'Déplacement…':'Déplacer'}</button>
        <button type="button" style={{textDecoration:'underline'}} onClick={()=>setMoving(false)}>Annuler</button></div>
      <small>{hasPhotos?'Cette fiche a déjà des photos : retire-les d’abord, ou retire l’article de la file puis répartis-le sur l’autre compte.':'Seul un article sans photo peut être déplacé. Sans taille saisie, la taille enregistrée du compte est utilisée.'}</small></div>}
    {/* Asked on the page: the browser can silence its own confirm windows, and the click would then do nothing. */}
    {ask&&!running&&<div className="sh-notice" role="group" aria-label="Confirmation" style={{flexBasis:'100%',display:'flex',flexWrap:'wrap',gap:'.5rem .8rem',alignItems:'center'}}>
      <span>{ask==='redo'?(row.problem==='staged'?'Les photos actuelles sont perdues et la robe':'La robe n’est plus marquée comme générée et')+' repasse dans « À préparer ».':'La robe quitte la file de ce compte'+(hasPhotos?' avec ses photos':'')+'.'}</span>
      {ask==='redo'?<button type="button" className="sh-secondary" disabled={disabled} onClick={()=>confirm('redo',()=>actions.redo(row))}>Oui, refaire</button>:<>
        <button type="button" className="sh-secondary" disabled={disabled} onClick={()=>confirm('remove',()=>actions.remove(row,false))}>Oui, supprimer</button>
        <button type="button" className="sh-secondary" disabled={disabled} onClick={()=>confirm('remove',()=>actions.remove(row))}>Supprimer et ne plus la proposer à ce compte</button></>}
      <button type="button" style={{textDecoration:'underline'}} onClick={()=>setAsk('')}>Annuler</button></div>}
    {message&&<small role="alert">{message}</small>}
  </div>
}

function ExcludedActions({item,actions,disabled}){
  const [running,setRunning]=useState(false),[message,setMessage]=useState('')
  const row={id:item.id,sku:item.sku,size_label:item.size}
  async function run(fn){
    if(running)return
    setRunning(true);setMessage('')
    try{await fn(row)}catch(e){setMessage(e.message)}finally{setRunning(false)}
  }
  return <span style={{display:'inline-flex',gap:'.5rem',alignItems:'center'}}>
    <button type="button" style={{textDecoration:'underline'}} disabled={disabled||running} onClick={()=>run(r=>actions.remove(r))}>Retirer</button>
    {actions.canAllocate&&<button type="button" style={{textDecoration:'underline'}} disabled={disabled||running} onClick={()=>run(actions.replace)}>Remplacer</button>}
    {message&&<small role="alert">{message}</small>}</span>
}

function Task({row,login,tray,onLock,onQueue,onSaved,onNext,priceRevision,focusDrop,retained,actions}){
  const [info,setInfo]=useState(null),[loadError,setLoadError]=useState(''),[revision,setRevision]=useState(0),[receipt,setReceipt]=useState(null)
  const [price,setPrice]=useState(tray.price??''),[busy,setBusy]=useState(false),[phase,setPhase]=useState(''),[error,setError]=useState('')
  const [importing,setImporting]=useState(false)
  const form=useRef(null),focusedDrop=useRef(false)
  const [,paint]=useState(0),items=useRef(tray.files),locked=useRef(false),live=useRef(true)
  function change(files){items.current=files;tray.files=files;paint(x=>x+1)}
  useEffect(()=>{live.current=true;return()=>{live.current=false}},[])
  useEffect(()=>{
    let current=true
    get('task',{id:row.id,resources:'lazy',photos:'staged'}).then(r=>{if(current){
      if(r.stagedPhotos?.length){
        const links=new Map(r.stagedPhotos.map(({photo,url})=>[photo.path,url]))
        const known=new Set(items.current.map(item=>item.upload?.path))
        const refreshed=items.current.map(item=>links.has(item.upload?.path)?{...item,url:links.get(item.upload.path)}:item)
        if(!tray.staged)for(const {photo,url} of r.stagedPhotos)if(!known.has(photo.path))refreshed.push({id:photo.path,upload:photo,url})
        tray.staged=true
        change(refreshed)
      }
      setInfo(r);setLoadError('');setPrice(tray.price??r.price??'');if(r.draft)setReceipt(r.draft)}})
      .catch(e=>{if(current)setLoadError(e.message)})
    return ()=>{current=false}
  },[row.id,revision,tray,priceRevision])
  useEffect(()=>{
    if(receipt?.status!=='running')return
    const timer=setTimeout(()=>setRevision(n=>n+1),6000)
    return ()=>clearTimeout(timer)
  },[receipt?.status,revision])
  function enqueue(entries,urls=[]){
    if(locked.current || importing)throw Error('Un dépôt est déjà en cours.')
    if(retained||!info||info.rule_reason||info.rule_warning)throw Error(info?.rule_warning||'Cette attribution a changé.')
    if(!/^\d{1,5}(\.\d{1,2})?$/.test(String(price).replace(',','.')) || Number(String(price).replace(',','.'))<=0){
      change(entries)
      throw Error('Renseigne un prix de vente valide avant de déposer les photos.')
    }
    if(!entries.length&&!urls.length)throw Error('Ajoute au moins une photo.')
    try{onQueue(row,String(price).replace(',','.'),entries,urls)}
    catch(error){change(entries);throw error}
    locked.current=true
  }
  useEffect(()=>{
    if(!focusDrop||!info||receipt||focusedDrop.current)return
    const button=form.current?.querySelector('.sh-drop')
    if(button){
      focusedDrop.current=true
      button.focus({preventScroll:true})
      button.scrollIntoView?.({block:'nearest'})
    }
  },[focusDrop,info,receipt])
  async function finish(e){
    e?.preventDefault()
    if(locked.current||importing)return
    if(!row.submitted_at&&!receipt){
      try{enqueue(items.current)}catch(error){setError(error.message)}
      return
    }
    locked.current=true;setBusy(true);onLock(true);setError('')
    try{
      setPhase('Rédaction de la bio…')
      const result=await post('task-submit',{id:row.id,price,photos:[]})
      if(live.current){setReceipt(result);change([]);onSaved(row,result)}
    }catch(e){if(live.current)setError(e.message)}finally{locked.current=false;onLock(false);if(live.current){setBusy(false);setPhase('')}}
  }
  if(!info)return <section className="sh-focus sh-empty" aria-live="polite">{loadError?<><p role="alert">{loadError}</p><button onClick={()=>setRevision(n=>n+1)}>Réessayer</button></>:'Ouverture de la fiche…'}</section>
  const refs=mergeGalleryPhotos([info.product.photo_url],info.product.photos)
  const cover=imageOf(info.product),models=refs.length?refs.slice(0,2):cover?[cover]:[]
  return <article className="sh-focus">
    <header className="sh-product"><div><p className="sh-account-name">{login}</p><h2>{info.product.title||row.sku}</h2><div className="sh-tags"><strong>Taille {row.size_label}</strong><code>{row.sku}</code></div></div></header>
    {actions&&!row.submitted_at&&!receipt&&!retained&&<TaskActions row={row} actions={actions} disabled={busy||importing} hasPhotos={!!tray?.files?.length}/>}
    {loadError&&<p role="alert">{loadError}</p>}
    {retained&&<p className="sh-warning" role="status">Cette robe est sortie de la file. Tes photos restent dans cette fiche ouverte.</p>}
    {Number.isFinite(info.recorded_purchase_price)&&<p className="text-sm">Prix d’achat retenu pour {row.size_label} · {info.recorded_purchase_price.toLocaleString('fr-FR',{style:'currency',currency:'EUR'})}</p>}
    {info.rule_warning&&<p className="sh-warning" role="status">Répartition · taille {row.size_label} · {info.rule_warning}</p>}
    {!!info.measure_conflicts?.length&&<details className="sh-warning"><summary>Mesures contradictoires pour cette taille · écartées de la bio</summary>
      {info.measure_conflicts.map(m=><p key={m.name}>{m.name} · {m.values.join(' / ')}</p>)}</details>}
    {receipt?<DraftCopy draft={receipt} onRetry={finish} onNext={onNext} busy={busy} row={row}/>:row.submitted_at?<p role="status">Lecture du brouillon…</p>:
    <form ref={form} className="sh-editor" onSubmit={finish}>
      <div className="sh-shots">{models.map((url,i)=><a key={url} className="sh-model" href={url} target="_blank" rel="noreferrer"><img src={url} alt={'Modèle SHEIN, photo '+(i+1)} referrerPolicy="no-referrer"/><span>Modèle SHEIN</span></a>)}
      <PreparationPhotos showSend={false} items={items} change={change} disabled={busy||importing} onBatchDrop={enqueue} onImporting={value=>{setImporting(value);onLock(value||locked.current)}} title={info.product.title||row.sku} destination={login+' · Taille '+row.size_label+' · '+row.sku}/></div>
      <div className="sh-save"><label>Prix de vente (€)<input type="number" step=".01" min=".01" max="99999.99" required value={price} disabled={busy}
        onChange={e=>{tray.price=e.target.value;setPrice(e.target.value)}}/></label>
        <button className="sh-primary" disabled={busy||importing||retained||!!info.rule_reason||!!info.rule_warning||!items.current.length}>{busy?phase:importing?'Import de la photo…':'Enregistrer et passer au suivant'}</button></div>
    </form>}
    {error&&<p role="alert">{error}</p>}
    <SupplierPhotos id={row.id} refs={refs}>
      {safeUrl(info.product.supplier_url)&&<a href={info.product.supplier_url} target="_blank" rel="noreferrer">Ouvrir la fiche SHEIN ↗</a>}</SupplierPhotos>
    <AccountResources id={row.id}/>
  </article>
}

export default function SheinPreparations({initialAccount='',initialOrder='',owner=''}){
  const [stored,setStored]=usePersistedState('shein-preparation-account','')
  // Qui fait les photos sur cet appareil : l'extension ChatGPT (comme avant) ou Muse (un compte, tous les comptes, ou départ automatique).
  const [savedEngine,setEngine]=usePersistedState('photo-engine','chatgpt'),engine=savedEngine==='muse'?'muse':'chatgpt'
  const museRun=useSyncExternalStore(museStore.subscribe,museStore.get),museBusy=museRun.busy||museRun.chain
  const [account,setAccount]=useState(initialAccount||stored),[order,setOrder]=useState(initialOrder),[stage,setStage]=useState('pending'),[page,setPage]=useState(0)
  const [list,setList]=useState(null),[id,setId]=useState(''),[revision,setRevision]=useState(0),[error,setError]=useState(''),[taskBusy,setBusy]=useState(false)
  const [clearing,setClearing]=useState(false),[clearError,setClearError]=useState(''),[gone,setGone]=useState(null)
  const busy=taskBusy||clearing
  const [mobileList,setMobileList]=useState(false),[notice,setNotice]=useState('')
  const focus=useRef(null),advanceFocus=useRef(false)
  const [transfers,setTransfers]=useState([]),[queueReady,setQueueReady]=useState(false)
  const reserved=useRef(new Set())
  // Une robe dont les photos manuelles sont en cours de dépôt ne part pas en génération automatique.
  const hiddenIds=useRef(new Set())
  // Déjà déposées ou déjà générées : écartées avant la limite de 50, pour ne pas cacher les robes suivantes.
  const allRows=useCallback(accept=>loadAllRows(r=>(accept?accept(r):true)&&!r.submitted_at&&!r.images_generated&&!hiddenIds.current.has(r.id)),[])
  useEffect(()=>{
    function deposited({detail}){
      if(!detail.staged)reserved.current.add(detail.id)
      setNotice(detail.sku+' · '+detail.count+' photo'+(detail.count>1?'s déposées':' déposée'))
      setRevision(n=>n+1)
    }
    window.addEventListener('stock-vinted:photos-deposited',deposited)
    return ()=>window.removeEventListener('stock-vinted:photos-deposited',deposited)
  },[])
  const queueOwner=owner?'prep:'+owner:''
  useEffect(()=>{
    if(!queueOwner)return
    return watchIntake(queueOwner,items=>{setTransfers(items);setQueueReady(true)},completion=>{
      if(completion){
        reserved.current.add(completion.task)
        if(['error','interrupted'].includes(completion.status))setNotice(completion.sku+' · Photos déposées. La rédaction peut être reprise dans « Photos déposées ».')
      }
      setRevision(n=>n+1)
    },setError)
  },[queueOwner])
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
  useEffect(()=>{
    function options({detail}){
      const tray=trays.current.get(trayKey({id:detail.id,sku:detail.sku,size_label:detail.size}))
      if(tray?.price!=null)detail.price=tray.price
      if(tray?.files.length)detail.hold=true
    }
    window.addEventListener('stock-vinted:deposit-options',options)
    return ()=>window.removeEventListener('stock-vinted:deposit-options',options)
  },[])
  const waiting=stage==='pending'&&list?.waitingLots?.length>0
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
    // A list seen less than a minute ago shows at once while it is read again. The photo chain waits for the fresh one.
    const shown=JSON.stringify([account,order,page,stage]),epoch=viewCacheEpoch(),seen=readViewCache(get,shown)
    if(seen)setList(current=>current&&current.requestAccount===account&&current.requestOrder===order&&current.page===page&&current.stage===stage?current:{...seen,stale:true})
    get('tasks',{account,page:String(page),stage,...(order?{lot:order}:{})}).then(r=>{
      if(!live)return
      if(account&&r.account&&r.account!==account){
        // An old link to a suspended or unlinked account: say it, instead of silently showing another account.
        if(r.unavailable)setGone({account:r.unavailable,lot:order||''})
        if(order)window.location.hash=preparationLink(r.account)
        setOrder('');setAccount(r.account);setPage(0);setId('');return
      }
      const last=Math.max(0,Math.ceil(r.total/24)-1)
      if(page>last)setPage(last)
      else{const fresh={...r,requestAccount:account,requestOrder:order,page,stage};writeViewCache(get,shown,fresh,epoch);setList(fresh);if(r.account)setStored(r.account)}
    }).catch(e=>{if(live)setError(e.message)})
    return ()=>{live=false}
  },[account,order,page,stage,revision,setStored])
  const active=list?.account,group=list?.groups.find(a=>a.remote_id===active),login=group?.login||active
  const loaded=list&&list.requestAccount===account&&list.requestOrder===order&&list.stage===stage&&list.page===page
  const hidden=new Set([...reserved.current,...transfers.map(t=>t.fields.task)])
  hiddenIds.current=hidden
  const rows=loaded?list.rows.filter(r=>stage!=='pending'||!hidden.has(r.id)):[]
  const clearIds=loaded&&stage==='pending'&&(!queueOwner||queueReady)?(list.pendingIds||[]).filter(key=>!hidden.has(key)):[]
  const accountTransfers=transfers.filter(t=>t.fields.account===active)
  useEffect(()=>{
    if(loaded && stage==='pending' && list.rows.length && !rows.length && (page+1)*24<list.total)setPage(page+1)
  },[loaded,stage,list,rows.length,page])
  // Opening a lot asks the SHEIN robot, once, to read again the prices about to expire: the pause is not discovered
  // at publication. One request per opening (the ref), never per render or per refresh of the list.
  const lotAsked=useRef({key:'',done:false}),lotKey=order&&account?account+'/'+order:'',lotOpen=!!(lotKey&&loaded&&active===account&&(list.order?.pending>0||list.blocked>0))
  useEffect(()=>{
    // Another lot, or the lot closed: the next opening may ask again.
    if(lotAsked.current.key!==lotKey)lotAsked.current={key:lotKey,done:false}
    if(!lotOpen||lotAsked.current.done)return
    lotAsked.current.done=true
    post('refresh-preparation-lot',{account,lot:order}).catch(()=>{})
  },[lotKey,lotOpen,account,order])
  const scope=JSON.stringify([active,account,order,stage,page])
  const last=focus.current?.scope===scope?focus.current.row:null,previousTray=last&&trays.current.get(trayKey(last))
  const retained=!!(loaded&&stage==='pending'&&previousTray&&!hidden.has(last.id)&&(busy||previousTray.files.length||previousTray.price!=null)&&
    !rows.some(r=>trayKey(r)===trayKey(last)))
  const row=retained?last:rows.find(r=>r.id===id)||rows[0]
  if(row){
    focus.current={scope,row}
    if(!trays.current.has(trayKey(row)))trays.current.set(trayKey(row),{files:[]})
  }else if(loaded)focus.current=null
  function imagesReady(ids){
    setList(current=>{
      if(!current?.rows.some(r=>ids.includes(r.id)&&!r.images_generated))return current
      return {...current,rows:current.rows.map(r=>ids.includes(r.id)?{...r,images_generated:true}:r)}
    })
  }
  function afterChange(r,message){
    const index=rows.findIndex(item=>item.id===r.id),next=rows[index+1]||rows.find(item=>item.id!==r.id)
    trays.current.delete(trayKey(r));focus.current=null;advanceFocus.current=false
    setId(next?.id||'');setMobileList(false);setNotice(message);setRevision(n=>n+1)
  }
  // The chain and the extension of this browser forget that these robes were generated, so they are sent again.
  async function releaseRobes(ids){
    forgetChainTried(ids)
    let missed=0
    for(const id of ids)await requestPhotoExtension({action:'reset',id}).catch(()=>{missed++})
    return missed
  }
  const releaseNote='Le PC qui génère les photos la refera tout seul dès que sa page Préparation sera ouverte.'
  const taskActions=loaded&&{canAllocate:!!list.can_allocate,accounts:(list.groups||[]).filter(a=>!a.unavailable),
    remove:async(r,refuse=true)=>{
      await post('remove-preparation',{account:active,id:r.id,lot:order||null,refuse})
      afterChange(r,(r.sku||'L’article')+(refuse?' retiré de la file de '+login+'. Il ne lui sera plus proposé.':' supprimé de la file de '+login+'.'))
    },
    redo:async r=>{
      await post('redo-generation',{account:active,id:r.id})
      const missed=await releaseRobes([r.id])
      afterChange(r,r.sku+' repasse dans « À préparer » sur '+login+'.'+(r.problem==='staged'?' Ses photos sont supprimées.':'')+(missed?' '+releaseNote:''))
    },
    replace:async r=>{
      const {replacement}=await post('replace-preparation',{account:active,id:r.id,lot:order||null})
      // Dans un lot, le remplaçant arrive dans un lot à part : sans lien, il est introuvable depuis l'ancien.
      afterChange(r,replacement?.assigned?<>{r.sku+' remplacé par un autre article sur '+login+'.'}{order&&replacement.lot&&<> <a href={preparationLink(active,replacement.lot)}>Ouvrir le remplacement</a></>}</>:(r.sku+' retiré, mais aucun article de remplacement n’a été trouvé dans le catalogue.'))
    },
    move:async(r,to,size)=>{
      const moved=await post('move-preparation',{account:active,id:r.id,to,size})
      const target=list.groups.find(a=>a.remote_id===to)?.login||to
      afterChange(r,r.sku+' déplacé vers '+target+' · taille '+moved.size+'.')
    }}
  function chooseAccount(value){setGone(null);setClearError('');advanceFocus.current=false;if(order)window.location.hash=preparationLink(value);setOrder('');setAccount(value);setStage('pending');setId('');setPage(0);setNotice('');setMobileList(false)}
  function chooseStage(value){setClearError('');advanceFocus.current=false;setStage(value);setPage(0);setId('');setNotice('');setMobileList(false)}
  async function clearPending(){
    if(busy||!clearIds.length)return
    const n=clearIds.length,items=n===1?'1 article':n+' articles'
    if(!window.confirm('Supprimer '+items+' à préparer '+(order?'de ce lot ':'')+'du compte '+login+' ?'))return
    setClearing(true);setClearError('');setNotice('')
    try{
      const {removed}=await post('clear-preparations',{account:active,lot:order||null,ids:clearIds})
      const selected=new Set(clearIds)
      for(const key of trays.current.keys())if(selected.has(JSON.parse(key)[0]))trays.current.delete(key)
      focus.current=null;advanceFocus.current=false;setId('');setPage(0);setMobileList(false)
      setNotice(removed===0?'Aucun article de cette sélection à supprimer sur '+login+'.':(removed===1?'1 article supprimé':removed+' articles supprimés')+' de la file de '+login+'.')
    }catch(e){setClearError(e.message||'La suppression a été interrompue.')}
    finally{if(!account)setAccount(active);setClearing(false);setList(null);setRevision(n=>n+1)}
  }
  // Photos kept aside (ChatGPT delivered the wrong number of images): drop them and generate the robes again.
  async function retryStaged(){
    if(busy)return
    if(!window.confirm('Relancer la génération des robes mises de côté sur '+login+' ?\n\nSeules les robes qui ont reçu moins de photos que demandé sont concernées : leurs photos incomplètes sont abandonnées, elles repassent dans « À préparer » et la chaîne photo les génère à nouveau.'))return
    setClearing(true);setClearError('');setNotice('')
    try{
      const {retried,ids}=await post('retry-generation',{account:active,lot:order||null})
      const missed=await releaseRobes(ids||[])
      for(const key of trays.current.keys())if((ids||[]).includes(JSON.parse(key)[0]))trays.current.delete(key)
      focus.current=null;advanceFocus.current=false;setId('');setPage(0);setStage('pending')
      setNotice(!retried?'Aucune robe avec une série incomplète à relancer sur '+login+'.':(retried===1?'1 robe repasse':retried+' robes repassent')+' dans « À préparer » sur '+login+'.'
        +(missed?' Le PC qui génère les photos les refera tout seul dès que sa page Préparation sera ouverte.':''))
    }catch(e){setClearError(e.message||'La relance a été interrompue.')}
    finally{setClearing(false);setList(null);setRevision(n=>n+1)}
  }
  function enqueue(r,price,entries,urls){
    if(clearing)throw Error('Suppression des articles en cours.')
    if(!queueReady)throw Error('Chargement des dépôts en cours. Réessaie dans un instant.')
    if(reserved.current.has(r.id)||transfers.some(t=>t.fields.task===r.id))throw Error('Cette robe est déjà en cours de dépôt.')
    const fields={task:r.id,account:r.account,page,sku:r.sku,size:r.size_label,title:r.product?.title||r.sku,price}
    const transferId=queuePreparation(queueOwner,fields,entries.map(item=>({file:item.file,uploaded:item.upload})),urls)
    const index=rows.findIndex(item=>item.id===r.id)
    const next=rows[index+1]||rows.find(item=>item.id!==r.id)
    reserved.current.add(r.id)
    setTransfers(old=>[...old,{id:transferId,fields,stage:'saving'}])
    trays.current.delete(trayKey(r));focus.current=null
    advanceFocus.current=true;setId(next?.id||'');setMobileList(false);setNotice('')
  }
  async function reopen(transfer){
    try{
      const entry=await recoverPreparation(queueOwner,transfer.id)
      const {task,sku,size,price}=entry.fields
      trays.current.set(trayKey({id:task,sku,size_label:size}),{price,files:entry.photos.map(p=>({id:crypto.randomUUID(),file:p.file,upload:p.uploaded}))})
      reserved.current.delete(task)
      setTransfers(old=>old.filter(t=>t.id!==transfer.id))
      focus.current=null;setId(task);setPage(entry.fields.page||0);setStage('pending');setNotice('Dépôt à reprendre pour '+sku+'.');setRevision(n=>n+1)
    }catch(error){setError(error.message)}
  }
  function saved(r,result){setId(r.id);setPage(0);setStage('submitted');setNotice(result.status==='error'?'Photos enregistrées. La rédaction peut être reprise ci-dessous.':'Photos enregistrées sur '+login+'.');setRevision(n=>n+1)}
  return <main className="sh-prep sh-work cl-wide"><header className="sh-heading"><div><h1>Préparation</h1><p>Le robot fait les photos, tu vérifies le résultat.</p></div>
    <div className="sh-heading-buttons"><button className="sh-secondary" onClick={()=>setRevision(n=>n+1)} disabled={busy}>Actualiser</button>
      <MoreMenu label="Autres actions de la page">{list?.can_allocate&&active&&!group?.unavailable&&<a href={'#catalogue?'+new URLSearchParams({pour:active})}>Choisir les robes de {login}</a>}
        {list?.can_allocate&&<a href="#catalogue?repartition=1">Répartir les robes du jour</a>}<a href="#comptes/fonds">Fonds et prompts</a>
        {stage==='pending'&&!group?.unavailable&&<hr/>}
        {stage==='pending'&&!group?.unavailable&&<button type="button" className="danger" onClick={clearPending} disabled={busy||!clearIds.length}>{clearing?'Suppression…':'Tout supprimer'}</button>}</MoreMenu></div></header>
    {(error||clearError)&&<p role="alert">{error||clearError}</p>}{notice&&<p className="sh-notice" role="status">{notice}</p>}
    <TitleAiNotice/>
    {gone&&<p className="sh-warning" role="alert">Le compte {gone.account} demandé par ce lien n’est plus disponible (suspendu ou délié){gone.lot&&', ses articles de répartition ne peuvent pas s’afficher'}. La file affichée est celle de {login||'un autre compte'} : vérifie le compte avant de déposer des photos.
      <button type="button" style={{marginLeft:'.5rem',textDecoration:'underline'}} onClick={()=>setGone(null)}>Compris</button></p>}
    {group&&<div className="sh-toolbar"><label>Compte<select disabled={busy} aria-label="Compte" value={active} onChange={e=>chooseAccount(e.target.value)}>
      {list.groups.map(a=><option key={a.remote_id} value={a.remote_id}>{a.unavailable?'⚠ ':''}{a.login||a.remote_id}{a.unavailable?' · '+a.unavailable:''}{a.count?' · '+a.count+(a.unavailable?' article'+(a.count>1?'s':'')+' à déplacer':' à préparer'):''}{a.fix?' · '+a.fix+' à corriger':''}</option>)}</select></label>
      <div className="sh-stages cl-tiles" role="group" aria-label="État des articles">{[['pending','À préparer',list.order?.pending??group.count],['submitted','Photos déposées',list.submitted],...(list.fix||stage==='fix'?[['fix','À corriger',list.fix||0]]:[])].map(([key,label,count])=>
        <button key={key} type="button" disabled={busy} aria-pressed={stage===key} onClick={()=>chooseStage(key)}><span>{label}</span><b>{count}</b></button>)}</div></div>}
    {loaded&&list.groups.some(a=>a.fix)&&<section className="sh-warning" role="status" aria-label="Robes à corriger"><strong>À corriger</strong> · ChatGPT n’a pas livré le bon nombre d’images ou l’annonce n’a pas pu être rédigée :
      {list.groups.filter(a=>a.fix).map(a=><button key={a.remote_id} type="button" disabled={busy} style={{marginLeft:'.5rem',textDecoration:'underline',fontWeight:600}}
        onClick={()=>{chooseAccount(a.remote_id);setStage('fix')}}>{a.login||a.remote_id} ({a.fix})</button>)}</section>}
    {accountTransfers.length>0&&<section className="sh-notice" aria-label="Dépôts en arrière-plan"><strong>Dépôts en arrière-plan</strong>
      {accountTransfers.map(t=><div key={t.id}><span>{t.fields.sku} · {t.stage==='error'?t.error:t.stage==='generating'?'Rédaction de la bio…':'Envoi des photos…'}</span>
        {t.stage==='error'&&<> <button type="button" onClick={()=>retryIntake(queueOwner,t.id).catch(e=>setError(e.message))}>Réessayer</button> <button type="button" onClick={()=>reopen(t)}>Reprendre la fiche</button></>}</div>)}</section>}
    {order&&<div className="sh-lot"><span><strong>Articles de cette répartition</strong>{loaded&&list.order&&' · '+(list.order.found??list.order.assigned)+' trouvé'+((list.order.found??list.order.assigned)>1?'s':'')+' sur '+list.order.requested+' demandé'+(list.order.requested>1?'s':'')
        +(list.order.missing>0?' · '+list.order.missing+' place'+(list.order.missing>1?'s':'')+' non pourvue'+(list.order.missing>1?'s':''):'')
        +' · '+list.order.pending+' à préparer'}</span><a href={preparationLink(account)} onClick={()=>chooseAccount(account)}>Voir toute la file</a></div>}
    {loaded&&stage==='pending'&&list.waitingLots?.length>0&&<section aria-label="Répartitions en attente">
      <h2>Répartitions en attente</h2>
      {list.waitingLots.map(lot=><Shortage key={lot.lot} order={lot}>
        {!order&&<a href={preparationLink(active,lot.lot)}>Suivre ce lot →</a>}
      </Shortage>)}
    </section>}
    {stage==='pending'&&loaded&&!list.stale&&<div className="sh-robot-actions" role="radiogroup" aria-label="Photos faites par" style={{margin:'0 0 .6rem'}}><strong>Photos faites par</strong>
      {[['chatgpt','ChatGPT (extension)'],['muse','Muse (2 centimes la robe)']].map(([value,label])=><label key={value}>
        <input type="radio" name="photo-engine" style={{width:'1.1rem',height:'1.1rem',minHeight:0,padding:0,margin:0,accentColor:'var(--act)'}} checked={engine===value} disabled={museBusy} onChange={()=>setEngine(value)}/> {label}</label>)}</div>}
    {stage==='pending'&&loaded&&!list.stale&&engine==='muse'&&<MusePhotos rows={rows} getTask={id=>get('task',{id,resources:'lazy'})} getViews={getTaskViews}
      loadAllRows={allRows} allCount={(list.groups||[]).reduce((n,g)=>n+(g.count||0),0)}/>}
    {/* Avec Muse, le robot ChatGPT reste présent mais caché et sans départ automatique : les robes déjà parties dans ChatGPT finissent de se déposer. */}
    {stage==='pending'&&loaded&&!list.stale&&<div style={{display:engine==='muse'?'none':'contents'}}><PhotoRobot key={[active,order,page].join('/')} rows={rows} onGenerated={imagesReady} getTask={id=>get('task',{id,resources:'lazy'})} getResources={getTaskResources} getViews={getTaskViews}
      accountName={id=>list.groups?.find(a=>a.remote_id===id)?.login||''} loadAllRows={engine==='muse'?null:allRows} allCount={(list.groups||[]).reduce((n,g)=>n+(g.count||0),0)}/></div>}
    {!loaded&&!error&&<p className="sh-empty" role="status">Chargement des articles…</p>}
    {loaded&&stage==='fix'&&rows.some(r=>r.problem==='staged'&&!r.blocked)&&<p className="sh-notice" style={{display:'flex',flexWrap:'wrap',gap:'.5rem 1rem',alignItems:'center'}}>
      <span>Photos mises de côté : si ChatGPT a livré moins d’images que demandé, relance ces robes.</span>
      <button type="button" disabled={busy} style={{textDecoration:'underline',fontWeight:650}} onClick={retryStaged}>{clearing?'Relance…':'Relancer les séries incomplètes'}</button></p>}
    {loaded&&stage==='pending'&&list.blocked>0&&<details className="sh-notice"><summary>{list.blocked} {list.blocked>1?'articles écartés':'article écarté'} par les filtres de répartition</summary>
      <ul style={{maxHeight:'22rem',overflow:'auto'}}>{(list.excluded||[]).map(item=><li key={item.id||item.sku} style={{display:'flex',flexWrap:'wrap',gap:'.3rem .7rem',alignItems:'center',padding:'.3rem 0',borderTop:'1px solid #e6ece6'}}>
        <span>{item.title||item.sku} · <code>{item.sku}</code> · {item.size} · {item.detail}</span>
        {item.id&&taskActions&&<ExcludedActions item={item} actions={taskActions} disabled={busy}/>}</li>)}</ul>
      {list.blocked>(list.excluded?.length||0)&&<small>Les {list.excluded?.length||0} premiers articles écartés sont affichés.</small>}</details>}
    {loaded&&!rows.length&&!retained&&<div className="sh-empty"><h2>{group?(stage==='pending'?(accountTransfers.some(t=>t.stage==='error')?'Un dépôt est à reprendre sur ce compte.':accountTransfers.length?'Les dépôts de ce compte sont en cours.':list.waitingLots?.length?'Les articles apparaîtront ici dès leur attribution.':list.blocked>0?'Aucun article éligible à préparer pour le moment.':order?(list.order?.assigned<list.order?.requested?'Aucun autre article attribué dans cette répartition.':'Tous les articles de cette répartition ont été traités.'):'Tous les articles de ce compte sont à jour.'):stage==='fix'?'Rien à corriger sur ce compte.':'Aucune photo déposée pour ce compte.'):'Aucun compte disponible.'}</h2>
      {group&&stage==='pending'&&list.submitted>0&&<button onClick={()=>chooseStage('submitted')}>Voir les photos déposées</button>}</div>}
    {row&&<div className="sh-layout"><aside className={'sh-queue'+(mobileList?' sh-expanded':'')}>
      <div className="sh-queue-head"><h2>{stage==='pending'?'File du compte':stage==='fix'?'À corriger':'Articles traités'}</h2><span>{list.total}</span>
        <button type="button" className="sh-mobile-toggle" aria-expanded={mobileList} onClick={()=>setMobileList(!mobileList)}>{mobileList?'Fermer':'Changer d’article'}</button></div>
      <div className="sh-queue-body">{rows.map(r=><button type="button" key={r.id} disabled={busy} className="sh-queue-item" aria-pressed={r.id===row.id}
        onClick={()=>{advanceFocus.current=false;focus.current=null;setId(r.id);setMobileList(false);setNotice('')}}>
        {imageOf(r.product)?<SmallPhoto src={imageOf(r.product)} alt="" loading="lazy" referrerPolicy="no-referrer"/>:<span className="sh-no-photo" aria-label="Photo fournisseur manquante">◇</span>}
        <span><strong>{r.product?.title||r.sku}</strong><small>Taille {r.size_label} · {r.sku}</small>{!r.submitted_at&&r.images_generated&&<em>Images générées</em>}{r.problem?<em title={r.blocked||undefined}>{r.problem==='staged'?(r.blocked?'Robe bloquée · photos gardées':'Photos à trier'):'Annonce à reprendre'}</em>:r.submitted_at&&draftStatus[r.draft_status]&&<em>{draftStatus[r.draft_status]}</em>}</span></button>)}
      {list.total>24&&<nav aria-label="Pages des préparations"><button disabled={busy||!page} onClick={()=>setPage(n=>n-1)}>←</button><span>{page+1} / {Math.ceil(list.total/24)}</span><button disabled={busy||(page+1)*24>=list.total} onClick={()=>setPage(n=>n+1)}>→</button></nav>}</div>
    </aside><Task key={trayKey(row)} row={row} login={login} priceRevision={revision} focusDrop={advanceFocus.current&&stage==='pending'}
      tray={trays.current.get(trayKey(row))} retained={retained} actions={stage!=='submitted'?taskActions:null} onQueue={enqueue} onLock={setBusy} onSaved={saved} onNext={()=>chooseStage('pending')}/></div>}
  </main>
}
