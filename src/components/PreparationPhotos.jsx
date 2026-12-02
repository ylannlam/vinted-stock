import {useEffect,useRef,useState} from 'react'
import {filesFromClipboard,readTransfer,resolveTransfer} from '../lib/dropFiles'
import {validateListingPhoto} from '../lib/listingStudio'

const reorderType='application/x-vinted-preparation-photo'
function Thumb({file}){
  const [url,setUrl]=useState('')
  useEffect(()=>{
    const next=URL.createObjectURL(file)
    setUrl(next)
    return ()=>URL.revokeObjectURL(next)
  },[file])
  return url?<img src={url} alt={file.name} draggable={false}/>:null
}

export default function PreparationPhotos({items,change,disabled,onImporting}){
  const picker=useRef(null),live=useRef(true),imports=useRef(0),limit=20
  const [error,setError]=useState(''),[dragging,setDragging]=useState(false)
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
      setError('')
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
  actions.current={disabled,importData}
  useEffect(()=>{
    function paste(event){
      if(actions.current.disabled)return
      const files=filesFromClipboard(event.clipboardData)
      const data=files.length?{files,urls:[]}:readTransfer(event.clipboardData)
      if(!data.files.length&&!data.urls.length)return
      event.preventDefault();actions.current.importData(data)
    }
    const accepts=event=>Array.from(event.dataTransfer?.types||[]).some(t=>['Files','text/uri-list','text/html','DownloadURL'].includes(t))
    function over(event){if(accepts(event))event.preventDefault()}
    function dropOutside(event){
      if(event.defaultPrevented||!accepts(event))return
      event.preventDefault()
      if(!actions.current.disabled)actions.current.importData(readTransfer(event.dataTransfer))
    }
    window.addEventListener('paste',paste);window.addEventListener('dragover',over);window.addEventListener('drop',dropOutside)
    return ()=>{window.removeEventListener('paste',paste);window.removeEventListener('dragover',over);window.removeEventListener('drop',dropOutside)}
  },[])
  function move(id,index){
    const from=items.current.findIndex(p=>p.id===id)
    if(disabled||from<0||index<0||index>=items.current.length||from===index)return
    const next=items.current.slice(),[item]=next.splice(from,1)
    next.splice(index,0,item);change(next)
  }
  function drop(event,index){
    event.preventDefault();event.stopPropagation();setDragging(false)
    if(disabled)return
    const id=event.dataTransfer.getData(reorderType)
    if(id)move(id,index??items.current.length-1)
    else importData(readTransfer(event.dataTransfer))
  }
  return <section className={'sh-photos'+(dragging?' sh-dragging':'')} aria-label="Photos de l’annonce"
    onDragOver={e=>{e.preventDefault();if(!disabled)setDragging(true)}} onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget))setDragging(false)}} onDrop={e=>drop(e)}>
    <div className="sh-section-head"><h3>Photos de l’annonce</h3><span>{items.current.length} / {limit}</span></div>
    <input ref={picker} type="file" multiple hidden disabled={disabled} accept="image/jpeg,image/png,image/webp" onChange={e=>{add(e.target.files);e.target.value=''}}/>
    <button className="sh-drop" type="button" disabled={disabled} onClick={()=>picker.current?.click()}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" width="31" height="31" aria-hidden="true"><path d="M12 16V4m-4 4 4-4 4 4M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/></svg>
      <strong>Glisse tes photos ici</strong><span>Choisir des fichiers ou coller avec Ctrl + V</span>
    </button>
    {!!items.current.length&&<ol className="sh-film">{items.current.map((item,i)=><li key={item.id} draggable={!disabled}
      onDragStart={e=>{e.dataTransfer.effectAllowed='move';e.dataTransfer.setData(reorderType,item.id)}}
      onDragEnd={()=>setDragging(false)} onDrop={e=>drop(e,i)}>
      <Thumb file={item.file}/><span className="sh-photo-index">{i===0?'Couverture':i+1}</span>
      <div className="sh-thumb-actions"><button type="button" aria-label={'Avancer la photo '+(i+1)} disabled={disabled||i===0} onClick={()=>move(item.id,i-1)}>←</button>
      <button type="button" aria-label={'Reculer la photo '+(i+1)} disabled={disabled||i===items.current.length-1} onClick={()=>move(item.id,i+1)}>→</button>
      <button type="button" aria-label={'Retirer la photo '+(i+1)} disabled={disabled} onClick={()=>change(items.current.filter(p=>p.id!==item.id))}>×</button></div>
    </li>)}</ol>}
    {error&&<p role="alert">{error}</p>}
  </section>
}
