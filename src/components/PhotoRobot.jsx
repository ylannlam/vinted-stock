import {useEffect,useRef,useState} from 'react'
import {mergeGalleryPhotos} from '../../tools/shein-collector/photos.mjs'
import {accountGenerationPrompt,photoFile,requestedPhotoCount} from '../lib/photoRobot'
import {usePersistedState} from '../lib/usePersistedState'
import {safeUrl} from '../lib/fulfillment'
import {authenticatedFetch,catalogRequest} from '../lib/api'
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
function trackingPrompt(row,resources){
  const prompt=accountGenerationPrompt(resources||{})
  if(!prompt)throw Error('Renseigne le prompt de ce compte.')
  return prompt+'\n\nRéférence de suivi : '+row.sku+'. Ne pas inscrire cette référence sur les images.'
}

async function submit(row,mode,api,signal,update,extension,tabLimit) {
  const detail=await api.getTask(row.id)
  signal.throwIfAborted()
  sameTask(row,detail)
  if(detail.rule_reason)return {state:'blocked',text:detail.rule_warning||'Cette attribution a changé.'}
  const cost=detail.recorded_purchase_price
  const confirmed='Taille '+row.size_label+(Number.isFinite(cost)?' · '+cost.toLocaleString('fr-FR',{style:'currency',currency:'EUR'}):'')
  update({state:'running',text:confirmed+' · préparation du chat…'})
  const resources=await api.getResources(row.id)
  signal.throwIfAborted()
  const photos=mergeGalleryPhotos([detail.product.photo_url],detail.product.photos)
  let prompt=trackingPrompt(row,resources)
  if(!resources?.background) throw Error('Renseigne le fond de ce compte.')
  if(!photos.length) throw Error('Aucune photo fournisseur disponible.')
  const urls=[resources.background,...photos]
  const token=crypto.randomUUID()
  let deposit
  if(typeof extension==='string'&&extension.localeCompare('1.4.0','en',{numeric:true})>=0&&row.account&&detail.product?.id){
    const reference=crypto.randomUUID()
    const {authorizePhotoDeposit}=await import('../lib/generatedPhotoDeposit')
    deposit={sku:row.sku,reference,minimum:requestedPhotoCount(resources)}
    authorizePhotoDeposit(token,{...deposit,id:row.id,account:row.account,size:row.size_label,productId:detail.product.id})
    if(extension.localeCompare('1.4.1','en',{numeric:true})>=0){
      const first=prompt.indexOf('\n')
      if(first>=0)prompt=prompt.slice(0,first)+'\nRepère de génération : '+reference+'. Référence de suivi : '+row.sku+'.'+prompt.slice(first)
    }
    prompt+='\nJoins chaque vue finale comme une image distincte visible dans ta réponse, dans l’ordre demandé.'
    // Older clients depend on the numbered exports. Recent clients can import the
    // finished gallery directly, without waiting for a separate file export.
    if(extension.localeCompare('1.4.4','en',{numeric:true})>=0&&extension.localeCompare('1.4.6','en',{numeric:true})<0){
      prompt+='\nAjoute à ta réponse un lien de téléchargement par photo finale en pleine résolution. Nomme les fichiers dans l’ordre '+reference+'-01.png, puis -02.png et ainsi de suite. Utilise uniquement les fichiers réellement générés.'
    }
    prompt+='\nRepère de génération : '+reference+'. Ne pas inscrire ce repère sur les images.'
    if(extension.localeCompare('1.4.8','en',{numeric:true})>=0){
      prompt+='\nAprès la dernière photo, écris sur une ligne à part « FINI '+reference+' » dans la conversation uniquement.'
    }
  }
  async function confirm(){
    const current=await api.getTask(row.id)
    sameTask(row,current)
    for(const field of ['id','supplier_id','supplier_sku','color']){
      if(detail.product[field]&&detail.product[field]!==current.product?.[field]){
        throw Error('La référence ou la couleur de la robe a changé. Vérifie la fiche dans Stock Vinted.')
      }
    }
    if(current.rule_reason)throw Error(current.rule_warning||'Cette attribution a changé.')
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
      const result=await requestPhotoExtension({...request,autoSend:true,tabLimit,...(deposit?{deposit}:{})})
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

export default function PhotoRobot({rows,getTask,getResources,onGenerated}) {
  const [extension,setExtension]=useState(false)
  const olderThan=version=>Boolean(extension&&extension.localeCompare(version,'en',{numeric:true})<0)
  const needsUpdate=olderThan('1.2.2'),updateAvailable=olderThan(photoManifest.version)
  const adjustable=Boolean(extension)&&!olderThan('1.3.0')
  const [preferredTabs,setPreferredTabs]=usePersistedState('photo-chat-tab-limit',4)
  const tabLimit=adjustable&&Number.isInteger(preferredTabs)&&preferredTabs>=1&&preferredTabs<=10?preferredTabs:4
  const connected=extension||typeof window.stockVintedPhotoRobot==='function'
  const request=extension?requestPhotoExtension:window.stockVintedPhotoRobot
  const [status,setStatus]=useState({}),[local,setLocal]=useState({}),[checked,setChecked]=useState(null)
  const [mode,setMode]=useState('extra'),[busy,setBusy]=useState(false),[ready,setReady]=useState(false),[error,setError]=useState('')
  const lock=useRef(false),live=useRef(true),controller=useRef(null)
  const [lastBatch,setLastBatch]=useState({ids:[],startedAt:0})
  const batchIds=lastBatch.ids
  const api={getTask,getResources}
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
  const reported=useRef(new Set())
  useEffect(()=>{
    const ids=Object.keys(status).filter(id=>status[id]?.state==='generated'&&!reported.current.has(id))
    if(ids.length){ids.forEach(id=>reported.current.add(id));onGenerated?.(ids)}
  },[status,onGenerated])
  function state(id){
    const own=local[id],remote=status[id]
    if(remote?.pendingDeposit||remote?.deposited)return {...remote,cost:own?.cost}
    if(remote?.state==='generated'||own?.state==='generated'||rows.some(row=>row.id===id&&row.images_generated))return {state:'generated',text:'Images générées',url:remote?.url||own?.url,cost:own?.cost}
    if(remote?.state==='running'||(own?.tracked&&remote&&remote.state!=='ready'))return {...remote,cost:own?.cost}
    if(own?.tracked&&remote?.state==='ready'&&Date.now()-own.tracked>5000)return {state:'check',text:'Envoi incertain. Vérifie le chat ouvert avant de recommencer.'}
    return own||remote||{}
  }
  const available=rows.filter(r=>!r.submitted_at&&!['generated','submitted','sent','prepared','running','depositing','check'].includes(state(r.id).state))
  const preparing=busy||(extension&&batchIds.some(id=>state(id).state==='running'))
  const picked=preparing?batchIds:checked===null?available.slice(0,tabLimit).map(r=>r.id):checked.filter(id=>available.some(r=>r.id===id)).slice(0,tabLimit)
  const counts={}
  for(const id of batchIds){const key=state(id).state;counts[key]=(counts[key]||0)+1}
  function toggle(id) {
    setChecked(picked.includes(id)?picked.filter(v=>v!==id):[...picked,id].slice(0,tabLimit))
  }
  async function launch() {
    if(lock.current||preparing||needsUpdate||!ready||!picked.length) return
    lock.current=true;setLastBatch({ids:picked,startedAt:Date.now()});setBusy(true)
    controller.current=new AbortController()
    const signal=controller.current.signal
    const batch=rows.filter(r=>picked.includes(r.id))
    setLocal(old=>({...old,...Object.fromEntries(batch.map(r=>[r.id,{state:'running',text:'Lecture de la fiche…'}]))}))
    await Promise.all(batch.map(async row=>{
      let result
      const update=value=>{if(live.current)setLocal(old=>({...old,[row.id]:value}))}
      try {result=await submit(row,mode,api,signal,update,extension,tabLimit)}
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
  const [recovery,setRecovery]=useState({})
  const nextRecovery=useRef(new Map())
  useEffect(()=>{
    if(!extension||olderThan('1.4.2'))return
    for(const row of rows){
      if(!status[row.id]?.needsDepositRecovery||Date.now()<(nextRecovery.current.get(row.id)||0))continue
      nextRecovery.current.set(row.id,Infinity)
      void recoverImages(row,true)
    }
  },[extension,rows,status])
  async function recoverImages(row,automatic=false){
    setRecovery(prev=>({...prev,[row.id]:{busy:true}}))
    try{
      const {findPhotoDeposit}=await import('../lib/generatedPhotoDeposit')
      const grant=findPhotoDeposit(row)
      if(!grant&&automatic){setRecovery(prev=>({...prev,[row.id]:{}}));return}
      if(!grant)throw Error('Ouvre l’onglet Stock Vinted qui a lancé cette génération pour reprendre son dépôt.')
      const minimum=grant.minimum??requestedPhotoCount(await getResources(row.id))
      const next=await request({action:'recover-deposit',openExistingOnly:automatic,id:row.id,sku:row.sku,token:grant.token,reference:grant.reference,minimum})
      setStatus(prev=>({...prev,[row.id]:next}))
      setRecovery(prev=>({...prev,[row.id]:{}}))
    }catch(e){setRecovery(prev=>({...prev,[row.id]:{error:e.message}}))}
    finally{nextRecovery.current.set(row.id,Date.now()+30000)}
  }
  async function confirmImages(row) {
    if(!window.confirm('Les images de cette robe sont-elles prêtes dans ChatGPT ?'))return
    try {
      await catalogRequest('POST',{action:'confirm-generated-photos',id:row.id,sku:row.sku})
      setLocal(s=>({...s,[row.id]:{...s[row.id],state:'generated',text:'Images générées'}}))
      onGenerated?.([row.id])
      if(extension&&!needsUpdate)await request({action:'confirm-generated',id:row.id})
    } catch(e){setError(e.message)}
  }
  const statusLabel={depositing:'Dépôt des photos',running:'Préparation',submitted:'Demande transmise',sent:'Génération en cours',generated:'Images générées',check:'À confirmer',error:'Envoi interrompu',blocked:'Hors critères',prepared:'Brouillon prêt',cancelled:'Annulé'}
  const journal=<PhotoExtensionJournal connected={Boolean(extension&&!needsUpdate)} rows={rows} batchIds={batchIds} batchStartedAt={lastBatch.startedAt}/>
  if(!connected) return <section className="sh-source sh-photo-robot" aria-label="Extension photo pour ChatGPT">
    <h2>Générer les photos dans ChatGPT</h2>
    <p>L’extension ouvre un chat par article et y envoie le fond, les photos et le prompt du compte.</p>
    <a className="underline" href={extensionDownload} download>Télécharger l’extension photo</a>
    <details className="mt-2"><summary>Installer dans Chrome ou Edge</summary>
      <ol className="list-decimal space-y-1 pl-6 pt-2 text-sm"><li>Décompresse le ZIP dans un dossier que tu garderas sur ce PC.</li>
        <li>Ouvre <code>chrome://extensions</code> dans Chrome ou <code>edge://extensions</code> dans Edge. Active le <strong>Mode développeur</strong>.</li>
        <li>Clique sur <strong>Charger l’extension non empaquetée</strong> et choisis le dossier contenant <code>manifest.json</code>.</li>
        <li>Ouvre ChatGPT dans ce navigateur et connecte-toi. Actualise ensuite Stock Vinted, sélectionne tes robes et clique sur <strong>Lancer</strong>.</li></ol></details>
    {journal}</section>
  if(!rows.length&&!batchIds.length&&!updateAvailable)return journal
  return <section className="sh-source sh-photo-robot" aria-label="Robot photo pour ChatGPT">
    <h2>Générer les photos dans ChatGPT</h2>
    {updateAvailable&&<div className="sh-warning">
      <a className="underline" href={extensionDownload} download>Télécharger la mise à jour {photoManifest.version}</a>
      <p>Extrais le ZIP dans le dossier de l’extension, remplace les fichiers puis clique sur ↻ dans la page des extensions de ton navigateur. Actualise ensuite Stock Vinted.</p>
    </div>}
    <p>{extension&&!olderThan('1.4.0')?'Garde Stock Vinted ouvert. Les photos sont déposées sur l’annonce de chaque compte avant la fermeture du chat.':'Garde Stock Vinted ouvert pendant l’envoi. Chaque onglet se ferme quand ses images sont prêtes.'}</p>
    <div className="sh-robot-actions"><label>Réflexion <select value={mode} disabled={needsUpdate||preparing} onChange={e=>setMode(e.target.value)}>
      <option value="extra">Très élevé</option><option value="high">Élevé</option></select></label>
      {adjustable&&<label>Onglets simultanés <select value={tabLimit} disabled={needsUpdate||preparing} onChange={e=>{
        const limit=Number(e.target.value)
        setPreferredTabs(limit);setChecked(ids=>ids===null?null:ids.slice(0,limit))
      }}>{Array.from({length:10},(_,i)=><option key={i+1} value={i+1}>{i+1}</option>)}</select></label>}
      <button className="sh-primary" type="button" disabled={needsUpdate||preparing||!ready||!picked.length} onClick={launch}>
        {preparing?'Envoi en cours…':'Lancer '+picked.length+(extension?' génération':' chat')+(picked.length>1?'s':'')}</button>
      <a href="https://chatgpt.com/images" target="_blank" rel="noreferrer">Ouvrir Images ↗</a></div>
    {batchIds.length>0&&<div className="sh-robot-result" role="status">
      <strong>Dernier lot · {counts.generated||0} / {batchIds.length} robes avec images générées</strong>
      <progress aria-label="Robes avec images générées" value={counts.generated||0} max={batchIds.length}/>
      {((!counts.check && !counts.submitted) || counts.sent || counts.depositing || counts.generated) ? <span>{(counts.sent||0)+(counts.depositing||0)+(counts.generated||0)} / {batchIds.length} envoyés à ChatGPT</span> : null}
      {counts.depositing>0&&<span> · {counts.depositing} en cours de dépôt</span>}
      {counts.submitted>0&&<span> · {counts.submitted} en attente de confirmation</span>}
      {counts.blocked>0&&<span> · {counts.blocked} hors des critères de répartition.</span>}
      {counts.error>0&&<span> · {counts.error} en erreur</span>}
      {counts.check>0&&<span> · {counts.check} envoi(s) à vérifier dans ChatGPT</span>}
      {counts.cancelled>0&&<span> · {counts.cancelled} annulé(s)</span>}
    </div>}
    <div className="sh-robot-choices">{rows.map(row=>{
      const s=state(row.id),included=picked.includes(row.id),photo=safeUrl(row.product?.photo_url)||safeUrl(row.product?.first_photo)
      const details=['running','sent','depositing','error','blocked','check'].includes(s.state)
      return <div key={row.id} className={'sh-robot-card'+(included?' is-picked':'')} data-photo-state={s.state||'ready'}>
        <label><input type="checkbox" checked={included} disabled={needsUpdate||preparing||!ready||!available.includes(row)||(!included&&picked.length>=tabLimit)} onChange={()=>toggle(row.id)}/>
          {photo&&<img src={photo} alt="" loading="lazy" referrerPolicy="no-referrer"/>}
          <span><strong title={row.product?.title}>{row.product?.title||row.sku}</strong><small>{row.sku}</small>
            <small>{s.cost||'Taille '+row.size_label}</small></span></label>
        <div className="sh-robot-card-foot"><span className="sh-photo-state">{s.deposited?'Photos déposées':statusLabel[s.state]||'À lancer'}</span>
          {s.url&&<a href={s.url} target="_blank" rel="noreferrer">Ouvrir le chat ↗</a>}</div>
        {details&&s.text&&<small className="sh-robot-detail">{s.text}</small>}
        {extension&&!olderThan('1.4.1')&&(s.url||!olderThan('1.4.2'))&&['depositing','check','sent','submitted'].includes(s.state)&&
          <button type="button" className="sh-confirm-photos" disabled={recovery[row.id]?.busy} onClick={()=>recoverImages(row)}>Reprendre le dépôt</button>}
        {recovery[row.id]?.error&&<p role="alert">{recovery[row.id].error}</p>}
        {!s.pendingDeposit&&['check','sent','submitted'].includes(s.state)&&<button type="button" className="sh-confirm-photos" onClick={()=>confirmImages(row)}>Marquer comme générées</button>}
        {!s.pendingDeposit&&['check','sent','prepared'].includes(s.state)&&<button type="button" className="sh-retry-photo" disabled={needsUpdate||preparing} onClick={()=>reset(row)}>Autoriser un nouvel envoi</button>}
      </div>
    })}</div>
    {error&&<p role="alert">{error}</p>}
    {journal}
  </section>
}
