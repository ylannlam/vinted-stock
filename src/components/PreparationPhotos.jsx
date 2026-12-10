import {useEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {filesFromClipboard,readTransfer,resolveTransfer} from '../lib/dropFiles'
import {validateListingPhoto} from '../lib/listingStudio'
import {movePhoto} from '../lib/photoOrder'
import PhotoOrderControls from './PhotoOrderControls'

const reorderType='application/x-vinted-preparation-photo'
export function acceptsPhotoDrag(transfer){
  const types=Array.from(transfer?.types||[])
  return !types.includes(reorderType)&&types.some(t=>['Files','text/uri-list','text/html','DownloadURL'].includes(t))
}
function snapshotOf(transfer){
  const snapshot=readTransfer(transfer)
  if(!snapshot.files.length&&!snapshot.urls.length){
    const text=transfer?.getData?.('text/plain')?.trim()||''
    if(/^https?:\/\/\S+$/i.test(text))snapshot.urls=[text]
  }
  return snapshot
}
function Thumb({file}){
  const [url,setUrl]=useState('')
  useEffect(()=>{
    const next=URL.createObjectURL(file)
    setUrl(next)
    return ()=>URL.revokeObjectURL(next)
  },[file])
  return url?<img src={url} alt={file.name} draggable={false}/>:null
}

// showSend: a parent form that already has its own submit button (price + rules) hides this one.
export default function PreparationPhotos({items,change,disabled,onImporting,onBatchDrop,title,destination,showSend=true}){
  const picker=useRef(null),live=useRef(true),imports=useRef(0),limit=20
  const [error,setError]=useState(''),[dragging,setDragging]=useState(false),[notice,setNotice]=useState(null)
  useEffect(()=>{if(!notice)return;const timer=setTimeout(()=>setNotice(null),3200);return()=>clearTimeout(timer)},[notice])
  const actions=useRef(null)
  useEffect(()=>{live.current=true;return()=>{live.current=false}},[])
  function add(files){
    try{
      const selected=Array.from(files)
      selected.forEach(validateListingPhoto)
      const unique=new Set(items.current.map(p=>p.file))
      const fresh=selected.filter(file=>!unique.has(file)&&unique.add(file))
      if(items.current.length+fresh.length>limit)throw Error('Tu peux ajouter 20 photos par annonce.')
      change([...items.current,...fresh.map(file=>({id:crypto.randomUUID(),file}))])
      setError('');if(fresh.length)setNotice({text:fresh.length===1?'1 photo ajoutée':fresh.length+' photos ajoutées'})
    }catch(e){setError(e.message)}
  }
  async function importData(snapshot){
    if(disabled)return
    if(!snapshot.files.length&&!snapshot.urls.length){setError('Aucune image reconnue. Choisis un fichier JPG, PNG ou WebP.');return}
    if(snapshot.files.length){add(snapshot.files);return}
    if(snapshot.urls.length>limit-items.current.length){setError('Tu peux ajouter 20 photos par annonce.');return}
    ++imports.current;onImporting(true)
    try{
      const files=await resolveTransfer(snapshot)
      if(live.current)add(files)
    }catch(e){if(live.current)setError(e.message)}
    finally{if(!--imports.current&&live.current)onImporting(false)}
  }
  // Déposer, choisir ou coller : le même geste ajoute au panier. Seul le bouton d'envoi transmet la série.
  function receiveDrop(data){if(!disabled)void importData(data)}
  function send(){
    if(disabled||!onBatchDrop)return
    try{onBatchDrop(items.current,[]);setError('')}catch(e){setError(e.message)}
  }
  actions.current={disabled,importData,receiveDrop}
  useEffect(()=>{
    function paste(event){
      if(actions.current.disabled)return
      const files=filesFromClipboard(event.clipboardData)
      const data=files.length?{files,urls:[]}:readTransfer(event.clipboardData)
      if(!data.files.length&&!data.urls.length)return
      event.preventDefault();actions.current.importData(data)
    }
    function over(event){
      const transfer=event.dataTransfer
      if(!acceptsPhotoDrag(transfer)){
        if(Array.from(transfer?.types||[]).includes('text/plain')&&!Array.from(transfer?.types||[]).includes(reorderType))event.preventDefault()
        return
      }
      event.preventDefault()
      transfer.dropEffect=actions.current.disabled?'none':'copy'
      if(!actions.current.disabled)setDragging(true)
    }
    function clear(){setDragging(false)}
    function leave(event){
      if(!event.relatedTarget||!document.documentElement.contains(event.relatedTarget))clear()
    }
    function cancel(event){if(event.key==='Escape')clear()}
    function dropAnywhere(event){
      const transfer=event.dataTransfer
      clear()
      if(!transfer||Array.from(transfer.types||[]).includes(reorderType))return
      const data=snapshotOf(transfer)
      if(!acceptsPhotoDrag(transfer)&&!data.files.length&&!data.urls.length)return
      event.preventDefault();event.stopPropagation()
      if(!actions.current.disabled)actions.current.receiveDrop(data)
    }
    const handlers={dragenter:over,dragover:over,dragleave:leave,drop:dropAnywhere,dragend:clear,blur:clear,keydown:cancel}
    for(const [type,fn] of Object.entries(handlers))window.addEventListener(type,fn,true)
    window.addEventListener('paste',paste)
    return ()=>{for(const [type,fn] of Object.entries(handlers))window.removeEventListener(type,fn,true);window.removeEventListener('paste',paste)}

  },[])
  function move(id,index){
    const from=items.current.findIndex(p=>p.id===id),next=movePhoto(items.current,from,index)
    if(!disabled&&next!==items.current)change(next)
  }
  function drop(event,index){
    event.preventDefault();event.stopPropagation();setDragging(false)
    if(disabled)return
    const id=event.dataTransfer.getData(reorderType)
    if(id)move(id,index??items.current.length-1)
    else receiveDrop(snapshotOf(event.dataTransfer))
  }
  return <section className={'sh-photos'+(dragging?' sh-dragging':'')} aria-label="Photos de l’annonce"
    onDragOver={e=>e.preventDefault()} onDrop={e=>drop(e)}>
    {dragging&&createPortal(<div className="sh-page-drop" aria-hidden="true"><div><strong>Dépose tes photos n’importe où pour les ajouter</strong><span>{title}</span><small>{destination}</small></div></div>,document.body)}
    {notice&&!error&&createPortal(<div className="sh-photo-toast" role="status">{notice.text} · {destination}</div>,document.body)}
    <div className="sh-section-head"><h3>Photos de l’annonce</h3><span>{items.current.length} / {limit}</span></div>
    <input ref={picker} type="file" multiple hidden disabled={disabled} accept="image/jpeg,image/png,image/webp" onChange={e=>{add(e.target.files);e.target.value=''}}/>
    <button className="sh-drop" type="button" disabled={disabled} onClick={()=>picker.current?.click()}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" width="31" height="31" aria-hidden="true"><path d="M12 16V4m-4 4 4-4 4 4M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/></svg>
      <strong>Ajouter des photos</strong><span>Dépose-les, choisis des fichiers ou colle avec Ctrl + V</span>
    </button>
    {!!items.current.length&&<ol className="sh-film">{items.current.map((item,i)=><li key={item.id} draggable={!disabled}
      onDragStart={e=>{e.dataTransfer.effectAllowed='move';e.dataTransfer.setData(reorderType,item.id)}}
      onDragEnd={()=>setDragging(false)} onDrop={e=>drop(e,i)}>
      {item.file?<Thumb file={item.file}/>:<img src={item.url} alt={'Photo déposée '+(i+1)} draggable={false}/>}<span className="sh-photo-index">{i===0?'Couverture':i+1}</span>
      <PhotoOrderControls index={i} count={items.current.length} disabled={disabled} onMove={to=>move(item.id,to)} onRemove={()=>change(items.current.filter(p=>p.id!==item.id))}/>
    </li>)}</ol>}
    {onBatchDrop&&showSend&&<button type="button" className="sh-primary sh-send" disabled={disabled||!items.current.length} onClick={send}>Envoyer et passer au suivant</button>}
    {error&&<p role="alert">{error}</p>}
  </section>
}
