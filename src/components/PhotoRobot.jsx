import {useEffect,useRef,useState} from 'react'
import {mergeGalleryPhotos} from '../../tools/shein-collector/photos.mjs'
import {accountGenerationPrompt,photoFile} from '../lib/photoRobot'
import {authenticatedFetch} from '../lib/api'
import {reasonLabels} from '../lib/sheinRules'
import {awaitPriceCheck} from '../lib/preparationPriceCheck'
import {watchPhotoExtension,requestPhotoExtension,registerExtensionPhotos} from '../lib/chatPhotoExtension'
import photoManifest from '../../extensions/chat-photo/manifest.json'
import PhotoExtensionJournal from './PhotoExtensionJournal'

const transfers=new Map()
const extensionDownload='/downloads/extension-photos-chatgpt.zip'
async function readImage(id,url,index){
  let response
  try{
    response=await fetch(url,{credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(20000)})
    if(!response.ok||!response.headers.get('content-type')?.startsWith('image/'))throw Error()
    return await response.blob()
  }catch{
    if(!index)throw Error('Le fond du compte est inaccessible. Vérifie le fond enregistré puis réessaie.')
    const params=new URLSearchParams({view:'task-image',id,image:url})
    response=await authenticatedFetch('/api/catalog?'+params,{signal:AbortSignal.timeout(35000)})
    if(!response.ok)throw Error((await response.json().catch(()=>({}))).error||'La photo est momentanément inaccessible.')
    return response.blob()
  }
}
function base64(blob) {
  return new Promise((resolve,reject)=>{
    const reader=new FileReader()
    reader.onerror=()=>reject(Error('Lecture de la photo impossible.'))
    reader.onload=()=>resolve(reader.result.split(',')[1])
    reader.readAsDataURL(blob)
  })
}
function sameTask(row,detail) {
  if(detail.draft||detail.submitted_at||row.submitted_at) throw Error('Cet article est déjà traité.')
  if(detail.sku!==row.sku||detail.size!==row.size_label) throw Error('Le SKU ou la taille a changé. Actualise la file.')
}
async function verifiedTask(row,{getTask,requestPriceCheck,readPriceCheck,onTaskChecked},signal,waiting) {
  let detail=await getTask(row.id)
  signal.throwIfAborted()
  sameTask(row,detail)
  if(detail.rule_reason==='unverified'){
    await awaitPriceCheck(row.id,requestPriceCheck,readPriceCheck,signal,waiting)
    detail=await getTask(row.id)
    signal.throwIfAborted()
    onTaskChecked?.(row.id)
    sameTask(row,detail)
  }
  if(detail.rule_reason||detail.rule_warning) {
    const label=reasonLabels[detail.rule_reason]
    return {blocked:[...new Set([label,detail.rule_warning].filter(Boolean))].join(' · ')||'Critères de prix non confirmés.'}
  }
  const cost=detail.verified_purchase_price
  if(!Number.isFinite(cost)||cost<=0) throw Error('Le prix SHEIN de cette taille reste à confirmer.')
  return {detail,cost}
}

function trackingPrompt(row,resources){
  const prompt=accountGenerationPrompt(resources||{})
  if(!prompt)throw Error('Renseigne le prompt de ce compte.')
  return prompt+'\n\nRéférence de suivi : '+row.sku+'. Ne pas inscrire cette référence sur les images.'
}

async function submit(row,mode,api,signal,update,extension) {
  const {detail,cost,blocked}=await verifiedTask(row,api,signal,text=>update({state:'waiting',text}))
  if(blocked)return {state:'blocked',text:blocked}
  const confirmed='Taille '+row.size_label+' · '+cost.toLocaleString('fr-FR',{style:'currency',currency:'EUR'})
  update({state:'running',text:confirmed+' · préparation du chat…'})
  const resources=await api.getResources(row.id)
  signal.throwIfAborted()
  const photos=mergeGalleryPhotos([detail.product.photo_url],detail.product.photos)
  const prompt=trackingPrompt(row,resources)
  if(!resources?.background) throw Error('Renseigne le fond de ce compte.')
  if(!photos.length) throw Error('Aucune photo fournisseur disponible.')
  const urls=[resources.background,...photos]
  const token=crypto.randomUUID()
  async function confirm(){
    const current=await api.getTask(row.id)
    sameTask(row,current)
    for(const field of ['id','supplier_id','supplier_sku','color']){
      if(detail.product[field]&&detail.product[field]!==current.product?.[field]){
        throw Error('La référence ou la couleur de la robe a changé. Vérifie la fiche dans Stock Vinted.')
      }
    }
    if(current.rule_reason||current.rule_warning||!Number.isFinite(current.verified_purchase_price)||current.verified_purchase_price<=0){
      throw Error(current.rule_warning||'Le prix SHEIN de cette taille doit être confirmé avant la génération.')
    }
    return true
  }
  async function read(index){
    if(!Number.isInteger(index)||index<0||index>=urls.length) throw Error('Photo inconnue.')
    if(extension&&index===0)await confirm()
    const {blob,ext}=await photoFile(await readImage(row.id,urls[index],index))
    if(blob.size>20*1024*1024) throw Error('Une photo dépasse 20 Mo.')
    return {ext,base64:await base64(blob)}
  }
  const request={action:'run',id:row.id,token,mode,count:urls.length,prompt}
  if(extension){
    const reader=registerExtensionPhotos(token,row.id,read,confirm)
    try {
      const result=await requestPhotoExtension({...request,autoSend:true})
      if(result.state==='running')reader.started()
      else reader.release()
      return {...result,tracked:result.state==='running'?Date.now():null,cost:confirmed}
    }catch(error){reader.release();throw error}
  }
  transfers.set(token,read)
  window.stockVintedReadRobotPhoto=(token,index)=>{
    const read=transfers.get(token)
    if(!read) throw Error('Transfert expiré. Relance cet article.')
    return read(index)
  }
  try {
    const result=await window.stockVintedPhotoRobot(request)
    return result.state==='sent'?{...result,cost:confirmed}:result
  } finally {transfers.delete(token)}
}

export default function PhotoRobot({rows,getTask,getResources,requestPriceCheck,readPriceCheck,onTaskChecked}) {
  const [extension,setExtension]=useState(false)
  const needsUpdate=Boolean(extension&&extension.localeCompare(photoManifest.version,'en',{numeric:true})<0)
  const connected=extension||typeof window.stockVintedPhotoRobot==='function'
  const request=extension?requestPhotoExtension:window.stockVintedPhotoRobot
  const [status,setStatus]=useState({}),[local,setLocal]=useState({}),[checked,setChecked]=useState(null)
  const [mode,setMode]=useState('extra'),[busy,setBusy]=useState(false),[ready,setReady]=useState(false),[error,setError]=useState('')
  const lock=useRef(false),live=useRef(true),controller=useRef(null)
  const [batchIds,setBatchIds]=useState([])
  const api={getTask,getResources,requestPriceCheck,readPriceCheck,onTaskChecked}
  const ids=JSON.stringify([...new Set([...rows.map(r=>r.id),...batchIds])])
  useEffect(()=>watchPhotoExtension(setExtension),[])
  useEffect(()=>{
    live.current=true
    return ()=>{live.current=false;controller.current?.abort()}
  },[])
  useEffect(()=>{
    if(!connected||needsUpdate||ids==='[]') return
    let current=true,timer
    async function refresh() {
      try {
        const next=await request({action:'status',ids:JSON.parse(ids)})
        if(current){setStatus(next);setReady(true);setError('')}
      } catch(e){if(current){setReady(false);setError(e.message)}}
      if(current) timer=setTimeout(refresh,1000)
    }
    refresh()
    return ()=>{current=false;clearTimeout(timer)}
  },[connected,needsUpdate,request,ids])
  function state(id){
    const own=local[id],remote=status[id]
    if(remote?.state==='running'||(own?.tracked&&remote&&remote.state!=='ready'))return {...remote,cost:own?.cost}
    if(own?.tracked&&remote?.state==='ready'&&Date.now()-own.tracked>5000)return {state:'check',text:'Envoi incertain. Vérifie le chat ouvert avant de recommencer.'}
    return own||remote||{}
  }
  const available=rows.filter(r=>!r.submitted_at&&!['sent','prepared','waiting','running','check'].includes(state(r.id).state))
  const preparing=busy||(extension&&batchIds.some(id=>state(id).state==='running'))
  const picked=preparing?batchIds:checked===null?available.slice(0,4).map(r=>r.id):checked.filter(id=>available.some(r=>r.id===id))
  const counts={}
  for(const id of batchIds){const key=state(id).state;counts[key]=(counts[key]||0)+1}
  function toggle(id) {
    setChecked(picked.includes(id)?picked.filter(v=>v!==id):[...picked,id].slice(0,4))
  }
  async function launch() {
    if(lock.current||preparing||needsUpdate||!ready||!picked.length) return
    lock.current=true;setBatchIds(picked);setBusy(true)
    controller.current=new AbortController()
    const signal=controller.current.signal
    const batch=rows.filter(r=>picked.includes(r.id))
    setLocal(old=>({...old,...Object.fromEntries(batch.map(r=>[r.id,{state:'running',text:'Lecture de la fiche…'}]))}))
    await Promise.all(batch.map(async row=>{
      let result
      const update=value=>{if(live.current)setLocal(old=>({...old,[row.id]:value}))}
      try {result=await submit(row,mode,api,signal,update,extension)}
      catch(e){result=e.name==='AbortError'?{state:'cancelled',text:'Attente arrêtée'}:{state:'error',text:e.message||'Transfert interrompu.'}}
      update(result)
    }))
    lock.current=false
    if(live.current){setBusy(false);setChecked(null)}
  }
  async function reset(row) {
    if(needsUpdate||!window.confirm('As-tu vérifié le chat de '+row.sku+' ? Autoriser un nouvel envoi peut créer une deuxième génération.')) return
    try {
      await request({action:'reset',id:row.id})
      setLocal(s=>({...s,[row.id]:{state:'ready',text:''}}))
      setChecked([row.id])
    } catch(e){setError(e.message)}
  }
  const journal=<PhotoExtensionJournal connected={Boolean(extension&&!needsUpdate)} rows={rows}/>
  if(!connected) return <section className="sh-source sh-photo-robot" aria-label="Extension photo pour ChatGPT">
    <h2>Générer les photos dans ChatGPT</h2>
    <p>Choisis jusqu’à quatre robes. L’extension envoie le fond, les photos et le prompt dans un chat par robe quand tu cliques sur Lancer.</p>
    <a className="underline" href={extensionDownload} download>Télécharger l’extension photo</a>
    <details className="mt-2"><summary>Installer dans Chrome ou Edge</summary>
      <ol className="list-decimal space-y-1 pl-6 pt-2 text-sm"><li>Décompresse le ZIP dans un dossier que tu garderas sur ce PC.</li>
        <li>Ouvre <code>chrome://extensions</code> dans Chrome ou <code>edge://extensions</code> dans Edge. Active le <strong>Mode développeur</strong>.</li>
        <li>Clique sur <strong>Charger l’extension non empaquetée</strong> et choisis le dossier contenant <code>manifest.json</code>.</li>
        <li>Ouvre ChatGPT dans ce navigateur et connecte-toi. Actualise ensuite Stock Vinted, sélectionne tes robes et clique sur <strong>Lancer</strong>.</li></ol></details>
    {journal}</section>
  if(!rows.length&&!batchIds.length&&!needsUpdate)return journal
  return <section className="sh-source sh-photo-robot" aria-label="Robot photo pour ChatGPT">
    <h2>Générer les photos dans ChatGPT</h2>
    {needsUpdate&&<div className="sh-warning">
      <a className="underline" href={extensionDownload} download>Télécharger la mise à jour {photoManifest.version}</a>
      <p>Extrais le ZIP dans le dossier de l’extension, remplace les fichiers puis clique sur ↻ dans la page des extensions de ton navigateur. Actualise ensuite Stock Vinted.</p>
    </div>}
    <p>{extension?'En cliquant sur Lancer, tu autorises l’extension à envoyer le fond, les photos et le prompt dans un chat par robe. Garde Stock Vinted ouvert pendant l’envoi.':'Sélectionne jusqu’à quatre articles. Chaque robe aura son propre chat.'}</p>
    <div className="sh-robot-choices">{rows.map(row=>{
      const s=state(row.id),included=picked.includes(row.id)
      return <div key={row.id}><label><input type="checkbox" checked={included} disabled={needsUpdate||preparing||!ready||!available.includes(row)||(!included&&picked.length>=4)} onChange={()=>toggle(row.id)}/>
        <span>{row.product?.title||row.sku}<small>{row.sku} · Taille {row.size_label}</small></span></label>
        {s.text&&<small>{s.text}</small>}{s.cost&&<small>{s.cost}</small>}
        {['check','sent','prepared'].includes(s.state)&&<button type="button" className="underline" disabled={needsUpdate||preparing} onClick={()=>reset(row)}>Autoriser un nouvel envoi</button>}</div>
    })}</div>
    <div className="sh-robot-actions"><label>Réflexion <select value={mode} disabled={needsUpdate||preparing} onChange={e=>setMode(e.target.value)}>
      <option value="extra">Très élevé</option><option value="high">Élevé</option></select></label>
      <button className="sh-primary" type="button" disabled={needsUpdate||preparing||!ready||!picked.length} onClick={launch}>
        {preparing?'Envoi en cours…':'Lancer '+picked.length+(extension?' génération':' chat')+(picked.length>1?'s':'')}</button>
      <a href="https://chatgpt.com/images" target="_blank" rel="noreferrer">Ouvrir Images ↗</a></div>
    {batchIds.length>0&&<div className="sh-robot-result" role="status">
      <strong>{counts.sent||0} / {batchIds.length} envoyés à ChatGPT</strong>
      {counts.waiting>0&&<span> · {counts.waiting} en attente du prix SHEIN. Garde cette page et le robot SHEIN ouverts.</span>}
      {counts.blocked>0&&<span> · {counts.blocked} hors critères ou sans prix confirmé.</span>}
      {counts.error>0&&<span> · {counts.error} en erreur. Le motif figure sous la robe.</span>}
      {counts.check>0&&<span> · {counts.check} envoi(s) à vérifier dans ChatGPT.</span>}
      {counts.cancelled>0&&<span> · {counts.cancelled} attente(s) arrêtée(s).</span>}
      {busy&&counts.waiting>0&&<button type="button" className="ml-3 underline" onClick={()=>controller.current?.abort()}>Arrêter l’attente</button>}
    </div>}
    {error&&<p role="alert">{error}</p>}
    {journal}
  </section>
}
