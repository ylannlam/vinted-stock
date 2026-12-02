import {useEffect,useRef,useState} from 'react'
import {accountGenerationPrompt} from '../lib/photoFolder'
import {makeReferenceSheet} from '../lib/referenceSheet'

export default function ChatPhotoTransfer({id,photos,getResources,readImage}){
  const [packet,setPacket]=useState(null),[progress,setProgress]=useState(''),[error,setError]=useState('')
  const [clipboard,setClipboard]=useState(''),[retry,setRetry]=useState(0)
  const alive=useRef(false),copyNumber=useRef(0)
  const photoKey=JSON.stringify(photos)
  useEffect(()=>{
    const controller=new AbortController(),{signal}=controller
    let preview
    alive.current=true
    setPacket(null);setError('');setClipboard('');setProgress('Préparation des références…')
    async function prepare(){
      const gallery=JSON.parse(photoKey)
      if(!gallery.length)throw Error('Le robot doit d’abord récupérer les photos de cette robe.')
      const resources=await getResources(id)
      signal.throwIfAborted()
      const prompt=accountGenerationPrompt(resources,'sheet')
      if(!prompt)throw Error('Renseigne le prompt de ce compte dans « Fonds et prompts ».')
      const sheet=await makeReferenceSheet({background:resources.background,photos:gallery,signal,
        loadPhoto:(url,i,abort)=>readImage(id,url,i,abort),
        onProgress:(done,total)=>{if(!signal.aborted)setProgress('Préparation des références · '+done+'/'+total)}})
      signal.throwIfAborted()
      preview=URL.createObjectURL(sheet)
      setPacket({sheet,prompt,preview})
    }
    prepare().catch(e=>{if(!signal.aborted)setError(e.message||'La planche est indisponible.')})
    return ()=>{alive.current=false;copyNumber.current++;controller.abort();if(preview)URL.revokeObjectURL(preview)}
  },[id,photoKey,getResources,readImage,retry])
  async function copySheet(){
    if(!packet)return
    const seq=++copyNumber.current
    try{
      if(!navigator.clipboard?.write||typeof ClipboardItem==='undefined')throw Error()
      setClipboard('pending')
      await navigator.clipboard.write([new ClipboardItem({'image/png':packet.sheet})])
      if(alive.current&&seq===copyNumber.current)setClipboard('copied')
    }catch{if(alive.current&&seq===copyNumber.current)setClipboard('denied')}
  }
  function drag(e){
    if(!packet){e.preventDefault();return}
    e.dataTransfer.clearData()
    e.dataTransfer.setData('text/plain',packet.prompt)
    e.dataTransfer.effectAllowed='copy'
  }
  return <section aria-label="Transfert vers ChatGPT" className="sh-source space-y-2">
    {packet?<><button type="button" className="sh-secondary gap-3" draggable onDragStart={drag}
      onPointerDown={e=>{if(e.isPrimary&&e.button===0)void copySheet()}}
      onClick={e=>{if(e.detail===0)void copySheet()}}>
      <img src={packet.preview} width="52" height="52" style={{width:52,height:52,objectFit:'contain'}} alt="" draggable={false}/>
      Glisser vers ChatGPT</button>
      <p className="sh-muted">Glisse le prompt dans la zone de message, puis appuie sur Ctrl + V pour joindre le fond et les {photos.length} vue{photos.length>1?'s':''} de la robe.</p>
      <div aria-live="polite">{clipboard==='copied'?'Planche copiée.':clipboard==='pending'?'Copie de la planche…':''}</div>
      {clipboard==='denied'&&<div role="alert">La copie automatique a échoué. Fais un clic droit sur l’aperçu de la planche, choisis « Copier l’image », puis colle-la dans ChatGPT.</div>}
      <details><summary>Voir le prompt et la planche</summary>
        <textarea readOnly aria-label="Prompt du compte à copier" className="w-full" rows={5} value={packet.prompt} onFocus={e=>e.target.select()}/>
        <img src={packet.preview} alt="Planche complète avec le fond du compte et toutes les vues de la robe"/>
        <button type="button" onClick={copySheet}>Copier la planche</button>
      </details></>:error?<div role="alert">{error} <button type="button" onClick={()=>setRetry(n=>n+1)}>Réessayer</button></div>:<p role="status">{progress}</p>}
  </section>
}
