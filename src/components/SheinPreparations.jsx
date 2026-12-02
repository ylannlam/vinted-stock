import {useEffect,useState} from 'react'
import {catalogRequest,uploadListingPhoto} from '../lib/api'
import {validateListingPhoto} from '../lib/listingStudio'
import {safeUrl} from '../lib/fulfillment'
import {usePersistedState} from '../lib/usePersistedState'
import {variantForSize} from '../lib/library'
import './SheinPreparations.css'

const get=(view,fields={})=>catalogRequest('GET',undefined,'?'+new URLSearchParams({view,...fields}))
const post=(action,body)=>catalogRequest('POST',{...body,action})
const draftStatus={ready:'Brouillon prêt',review:'Brouillon à compléter',error:'Rédaction à reprendre',running:'Rédaction en cours'}

export function PreparationGoals(){
  const [accounts,setAccounts]=useState([]),[targets,setTargets]=useState({}),[error,setError]=useState(''),[busy,setBusy]=useState(true),[result,setResult]=useState(null)
  useEffect(()=>{let live=true;get('goals').then(rows=>{
    if(live){setAccounts(rows);setTargets(Object.fromEntries(rows.map(a=>[a.id,a.target??0])))}
  }).catch(e=>live&&setError(e.message)).finally(()=>live&&setBusy(false));return()=>{live=false}},[])
  async function submit(e){
    e.preventDefault();setBusy(true);setError('')
    try{setResult(await post('allocate',{goals:accounts.filter(a=>a.default_size||a.target).map(a=>({account:a.id,target:Number(targets[a.id]||0)}))}))}
    catch(e){setError(e.message)}finally{setBusy(false)}
  }
  return <section className="sh-prep"><h2>Répartir le travail d’Alicia</h2><p>Choisis combien d’annonces préparer à l’avance par compte. Les tâches, les brouillons et les annonces en file sont déjà comptés.</p>
    <form onSubmit={submit}><div className="sh-goals">{accounts.map(a=>{
      const r=result?.find(row=>row.account===a.id)
      return <label key={a.id}><strong>{a.login}</strong><span>{a.default_size?'Taille '+a.default_size:'Taille à régler dans Annonces'}</span>
        <input aria-label={'Objectif pour '+a.login} type="number" min="0" max="250" step="1" disabled={busy||!a.default_size} value={targets[a.id]??0} onChange={e=>setTargets({...targets,[a.id]:e.target.value})}/>
        {r?<small>{r.assigned} attribuée(s) · {r.missing} à trouver</small>:a.outstanding>0&&<small>{a.outstanding} à trouver</small>}</label>
    })}</div><button className="sh-primary" disabled={busy||!accounts.some(a=>a.default_size)}>Répartir les articles</button></form>
    {busy&&<p role="status">Chargement…</p>}{error&&<p role="alert">{error}</p>}{result&&<p role="status">{result.reduce((n,r)=>n+r.assigned,0)} nouvelle(s) tâche(s). Les références manquantes seront recherchées dans les prochains imports.</p>}
    <a href="#alicia/preparations">Ouvrir les tâches d’Alicia</a></section>
}

function sizeState(product,size){
  const item=variantForSize(product,size)
  if(item?.availability==='unavailable')return 'Taille épuisée'
  if(item?.availability!=='available'||!product?.last_checked_at||Date.now()-Date.parse(product.last_checked_at)>36000000||['blocked','failed'].includes(product.collection_status))return 'Disponibilité à revérifier'
  return ''
}

function Task({row,login,onBack,onDone}){
  const [info,setInfo]=useState(null),[price,setPrice]=useState(''),[files,setFiles]=useState([]),[busy,setBusy]=useState(false),[error,setError]=useState('')
  useEffect(()=>{let live=true;get('task',{id:row.id}).then(r=>{if(live){setInfo(r);setPrice(r.price??'')}}).catch(e=>live&&setError(e.message));return()=>{live=false}},[row.id])
  function add(incoming){
    try{const items=Array.from(incoming);items.forEach(validateListingPhoto)
      if(files.length+items.length>20)throw Error('20 photos maximum.')
      setFiles([...files,...items]);setError('')
    }catch(e){setError(e.message)}
  }
  async function finish(e){
    e.preventDefault();if(busy)return;setBusy(true);setError('')
    try{
      const photos=[]
      for(const file of files)photos.push(await uploadListingPhoto(file,body=>post('task-upload',{type:body.type,size:body.size,id:row.id})))
      const r=await post('task-submit',{id:row.id,price,photos})
      onDone(r.status==='error'?'Photos enregistrées. Le remplissage est à reprendre dans Annonces.':'Photos enregistrées dans le brouillon du compte.')
    }catch(e){setError(e.message)}finally{setBusy(false)}
  }
  const back=<button type="button" className="sh-back" disabled={busy} onClick={onBack}>← Retour au compte {login}</button>
  if(!info)return <>{back}<p role={error?'alert':'status'}>{error||'Chargement de la fiche…'}</p></>
  const warning=sizeState(info.product,row.size_label)
  const photos=[...new Set([info.product.photo_url,...(info.product.photos||[])].filter(x=>safeUrl(x)))]
  return <section className="sh-detail">{back}<h2>{info.product.title}</h2><p><strong>{login}</strong> · Taille {row.size_label} · <code>{row.sku}</code></p>
    <div className="sh-references">{photos.map(url=><a key={url} href={url} target="_blank" rel="noreferrer"><img src={url} alt="Photo de référence SHEIN" loading="lazy"/></a>)}</div>
    <details><summary>Fond et prompts du compte</summary>{info.background&&<a href={info.background} target="_blank" rel="noreferrer">Ouvrir le fond photo</a>}
      {info.front&&<p>{info.front}</p>}{info.back&&<p>{info.back}</p>}{!info.front&&!info.back&&!info.background&&<p>Aucun fond ou prompt disponible.</p>}</details>
    <h3>Mesures pour la bio · {row.size_label}</h3>
    <p>{info.measures.length?info.measures.map(m=>m.name+' '+m.value).join(' · '):'Aucune mesure relevée pour cette taille.'}</p>
    {!row.submitted_at&&<form onSubmit={finish}><fieldset disabled={busy||!!warning}><label>Prix de vente (€)<input type="number" step=".01" min=".01" max="99999.99" required value={price} onChange={e=>setPrice(e.target.value)}/></label>
    <label className="sh-drop" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();if(!busy&&!warning)add(e.dataTransfer.files)}}>Dépose tes photos ou choisis les fichiers
      <input type="file" multiple accept="image/jpeg,image/png,image/webp" onChange={e=>{add(e.target.files);e.target.value=''}}/></label>
    {files.map((f,i)=><div key={i}>{i+1}. {f.name} <button type="button" onClick={()=>setFiles(files.filter((_,k)=>k!==i))}>Retirer</button></div>)}
    <button className="sh-primary" disabled={!files.length}>{busy?'Préparation en cours…':'Enregistrer les photos et rédiger l’annonce'}</button></fieldset></form>}
    {row.submitted_at?<p>Photos déposées le {new Date(row.submitted_at).toLocaleDateString('fr-FR')}.</p>:warning&&<p role="alert">{warning}</p>}{error&&<p role="alert">{error}</p>}</section>
}

export default function SheinPreparations(){
  const [account,setAccount]=usePersistedState('shein-preparation-account','')
  const [stage,setStage]=useState('pending'),[page,setPage]=useState(0),[list,setList]=useState(null),[task,setTask]=useState(null)
  const [revision,setRevision]=useState(0),[error,setError]=useState(''),[notice,setNotice]=useState('')
  useEffect(()=>{
    let live=true
    setList(null);setError('')
    get('tasks',{account,page:String(page),stage}).then(r=>{
      if(!live)return
      const last=Math.max(0,Math.ceil(r.total/24)-1)
      if(page>last)setPage(last)
      else setList(r)
    }).catch(e=>live&&setError(e.message))
    return ()=>{live=false}
  },[page,account,stage,revision])
  const selected=list?.groups.find(a=>a.remote_id===list.account)
  function chooseStage(value){setStage(value);setAccount(list.account);setPage(0);setNotice('')}
  return <main className="sh-prep sh-work"><header><h1>Préparation des annonces</h1>{!task&&<button onClick={()=>setRevision(n=>n+1)}>Actualiser</button>}</header>
    {notice&&<p className="sh-notice" role="status">{notice}</p>}{error&&<p role="alert">{error}</p>}
    {task?<Task key={task.row.id} row={task.row} login={task.login} onBack={()=>setTask(null)} onDone={message=>{
      setAccount(task.row.account);setTask(null);setNotice(message);setRevision(n=>n+1)
    }}/>:list&&selected?<><div className="sh-toolbar">
      <label>Compte <select value={selected.remote_id} onChange={e=>{setAccount(e.target.value);setPage(0);setNotice('')}}>
        {list.groups.map(a=><option key={a.remote_id} value={a.remote_id}>{a.login||a.remote_id}{a.count?' · '+a.count+' à préparer':''}</option>)}
      </select></label>
      <div className="sh-stages" role="group" aria-label="Étape des photos">
        <button aria-pressed={stage==='pending'} onClick={()=>chooseStage('pending')}>Photos à préparer <span>{selected.count}</span></button>
        <button aria-pressed={stage==='submitted'} onClick={()=>chooseStage('submitted')}>Photos déposées <span>{list.submitted}</span></button>
      </div></div>
      {list.rows.map(r=>{
        const image=safeUrl(r.product?.photo_url)||safeUrl(r.product?.first_photo)
        const warning=!r.submitted_at&&sizeState(r.product,r.size_label)
        return <article key={r.id} className="sh-row">{image&&<img src={image} alt="" loading="lazy" referrerPolicy="no-referrer"/>}
          <div><strong>{r.product?.title||r.sku}</strong><p>Taille {r.size_label} · <code>{r.sku}</code></p>
          {warning&&<small>{warning}</small>}{r.submitted_at&&<time dateTime={r.submitted_at}>Déposées le {new Date(r.submitted_at).toLocaleDateString('fr-FR')}{draftStatus[r.draft_status]&&' · '+draftStatus[r.draft_status]}</time>}</div>
          {r.can_open_draft?<a href={'#alicia/annonces?'+new URLSearchParams({account:r.account,draft:r.id})}>Ouvrir le brouillon</a>:
          <button onClick={()=>{setTask({row:r,login:selected.login||selected.remote_id});setNotice('')}}>{r.submitted_at?'Voir la fiche':'Préparer les photos'}</button>}</article>
      })}
      {!list.total&&<p className="sh-empty">{stage==='pending'?'Toutes les tâches de ce compte sont à jour.':'Aucune photo déposée pour ce compte.'}</p>}
      {list.total>24&&<nav aria-label="Pages des préparations"><button disabled={!page} onClick={()=>setPage(page-1)}>Précédent</button> Page {page+1} sur {Math.ceil(list.total/24)} <button disabled={(page+1)*24>=list.total} onClick={()=>setPage(page+1)}>Suivant</button></nav>}</>:
      list?<p>Aucun compte disponible.</p>:!error&&<p role="status">Chargement…</p>}</main>
}
