import {useEffect,useRef,useState} from 'react'
import * as api from '../lib/api'
import {accountGenerationPrompt,folderPreference,preparePhotoFolder} from '../lib/photoFolder'
import ChatPhotoTransfer from './ChatPhotoTransfer'

export async function readImage(id,url,index,signal){
  const timeout=ms=>signal?AbortSignal.any([signal,AbortSignal.timeout(ms)]):AbortSignal.timeout(ms)
  let response
  try{
    response=await fetch(url,{credentials:'omit',referrerPolicy:'no-referrer',signal:timeout(20000)})
    if(!response.ok||!response.headers.get('content-type')?.startsWith('image/'))throw Error()
    return await response.blob()
  }catch{
    signal?.throwIfAborted()
    if(!index)throw Error('Le fond du compte est inaccessible. Vérifie le fond enregistré puis réessaie.')
    const params=new URLSearchParams({view:'task-image',id,image:url})
    response=await api.authenticatedFetch('/api/catalog?'+params,{signal:timeout(35000)})
    if(!response.ok)throw Error((await response.json().catch(()=>({}))).error||'La photo est momentanément inaccessible.')
    return response.blob()
  }
}

export default function PreparationPhotoFolder({id,login,sku,size,photos,getResources}){
  const [root,setRoot]=useState(null),[busy,setBusy]=useState(false),[status,setStatus]=useState(''),[result,setResult]=useState(null),[error,setError]=useState('')
  const [copy,setCopy]=useState('')
  const live=useRef(false),locked=useRef(false),chosen=useRef(false)
  useEffect(()=>{
    live.current=true
    folderPreference().then(handle=>{if(live.current&&!chosen.current)setRoot(handle)}).catch(()=>{})
    return ()=>{live.current=false}
  },[])
  async function prepare(change=false){
    if(locked.current)return
    locked.current=true;setBusy(true);setError('');setStatus('');setResult(null);setCopy('')
    try{
      if(typeof window.showDirectoryPicker!=='function')throw Error('Ouvre cette page dans Chrome ou Edge sur ton PC pour choisir ton dossier de travail.')
      let handle=root
      if(change||!handle){
        handle=await window.showDirectoryPicker({id:'stock-vinted-photos',mode:'readwrite'})
        chosen.current=true
        if(live.current)setRoot(handle)
        await folderPreference(handle).catch(()=>{})
      }else if(await handle.requestPermission({mode:'readwrite'})!=='granted')throw Error('Autorise l’écriture dans le dossier ou clique sur « Changer de dossier ».')
      const resources=await getResources(id)
      if(live.current)setStatus('Préparation des images…')
      const prompt=accountGenerationPrompt(resources)
      const saved=await preparePhotoFolder({root:handle,login,sku,size,photos,prompt,background:resources.background,loadPhoto:(url,i)=>readImage(id,url,i),
        onProgress:(n,total)=>{if(live.current)setStatus(n+' / '+total+' photos enregistrées')}})
      if(live.current)setResult({...saved,root:handle.name,prompt})
    }catch(e){if(live.current&&e.name!=='AbortError')setError(e.message||'Impossible de préparer le dossier.')}
    finally{locked.current=false;if(live.current){setBusy(false);setStatus('')}}
  }
  async function copyPrompt(){
    try{await navigator.clipboard.writeText(result.prompt);setCopy('copied')}
    catch{setCopy('select')}
  }
  return <section className="sh-source" aria-label="Photos pour ChatGPT">
    <ChatPhotoTransfer key={JSON.stringify([id,...photos])} id={id} photos={photos} getResources={getResources} readImage={readImage}/>
    <details className="sh-source"><summary>Enregistrer les photos en fichiers séparés</summary>
    <button className="sh-secondary" type="button" disabled={busy||!photos.length} onClick={()=>prepare()}>Préparer les photos pour ChatGPT</button>
    {root&&<button className="ml-3 text-xs underline" type="button" disabled={busy||!photos.length} onClick={()=>prepare(true)}>Changer de dossier</button>}
    {!photos.length&&<p>Le robot doit d’abord récupérer les photos de cette robe.</p>}
    {error&&<p role="alert">{error}</p>}
    <div role="status">{busy?status:result&&<p><strong>{result.count} photos{result.prompt?' et prompt.txt':''} dans {result.root} / {result.name}</strong><br/>Ouvre ce dossier dans l’Explorateur, trie par nom, sélectionne tout (Ctrl + A) et glisse les fichiers dans ChatGPT. Le fichier 01 est le fond du compte.</p>}</div>
    {result&&!result.prompt&&<p>Aucun prompt enregistré pour ce compte.</p>}
    {result?.prompt&&<button type="button" className="text-teal-800 underline" onClick={copyPrompt}>{copy==='copied'?'Prompt copié':'Copier le prompt'}</button>}
    {copy==='select'&&<label className="block">Sélectionne le texte pour le copier<textarea className="block w-full" readOnly value={result.prompt} onFocus={e=>e.target.select()}/></label>}
    </details>
  </section>
}
