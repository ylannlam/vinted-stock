import {useEffect,useRef,useState} from 'react'
import {mergeGalleryPhotos} from '../../tools/shein-collector/photos.mjs'
import {accountGenerationPrompt,originalPhoto,photoFile,requestedPhotoCount,sourceTooSmall} from '../lib/photoRobot'
import {usualViews,viewFiles} from '../lib/dressViews'
import {usePersistedState} from '../lib/usePersistedState'
import {safeUrl} from '../lib/fulfillment'
import {authenticatedFetch,catalogRequest} from '../lib/api'
import {watchPhotoExtension,requestPhotoExtension,registerExtensionPhotos} from '../lib/chatPhotoExtension'
import {acceptedIds,confirmStop,forgetFinished,knownStop,newStop,noteAccepted,readOrders,screenFollows,stopQueue,trackLaunch,watchStop} from '../lib/photoStop'
import {redoHandled,redoPending,redoPlan} from '../lib/photoRedo'
import photoManifest from '../../extensions/chat-photo/manifest.json'
import PhotoExtensionJournal from './PhotoExtensionJournal'
import PhotoChainRemote from './PhotoChainRemote'

const transfers=new Map()
// Effort chosen for GPT-6 Luna (15/12/2026): « Élevé » or « Moyen », kept from one launch to the next.
const photoLevels=['high','medium']
function usePersistedPhotoLevel(){
  const [saved,setSaved]=usePersistedState('photo-level','medium')
  return [photoLevels.includes(saved)?saved:'medium',setSaved]
}
const extensionDownload='/downloads/extension-photos-chatgpt.zip'
async function readImage(id,url,index){
  let response
  // Full-size file first: a gallery thumbnail is too small for ChatGPT to copy the dress.
  const original=originalPhoto(url),small=Error('La photo de cette robe n’est disponible qu’en miniature : ChatGPT la copierait mal. Réessaie plus tard, ou remplace la photo dans le catalogue.')
  if(original!==url){
    // Two tries: one slow answer must not send a 220×293 thumbnail instead of the real photo.
    for(let k=0;k<2;k++){
      try{
        response=await fetch(original,{credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(20000)})
        if(response.ok&&response.headers.get('content-type')?.startsWith('image/'))return await response.blob()
        if(response.status===404)break
      }catch{}
    }
  }
  try{
    response=await fetch(url,{credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(20000)})
    if(!response.ok||!response.headers.get('content-type')?.startsWith('image/'))throw Error()
    const blob=await response.blob()
    if(index&&original!==url&&await sourceTooSmall(blob))throw small
    return blob
  }catch(e){
    if(e===small)throw e
    if(!index)throw Error('Le fond du compte est inaccessible. Vérifie le fond enregistré puis réessaie.')
    const params=new URLSearchParams({view:'task-image',id,image:url})
    response=await authenticatedFetch('/api/catalog?'+params,{signal:AbortSignal.timeout(35000)})
    if(!response.ok)throw Error((await response.json().catch(()=>({}))).error||'La photo est momentanément inaccessible.')
    const blob=await response.blob()
    if(original!==url&&await sourceTooSmall(blob))throw small
    return blob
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
// The extension imports exactly this many views. Extra or missing views are kept aside for sorting.
export const MAX_QUEUE=50
function trackingPrompt(row,resources,count,robes,checked){
  const prompt=accountGenerationPrompt(resources||{},robes,{checked})
  if(!prompt)throw Error('Renseigne le prompt de ce compte.')
  return prompt+(count?'\n\nLivre exactement '+count+' image'+(count>1?'s':'')+' finale'+(count>1?'s':'')+', ni plus ni moins.':'')+
    '\n\nRéférence de suivi : '+row.sku+'. Ne pas inscrire cette référence sur les images.'
}

// Coupure pendant la lecture de la fiche, avant tout chat : la robe pourra repartir seule un peu plus tard.
async function early(read,signal){
  try{return await read()}
  // Un arrêt demandé par l'utilisateur n'est pas une coupure : la robe ne repart pas toute seule.
  catch(e){if(!signal.aborted&&(e.transient||/indisponible/i.test(e.message||'')))e.beforeChat=true;throw e}
}
async function submit(row,mode,api,signal,update,extension,tabLimit) {
  const detail=await early(()=>api.getTask(row.id),signal)
  signal.throwIfAborted()
  sameTask(row,detail)
  if(detail.rule_reason)return {state:'blocked',text:detail.rule_warning||'Cette attribution a changé.'}
  const cost=detail.recorded_purchase_price
  const confirmed='Taille '+row.size_label+(Number.isFinite(cost)?' · '+cost.toLocaleString('fr-FR',{style:'currency',currency:'EUR'}):'')
  update({state:'running',text:confirmed+' · préparation du chat…'})
  const resources=await early(()=>api.getResources(row.id),signal)
  signal.throwIfAborted()
  const gallery=mergeGalleryPhotos([detail.product.photo_url],detail.product.photos)
  // ChatGPT limite les fichiers joints : le fond, la face et le dos, rien d'autre. Repérage en panne : ordre habituel de SHEIN.
  const views=gallery.length&&api.getViews?await api.getViews(row.id).catch(()=>null):null
  signal.throwIfAborted()
  const photos=viewFiles(views?.front?views:usualViews(gallery))
  // The automatic deposit needs the listing's account and product, and the number of views to import.
  const depositing=!!extension&&!!row.account&&!!detail.product?.id
  const minimum=requestedPhotoCount(resources)
  if(depositing&&!minimum)throw Error('Écris dans le prompt du compte combien de photos générer, par exemple « Génère 3 photos ». L’extension dépose exactement ce nombre.')
  // Repérage en panne ou jamais fait : le texte n'affirme pas que la deuxième photo est le dos.
  let prompt=trackingPrompt(row,resources,depositing?minimum:0,photos.length,!!views?.front&&views.by!=='usual')
  if(!resources?.background) throw Error('Renseigne le fond de ce compte.')
  if(!photos.length) throw Error('Aucune photo fournisseur disponible.')
  const urls=[resources.background,...photos]
  const token=crypto.randomUUID()
  let deposit
  if(depositing){
    const reference=crypto.randomUUID()
    const {authorizePhotoDeposit}=await import('../lib/generatedPhotoDeposit')
    deposit={sku:row.sku,reference,minimum}
    authorizePhotoDeposit(token,{...deposit,id:row.id,account:row.account,size:row.size_label,productId:detail.product.id})
    const first=prompt.indexOf('\n')
    if(first>=0)prompt=prompt.slice(0,first)+'\nRepère de génération : '+reference+'. Référence de suivi : '+row.sku+'.'+prompt.slice(first)
    prompt+='\nJoins chaque vue finale comme une image distincte visible dans ta réponse, dans l’ordre demandé.'+
      '\nRepère de génération : '+reference+'. Ne pas inscrire ce repère sur les images.'+
      '\nAprès la dernière photo, écris sur une ligne à part « FINI '+reference+' » dans la conversation uniquement.'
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
    let image
    try{image=await readImage(row.id,urls[index],index)}
    catch(error){
      // The account background is a link signed for an hour, and a long queue lasts longer: one fresh link before giving up.
      const fresh=index===0?(await api.getResources(row.id).catch(()=>null))?.background:null
      if(!fresh||fresh===urls[0])throw error
      urls[0]=fresh
      image=await readImage(row.id,fresh,0)
    }
    const {blob,ext}=await photoFile(image)
    if(blob.size>20*1024*1024) throw Error('Une photo dépasse 20 Mo.')
    return {ext,base64:await base64(blob)}
  }
  const request={action:'run',id:row.id,token,mode,count:urls.length,prompt}
  if(extension){
    signal.throwIfAborted()
    const reader=registerExtensionPhotos(token,row.id,read,confirm)
    try {
      const result=await requestPhotoExtension({...request,autoSend:true,tabLimit,...(deposit?{deposit}:{})})
      if(result.state==='running'){reader.started();noteAccepted(row.id);watchStop()}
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

const listingLabel={running:'Annonce en rédaction…',ready:'Prête à poster',review:'Annonce à compléter',error:'Annonce à rédiger',skipped:'Photos déposées'}

// Sale price of every robe = purchase price × coefficient, unless the grid has a tier for it. Admin only.
function PriceCoefficient(){
  const [pricing,setPricing]=useState(null),[value,setValue]=useState(''),[editable,setEditable]=useState(false),[note,setNote]=useState(''),[saving,setSaving]=useState(false)
  useEffect(()=>{laterRequest('GET',undefined,'?view=pricing').then(r=>{setPricing(r.pricing||{tiers:[],above:null});setEditable(!!r.editable);setValue(r.pricing?.above?String(r.pricing.above).replace('.',','):'')}).catch(()=>{})},[])
  if(!pricing)return null
  async function save(e){
    e.preventDefault()
    const above=value.trim()===''?null:value.trim().replace(',','.')
    setSaving(true);setNote('')
    try{const r=await catalogRequest('POST',{action:'pricing',pricing:{tiers:[],above}});setPricing(r.pricing);setNote('Enregistré : appliqué aux prochaines robes déposées.')}
    catch(err){setNote(err.message)}
    finally{setSaving(false)}
  }
  return <form className="sh-robot-actions" onSubmit={save} aria-label="Prix de vente automatique">
    <label>Prix de vente = prix d’achat × <input type="text" inputMode="decimal" style={{width:'4.5rem'}} value={value} disabled={!editable||saving}
      placeholder="2,5" onChange={e=>setValue(e.target.value)} aria-label="Coefficient du prix de vente"/></label>
    {editable&&<button type="submit" disabled={saving}>{saving?'Enregistrement…':'Appliquer à toutes les robes'}</button>}
    <small>{!pricing.above?'Sans coefficient, les photos restent de côté sur la fiche faute de prix. ':''}{note}</small>
  </form>
}

// Side requests (price coefficient, lease) never break the screen, even if the request fails before returning a promise.
const laterRequest=(...args)=>Promise.resolve().then(()=>catalogRequest(...args))
// One id per open tab (kept across account changes) and the robes already sent during this visit.
const chainHolder=crypto.randomUUID()
const chainTried=new Set()
// Robes the extension already holds (sent, « à vérifier »…): left out of the next readings for a while. Otherwise fifty
// of them fill every reading of the queue, and the robes further down never start.
const chainFollowed=new Set()
const notFollowed=r=>!chainFollowed.has(r.id)
// Robes sent back to « À préparer » (series relaunched): the chain may take them again in this tab.
export function forgetChainTried(ids){for(const id of ids){chainTried.delete(id);chainFollowed.delete(id)}}
const idleWait=180000
const againWait=600000
const chainAgain=new Set(),chainRetries=new Map()
// The screen is rebuilt at every account change: the robes followed elsewhere and the failures already shown stay known.
const kept={others:{},local:{}}
// This browser: the extension, its chats and their photos belong to it, whatever the tab.
function photoStation(){
  try{
    const kept=localStorage.getItem('photo-station')
    if(/^[0-9a-f-]{36}$/.test(kept||''))return kept
    const id=crypto.randomUUID()
    localStorage.setItem('photo-station',id)
    return id
  }catch{return chainHolder}
}
const busyStates=['generated','submitted','sent','prepared','running','depositing','check']
// A robe found again after a restart is given two minutes to be taken over before the chain goes on without it.
const orphanWait=120000
// A restart asked from another device reloads the driving page once, like a manual refresh. No clock is compared:
// the request seen at the first reading is the baseline, only a later one counts.
let restartBaseline
let restarting=false
// Answers « stop » with its date, « restart », or null. A tab used by hand follows the stops only.
async function followOrders(restarts){
  try{
    const {restart_at:at,stop_at:stop}=await readOrders()
    if(newStop(stop))return {stop}
    if(!restarts)return null
    if(restartBaseline===undefined){
      restartBaseline=at||null
      // Reloaded for this request: tell the phone the PC took it.
      if(at&&sessionStorage.getItem('photo-chain-restart')===at)void laterRequest('POST',{action:'photo-chain-restart',ack:at}).catch(()=>{})
      return null
    }
    if(!at||at===restartBaseline||sessionStorage.getItem('photo-chain-restart')===at)return null
    sessionStorage.setItem('photo-chain-restart',at)
    return {restart:true}
  }catch{return null}
}
export default function PhotoRobot({rows,getTask,getResources,getViews,onGenerated,loadAllRows=null,allCount=0,accountName=()=>''}) {
  const [extension,setExtension]=useState(false)
  const olderThan=version=>Boolean(extension&&extension.localeCompare(version,'en',{numeric:true})<0)
  // 1.4.8 is the oldest release still in use. It imports the views and reads the FINI marker.
  const needsUpdate=olderThan('1.4.8'),updateAvailable=olderThan(photoManifest.version)
  const adjustable=Boolean(extension)
  const [preferredTabs,setPreferredTabs]=usePersistedState('photo-chat-tab-limit',4)
  const tabLimit=adjustable&&Number.isInteger(preferredTabs)&&preferredTabs>=1&&preferredTabs<=10?preferredTabs:4
  const connected=extension||typeof window.stockVintedPhotoRobot==='function'
  const request=extension?requestPhotoExtension:window.stockVintedPhotoRobot
  const [status,setStatus]=useState({}),[local,setLocal]=useState(()=>kept.local),[checked,setChecked]=useState(null)
  const [mode,setMode]=usePersistedPhotoLevel(),[busy,setBusy]=useState(false),[ready,setReady]=useState(false),[error,setError]=useState('')
  const lock=useRef(false),live=useRef(true),controller=useRef(null)
  const [lastBatch,setLastBatch]=useState({ids:[],startedAt:0}),[recovery,setRecovery]=useState({})
  const batchIds=lastBatch.ids
  const api={getTask,getResources,getViews}
  // The robes still queued from another account are followed too: the stop button must know about them.
  // Robes launched or found again on the other accounts: followed until their photos are saved, shown when they need the user.
  const [others,setOthers]=useState(()=>kept.others)
  const ids=JSON.stringify([...new Set([...rows.map(r=>r.id),...batchIds,...Object.keys(others),...(extension?acceptedIds():[])])].slice(0,100))
  useEffect(()=>{kept.others=others},[others])
  useEffect(()=>{kept.local=Object.fromEntries(Object.entries(local).filter(([,s])=>['error','blocked'].includes(s.state)))},[local])
  const [stopping,setStopping]=useState(false),[halted,setHalted]=useState(null)
  useEffect(()=>watchPhotoExtension(setExtension),[])
  useEffect(()=>{
    live.current=true
    return ()=>{live.current=false;controller.current?.abort()}
  },[])
  useEffect(()=>{
    // Compte ouvert vide mais robes en attente ailleurs : l'extension doit quand même répondre, sinon la chaîne ne démarre pas.
    if(!connected||needsUpdate||ids==='[]'&&!allCount) return
    let current=true,timer
    async function refresh() {
      try {
        const next=await request({action:'status',ids:JSON.parse(ids)})
        forgetFinished(next)
        if(current){setStatus(next);setReady(true);setError('')}
      } catch(e){if(current){setReady(false);setError(e.message)}}
      if(current) timer=setTimeout(refresh,1000)
    }
    refresh()
    return ()=>{current=false;clearTimeout(timer)}
  },[connected,needsUpdate,request,ids,!!allCount])
  const reported=useRef(new Set()),redone=useRef(new Set()),redoing=useRef(new Set())
  useEffect(()=>{
    // Une robe « à refaire » n’est pas annoncée générée : c’est l’ancienne série que l’extension tient encore.
    const ids=Object.keys(status).filter(id=>status[id]?.state==='generated'&&!reported.current.has(id)&&!redoPending(rows.find(r=>r.id===id)))
    if(ids.length){ids.forEach(id=>reported.current.add(id));onGenerated?.(ids)}
  },[status,onGenerated,rows])
  // « Refaire les photos » demandé depuis le téléphone ou un autre PC : l’extension de ce navigateur oublie l’ancienne
  // série, une seule fois par demande. La robe redevient une robe à envoyer.
  useEffect(()=>{
    if(!connected||needsUpdate)return
    const plan=redoPlan(rows,status)
    redoHandled(plan.done)
    for(const row of plan.reset){
      if(redoing.current.has(row.id))continue
      redoing.current.add(row.id)
      Promise.resolve().then(()=>request({action:'reset',id:row.id})).then(()=>{
        redoHandled([row]);forgetChainTried([row.id]);reported.current.delete(row.id);redone.current.add(row.id);quietUntil.current=0
        if(live.current){setLocal(({[row.id]:gone,...rest})=>rest);setStatus(prev=>({...prev,[row.id]:{state:'ready',text:''}}))}
      }).catch(()=>{}).finally(()=>setTimeout(()=>redoing.current.delete(row.id),30000))
    }
  },[rows,status,connected,needsUpdate])
  function state(id){
    const own=local[id],remote=status[id]
    if(remote?.pendingDeposit||remote?.deposited)return {...remote,cost:own?.cost}
    if(remote?.state==='generated'||own?.state==='generated'||rows.some(row=>row.id===id&&row.images_generated))return {state:'generated',text:'Images générées',url:remote?.url||own?.url,cost:own?.cost}
    if(remote?.state==='running'||(own?.tracked&&remote&&remote.state!=='ready'))return {...remote,cost:own?.cost}
    // The extension writes its receipt before any click: a robe it no longer knows has sent nothing (extension updated or restarted).
    if(own?.tracked&&remote?.state==='ready'&&Date.now()-own.tracked>5000)return {state:'error',again:true,text:'Préparation interrompue avant l’envoi. Rien n’est parti.'}
    return own||remote||{}
  }
  const available=rows.filter(r=>!r.submitted_at&&!busyStates.includes(state(r.id).state))
  const away=Object.values(others).filter(r=>!rows.some(x=>x.id===r.id))
  const awayToCheck=away.filter(r=>['error','check','blocked'].includes(state(r.id).state)||recovery[r.id]?.error)
  // Not sent yet, on any account: what the stop button can still take back.
  const waitingToSend=!!extension&&(busy||JSON.parse(ids).some(id=>status[id]?.state==='running'))
  const inChat=JSON.parse(ids).filter(id=>['submitted','sent','depositing'].includes(status[id]?.state)).length
  const preparing=busy||(extension&&batchIds.some(id=>state(id).state==='running'))
  // Beyond the simultaneous tabs, the extension keeps the robes queued and opens each chat when a slot frees up.
  const queueLimit=extension?MAX_QUEUE:tabLimit
  const picked=preparing?batchIds:checked===null?available.slice(0,tabLimit).map(r=>r.id):checked.filter(id=>available.some(r=>r.id===id)).slice(0,queueLimit)
  const counts={}
  for(const id of batchIds){const key=state(id).state;counts[key]=(counts[key]||0)+1}
  function toggle(id) {
    setChecked(picked.includes(id)?picked.filter(v=>v!==id):[...picked,id].slice(0,queueLimit))
  }
  const [sorting,setSorting]=usePersistedState('photo-sorting',{})
  const [listing,setListing]=useState({})
  useEffect(()=>{
    const deposited=({detail})=>{if(detail?.id)setSorting(prev=>{
      const next={...prev}
      if(detail.mismatch)next[detail.id]={count:detail.count,expected:detail.expected}
      else delete next[detail.id]
      return next
    })}
    // Photos saved with their price: the listing (title, bio, Vinted fields) is written right away and lands in "ready to post".
    const writeListing=async id=>{
      setListing(prev=>({...prev,[id]:{state:'running'}}))
      try{
        const r=await catalogRequest('POST',{action:'prepare-listing',id})
        const done=r.status||r.skipped
        setListing(prev=>({...prev,[id]:done==='ready'?{state:'ready'}:done==='review'?{state:'review',missing:r.missing||[]}:done==='running'?{state:'running'}:{state:'skipped'}}))
      }catch(e){setListing(prev=>({...prev,[id]:{state:'error',text:e.message}}))}
    }
    const listingAfterDeposit=({detail})=>{if(detail?.id&&!detail.staged&&!detail.mismatch)void writeListing(detail.id)}
    window.addEventListener('stock-vinted:photos-deposited',listingAfterDeposit)
    window.addEventListener('stock-vinted:photos-deposited',deposited)
    return ()=>{window.removeEventListener('stock-vinted:photos-deposited',deposited);window.removeEventListener('stock-vinted:photos-deposited',listingAfterDeposit)}
  },[])
  function follow(list){
    setOthers(prev=>Object.fromEntries([...Object.entries(prev).filter(([id])=>{const s=state(id);return s.state!=='generated'&&!s.deposited}),...list.map(r=>[r.id,r])].slice(-60)))
  }
  // source: every account's queue, account after account. Otherwise the robes ticked on this page.
  function launch(source=null) {
    if(lock.current||stopping||preparing||needsUpdate||!ready||(!source&&!picked.length)) return
    lock.current=true;setBusy(true);setHalted(null)
    controller.current=new AbortController()
    return trackLaunch(run(source,controller.current.signal))
  }
  async function run(source,signal) {
    let batch
    if(source){
      try{
        // A reading that only met robes already followed looks further down at once, a few times at most.
        for(let turn=0;;turn++){
          batch=(await source())
          // The extension already knows some of them (browser restarted, page reloaded): they are followed, never sent twice.
          const known=extension&&batch.length?await request({action:'status',ids:batch.slice(0,100).map(r=>r.id)}).catch(()=>({})):{}
          // « Refaire les photos » demandé ailleurs : l’ancienne série est oubliée ici, la robe repart avec les autres.
          const redo=redoPlan(batch,known)
          redoHandled(redo.done)
          for(const r of redo.reset){
            try{await request({action:'reset',id:r.id});redoHandled([r]);known[r.id]={state:'ready',text:''};reported.current.delete(r.id);redone.current.add(r.id)}catch{}
          }
          const back=batch.filter(r=>busyStates.includes(known[r.id]?.state))
          if(live.current&&back.length){setStatus(prev=>({...prev,...known}));follow(back)}
          for(const r of back){chainFollowed.add(r.id);const id=r.id;setTimeout(()=>chainFollowed.delete(id),againWait)}
          batch=batch.filter(r=>!back.includes(r))
          if(batch.length||!back.length||turn>=3||signal.aborted)break
        }
        // Stopped while the list was being read: nothing is launched.
        if(signal.aborted)batch=[]
        batch=batch.filter(r=>!r.submitted_at&&!r.images_generated&&(redone.current.has(r.id)||!busyStates.includes(state(r.id).state))).slice(0,MAX_QUEUE)
      }catch(e){setError(e.message);batch=[]}
      // Nothing new to send: the next full reading waits a few minutes (each one costs dozens of database requests).
      if(!batch.length){quietUntil.current=Date.now()+idleWait;lock.current=false;if(live.current)setBusy(false);return}
      quietUntil.current=0
    }else batch=rows.filter(r=>picked.includes(r.id))
    // Another computer is generating some of them: they stay there. The check itself never prevents a launch.
    if(extension){
      const {taken=[]}=await laterRequest('POST',{action:'photo-claims',station:photoStation(),ids:batch.map(r=>r.id)}).catch(()=>({}))
      if(taken.length){
        const elsewhere=batch.filter(r=>taken.includes(r.id))
        batch=batch.filter(r=>!taken.includes(r.id))
        for(const r of elsewhere){chainTried.add(r.id);const id=r.id;setTimeout(()=>chainTried.delete(id),againWait)}
        if(live.current)setLocal(old=>({...old,...Object.fromEntries(elsewhere.map(r=>[r.id,{state:'elsewhere',text:'Déjà en cours sur un autre ordinateur.'}]))}))
        if(!batch.length){if(source)quietUntil.current=Date.now()+idleWait;lock.current=false;if(live.current)setBusy(false);return}
      }
    }
    follow(batch)
    redoHandled(batch.filter(r=>r.redo_at))
    for(const r of batch){chainTried.add(r.id);redone.current.delete(r.id)}
    setLastBatch({ids:batch.map(r=>r.id),startedAt:Date.now()})
    setLocal(old=>({...old,...Object.fromEntries(batch.map(r=>[r.id,{state:'running',text:'Lecture de la fiche…'}]))}))
    // Read the listings a few at a time. The extension then queues every robe in this order.
    const queue=[...batch]
    await Promise.all(Array.from({length:Math.min(4,queue.length)},async()=>{
      for(let row=queue.shift();row;row=queue.shift()){
        let result
        const update=value=>{if(live.current)setLocal(old=>({...old,[row.id]:value}))}
        try {signal.throwIfAborted();result=await submit(row,mode,api,signal,update,extension,tabLimit)}
        catch(e){
          result=e.name==='AbortError'?{state:'cancelled',text:'Attente arrêtée'}:{state:'error',text:e.message||'Transfert interrompu.'}
          // Nothing left for this robe: the next launch may take it.
          if(signal.aborted)chainTried.delete(row.id)
          if(e.beforeChat){const id=row.id;setTimeout(()=>chainTried.delete(id),90000)}
        }
        update(result)
      }
    }))
    lock.current=false
    if(live.current){setBusy(false);setChecked(null)}
  }
  // Page open = generation runs by itself: every account's robes leave, account after account, with no click.
  // One page only drives it (lease on the server). A robe is tried once per visit: a failure waits in « À corriger ».
  const [chain,setChain]=usePersistedState('photo-chain',true)
  const [leader,setLeader]=useState(null)
  // Opened by the Windows robot for a request sent from a phone: the generation starts even if it was unticked here.
  useEffect(()=>{
    const hash=window.location?.hash||''
    if(!/[?&]generer=1\b/.test(hash))return
    setChain(true)
    window.history.replaceState(null,'',hash.split('?')[0])
  },[])
  const automatic=chain&&!!loadAllRows&&!!extension&&!needsUpdate&&ready
  // Stop: nothing new leaves, on this computer or another one, and the robes not sent yet go back to « À préparer ».
  // The messages already in ChatGPT cannot be taken back: their photos arrive and are saved as usual.
  const halting=useRef(false)
  async function stop(asked=null){
    if(halting.current)return
    halting.current=true;setStopping(true);setHalted(null)
    if(loadAllRows)setChain(false)
    controller.current?.abort()
    if(asked)knownStop(asked)
    const told=asked?Promise.resolve(asked):laterRequest('POST',{action:'photo-chain-stop'}).then(r=>{knownStop(r.stop_at);return r.stop_at})
    told.catch(()=>{})
    const result={count:0}
    try{
      const stopped=await stopQueue(JSON.parse(ids))
      for(const id of stopped){chainTried.delete(id);chainRetries.delete(id)}
      if(stopped.length)void laterRequest('POST',{action:'photo-claims',station:photoStation(),release:stopped.slice(0,100)}).catch(()=>{})
      result.count=stopped.length
      if(live.current)setLocal(old=>({...old,...Object.fromEntries(stopped.map(id=>[id,{state:'cancelled',text:'Arrêtée avant l’envoi.'}]))}))
      try{await confirmStop(await told)}
      catch{result.problem='Les autres ordinateurs n’ont pas pu être prévenus : s’il y en a un qui génère, arrête-le aussi.'}
    }catch(e){result.problem='L’arrêt n’est pas confirmé. '+(e.message||'')+' Réessaie.'}
    halting.current=false
    if(live.current){setStopping(false);setHalted(result)}
  }
  const stopNow=useRef(stop)
  stopNow.current=stop
  async function resume(){
    try{await laterRequest('POST',{action:'photo-chain-stop',resume:true});quietUntil.current=0;setHalted(null);setChain(true)}
    catch(e){setHalted({count:0,problem:'La génération n’a pas pu reprendre. '+(e.message||'')})}
  }
  useEffect(()=>{
    if(!automatic){setLeader(null);return}
    let current=true
    const claim=()=>laterRequest('POST',{action:'photo-chain-lease',holder:chainHolder}).then(r=>{if(!current)return;setLeader(!!r.mine);if(r.stopped)void stopNow.current(r.stopped)}).catch(()=>{if(current)setLeader(false)})
    claim()
    const timer=setInterval(claim,30000)
    return ()=>{current=false;clearInterval(timer)}
  },[automatic])
  useEffect(()=>{
    // A reload asked from the phone keeps the lease: no other computer takes over a robe still generating here.
    const release=()=>{if(!restarting)void laterRequest('POST',{action:'photo-chain-lease',holder:chainHolder,release:true}).catch(()=>{})}
    window.addEventListener('pagehide',release)
    return ()=>window.removeEventListener('pagehide',release)
  },[])
  // The page driving the generation (or waiting to, automatic mode on) listens for a restart asked from the phone.
  // A tab used by hand, automatic mode off, is never reloaded.
  const restarts=chain&&leader!==false,follows=!!extension&&!!loadAllRows&&(restarts||waitingToSend)
  useEffect(()=>{
    if(!follows)return
    let current=true
    const unfollow=screenFollows()
    const check=async()=>{
      const order=await followOrders(restarts)
      // A stop is announced once only: it counts even if this effect was renewed during the reading.
      if(order?.stop)return stopNow.current(order.stop)
      if(!order||!current)return
      restarting=true;window.location.reload()
    }
    check()
    const timer=setInterval(check,20000)
    return ()=>{current=false;unfollow();clearInterval(timer)}
  },[follows,restarts])
  // A chat the extension reports stalled (no result for 30 min) no longer holds the chain: the other robes go on.
  // A robe whose chat was lost in a browser restart holds it for a moment only, the time to reopen that chat.
  const orphanSeen=useRef(new Map()),takenBack=useRef(0)
  const inFlight=[...new Set([...batchIds,...Object.keys(others)])].some(id=>{
    const s=state(id)
    if(!['running','submitted','sent','depositing','prepared'].includes(s.state)||s.stalled)return false
    if(!s.needsDepositRecovery)return true
    if(!orphanSeen.current.has(id))orphanSeen.current.set(id,Date.now())
    return Date.now()-Math.max(orphanSeen.current.get(id),takenBack.current)<orphanWait
  })
  const quietUntil=useRef(0),seenCount=useRef(allCount)
  useEffect(()=>{
    // New robes to prepare: no need to wait for the end of the pause.
    if(allCount>seenCount.current)quietUntil.current=0
    seenCount.current=allCount
    if(!automatic||!leader||busy||inFlight)return
    const timer=setTimeout(()=>{void launch(()=>loadAllRows(r=>!chainTried.has(r.id)&&notFollowed(r)&&!r.submitted_at&&!r.images_generated))},Math.max(4000,quietUntil.current-Date.now()))
    return ()=>clearTimeout(timer)
  },[automatic,leader,busy,inFlight,allCount])
  // A robe that certainly sent nothing (or that ChatGPT refused to draw) goes back to the chain after a pause, twice per visit.
  useEffect(()=>{
    if(!automatic)return
    for(const id of batchIds){
      if(!chainTried.has(id)||chainAgain.has(id)||!state(id).again)continue
      const tries=(chainRetries.get(id)||0)+1
      if(tries>2)continue
      chainRetries.set(id,tries)
      chainAgain.add(id)
      setTimeout(()=>{chainAgain.delete(id);chainTried.delete(id);quietUntil.current=0},againWait)
    }
  },[automatic,status,local])
  // The queue waits for the user (sign-in, verification) or for the end of a ChatGPT limit.
  const waiting=[...new Set([...batchIds,...Object.keys(others)])].map(state).find(s=>s.attention&&s.text),attention=waiting?.text
  // The extension stopped the queue by itself (ChatGPT delivers nothing): the user restarts it once ChatGPT is checked.
  const resumeQueue=()=>request({action:'resume-queue'}).catch(e=>setError(e.message))
  async function reset(row) {
    if(needsUpdate||!window.confirm('As-tu vérifié le chat de '+row.sku+' ? Autoriser un nouvel envoi peut créer une deuxième génération.')) return
    try {
      await request({action:'reset',id:row.id})
      setLocal(s=>({...s,[row.id]:{state:'ready',text:''}}))
      if(rows.some(r=>r.id===row.id))setChecked([row.id])
      else{chainTried.delete(row.id);chainFollowed.delete(row.id);quietUntil.current=0;setOthers(({[row.id]:done,...rest})=>rest)}
    } catch(e){setError(e.message)}
  }
  // A long queue lasts more than the hour a claim lives (50 robes, 4 chats): the robes still here are claimed again
  // every twenty minutes, so that another computer never sends them a second time. Three requests an hour, only while
  // robes are in progress.
  const claimed=useRef([])
  claimed.current=[...new Set([...batchIds,...Object.keys(others)])].filter(id=>['running','submitted','sent','depositing','prepared'].includes(state(id).state))
  useEffect(()=>{
    if(!extension)return
    const timer=setInterval(()=>{
      const ids=claimed.current.slice(0,100)
      if(ids.length)void laterRequest('POST',{action:'photo-claims',station:photoStation(),ids}).catch(()=>{})
    },1200000)
    return ()=>clearInterval(timer)
  },[extension])
  const nextRecovery=useRef(new Map())
  useEffect(()=>{
    if(!extension||needsUpdate)return
    for(const row of [...rows,...away]){
      if(!status[row.id]?.needsDepositRecovery||status[row.id]?.deposited||Date.now()<(nextRecovery.current.get(row.id)||0))continue
      nextRecovery.current.set(row.id,Infinity)
      void recoverImages(row,true)
    }
  },[extension,rows,others,status])
  async function recoverImages(row,automatic=false){
    setRecovery(prev=>({...prev,[row.id]:{busy:true}}))
    try{
      const {findPhotoDeposits}=await import('../lib/generatedPhotoDeposit')
      const grants=findPhotoDeposits(row)
      if(!grants.length&&automatic){setRecovery(prev=>({...prev,[row.id]:{}}));return}
      if(!grants.length)throw Error('Cette génération a été lancée depuis un autre navigateur. Reprends son dépôt depuis ce navigateur.')
      let next,failure
      // Try each grant of this robe: the extension accepts only the attempt it follows.
      for(const grant of grants){
        const minimum=grant.minimum??requestedPhotoCount(await getResources(row.id))
        try{next=await request({action:'recover-deposit',openExistingOnly:automatic,id:row.id,sku:row.sku,token:grant.token,reference:grant.reference,minimum});break}
        catch(e){failure=e;if(!/autre tentative/.test(e.message))break}
      }
      if(!next)throw failure
      takenBack.current=Date.now()
      setStatus(prev=>({...prev,[row.id]:next}))
      setRecovery(prev=>({...prev,[row.id]:{}}))
    }catch(e){setRecovery(prev=>({...prev,[row.id]:automatic?{}:{error:e.message}}))}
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
  const doing=rows.filter(r=>['running','submitted','sent','depositing'].includes(state(r.id).state)).length
  const toCheck=rows.filter(r=>sorting[r.id]||['check','error'].includes(state(r.id).state)).length
  // One robe: what happened to its photos and what can be done about it.
  const robe=(row,s)=><>
    {s.stalled&&!s.deposited&&<small className="sh-robot-detail">Pas de résultat depuis 30 min : la génération continue avec les autres robes. Ouvre ce chat pour voir où il en est.</small>}
    {listing[row.id]?.state==='review'&&<small className="sh-robot-detail">À compléter dans Annonces : {listing[row.id].missing.join(', ')||'vérifie la fiche'}.</small>}
    {listing[row.id]?.state==='error'&&<small className="sh-robot-detail">{listing[row.id].text} L’annonce reste à rédiger dans Annonces.</small>}
    {sorting[row.id]&&<small className="sh-robot-detail">ChatGPT a livré {sorting[row.id].count} images pour {sorting[row.id].expected} demandées. Elles attendent sur la fiche : retire celles en trop avant d’enregistrer.</small>}
    {extension&&!needsUpdate&&['depositing','check','sent','submitted'].includes(s.state)&&
      <button type="button" className="sh-confirm-photos" disabled={recovery[row.id]?.busy} onClick={()=>recoverImages(row)}>Reprendre le dépôt</button>}
    {recovery[row.id]?.error&&<p role="alert">{recovery[row.id].error}</p>}
    {!s.pendingDeposit&&['check','sent','submitted'].includes(s.state)&&<button type="button" className="sh-confirm-photos" onClick={()=>confirmImages(row)}>Marquer comme générées</button>}
    {!s.pendingDeposit&&['check','sent','prepared'].includes(s.state)&&<button type="button" className="sh-retry-photo" disabled={needsUpdate||preparing} onClick={()=>reset(row)}>Autoriser un nouvel envoi</button>}
  </>
  // Longue liste : repliée tant que rien n’est à vérifier, pour que la fiche reste à portée. Le choix de l’utilisateur est gardé.
  const [foldChoice,setFolded]=usePersistedState('photo-robot-folded',null)
  const folded=foldChoice??(rows.length>8&&!toCheck)
  const working=preparing||doing>0||(automatic&&leader!==false&&allCount>0)
  const statusLabel={depositing:'Dépôt des photos',running:'Préparation',submitted:'Demande transmise',sent:'Génération en cours',generated:'Images générées',check:'À confirmer',error:'Envoi interrompu',blocked:'Hors critères',elsewhere:'Sur un autre ordinateur',prepared:'Brouillon prêt',cancelled:'Annulé'}
  const journal=<PhotoExtensionJournal connected={Boolean(extension&&!needsUpdate)} rows={rows} batchIds={batchIds} batchStartedAt={lastBatch.startedAt}/>
  if(!connected) return <section className="sh-source sh-photo-robot" aria-label="Extension photo pour ChatGPT">
    <h2>Générer les photos dans ChatGPT</h2>
    {loadAllRows&&<PhotoChainRemote waiting={allCount}/>}
    <details className="sh-ext-help" open={!loadAllRows}><summary>Installer l’extension photo sur cet ordinateur</summary>
      <p>L’extension ouvre un chat par article et y envoie le fond, les photos et le prompt du compte.</p>
      <a className="underline" href={extensionDownload} download>Télécharger l’extension photo</a>
      <ol className="list-decimal space-y-1 pl-6 pt-2 text-sm"><li>Décompresse le ZIP dans un dossier que tu garderas sur ce PC.</li>
        <li>Ouvre <code>chrome://extensions</code> dans Chrome ou <code>edge://extensions</code> dans Edge. Active le <strong>Mode développeur</strong>.</li>
        <li>Clique sur <strong>Charger l’extension non empaquetée</strong> et choisis le dossier contenant <code>manifest.json</code>.</li>
        <li>Ouvre ChatGPT dans ce navigateur et connecte-toi. Actualise ensuite Stock Vinted, sélectionne tes robes et clique sur <strong>Lancer</strong>.</li></ol></details>
    {journal}</section>
  if(!rows.length&&!batchIds.length&&!updateAvailable&&!(loadAllRows&&allCount>0))return journal
  return <section className="sh-source sh-photo-robot" aria-label="Robot photo pour ChatGPT">
    <div className="sh-robot-bar"><h2>Robot photo</h2>
      <span className={'sh-robot-state'+(working?' on':'')}>{stopping?'Arrêt en cours':working?'En marche':'À l’arrêt'}</span>
      <p>{[doing>0&&doing+' en cours',available.length>0&&available.length+' à lancer sur ce compte',toCheck>0&&toCheck+' à vérifier'].filter(Boolean).join(', ')||'Aucune robe à lancer sur ce compte'}</p>
      <div className="sh-robot-main">
        {extension&&!needsUpdate&&(stopping||waitingToSend||automatic)&&<button type="button" className="sh-stop" disabled={stopping} onClick={()=>stop()}>
          {stopping?'Arrêt en cours…':'Arrêter la génération'}</button>}
        {extension&&loadAllRows&&allCount>0&&<button type="button" disabled={needsUpdate||stopping||preparing||!ready} onClick={()=>launch(()=>loadAllRows(notFollowed))}
          title="Toutes les robes à préparer, compte après compte (50 au maximum par lancement)">Tous les comptes ({Math.min(allCount,MAX_QUEUE)})</button>}
        <button className="sh-primary" type="button" disabled={needsUpdate||stopping||preparing||!ready||!picked.length} onClick={()=>launch()}>
          {preparing?'Envoi en cours…':'Lancer '+picked.length+(extension?' génération':' chat')+(picked.length>1?'s':'')}</button></div></div>
    {updateAvailable&&<div className="sh-warning">
      <a className="underline" href={extensionDownload} download>Télécharger la mise à jour {photoManifest.version}</a>
      <p>Extrais le ZIP dans le dossier de l’extension, remplace les fichiers puis clique sur ↻ dans la page des extensions de ton navigateur. Actualise ensuite Stock Vinted.</p>
    </div>}
    <p className="sh-muted">{extension?'Garde Stock Vinted ouvert : '+tabLimit+' chats travaillent en même temps et les photos se déposent seules sur les annonces.':'Garde Stock Vinted ouvert pendant l’envoi. Récupère ensuite les images dans ChatGPT et dépose-les sur la fiche de chaque robe.'}</p>
    <div className="sh-robot-settings"><div className="sh-robot-actions">
      {extension&&loadAllRows&&<label className="sh-check" title="Page ouverte : toutes les robes à préparer partent seules, compte après compte."><input type="checkbox" checked={chain} disabled={stopping} onChange={e=>e.target.checked?resume():setChain(false)}/> Génération automatique</label>}
      <label>Réflexion <select value={mode} disabled={needsUpdate||preparing} onChange={e=>setMode(e.target.value)}>
      <option value="high">Élevé</option><option value="medium">Moyen</option></select></label>
      {adjustable&&<label>Onglets simultanés <select value={tabLimit} disabled={needsUpdate||preparing} onChange={e=>{
        const limit=Number(e.target.value)
        setPreferredTabs(limit)
      }}>{Array.from({length:10},(_,i)=><option key={i+1} value={i+1}>{i+1}</option>)}</select></label>}
      {automatic&&leader===false&&<small>Un autre ordinateur génère déjà : celui-ci attend.</small>}
      <a href="https://chatgpt.com/images" target="_blank" rel="noreferrer">Ouvrir Images ↗</a></div>
    {extension&&<PriceCoefficient/>}</div>
    {attention&&<p className="sh-warning" role="alert">{attention}
      {waiting.halted&&<> <button type="button" className="underline" onClick={resumeQueue}>J’ai vérifié ChatGPT : reprendre la file</button></>}</p>}
    {halted&&<p className={halted.problem?'sh-warning':'sh-notice'} role="status">{halted.problem||<><strong>Génération arrêtée.</strong>{halted.count>0&&' '+(halted.count>1?halted.count+' robes pas encore envoyées restent':'1 robe pas encore envoyée reste')+' à préparer.'}
      {inChat>0&&' '+(inChat>1?inChat+' robes déjà envoyées':'1 robe déjà envoyée')+' à ChatGPT se termine'+(inChat>1?'nt':'')+' : garde cette page ouverte pour enregistrer les photos.'}</>}
      {loadAllRows&&!chain&&!halted.problem&&<> <button type="button" style={{textDecoration:'underline',fontWeight:650}} onClick={resume}>Reprendre la génération automatique</button></>}</p>}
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
    {rows.length>0&&<div className="sh-robot-list"><button type="button" className="sh-robot-fold" aria-expanded={!folded} onClick={()=>setFolded(!folded)}>Robes de cette page</button><span>{rows.length+', '+picked.length+(picked.length>1?' cochées':' cochée')}</span>
      {toCheck>0&&<strong>{toCheck} à vérifier</strong>}
      {extension&&!preparing&&available.length>picked.length&&<button type="button" disabled={needsUpdate||!ready}
        onClick={()=>setChecked(available.slice(0,queueLimit).map(r=>r.id))}>Tout cocher ({Math.min(available.length,queueLimit)})</button>}</div>}
    <div className="sh-robot-choices" hidden={folded}>{rows.map(row=>{
      const s=state(row.id),included=picked.includes(row.id),photo=safeUrl(row.product?.photo_url)||safeUrl(row.product?.first_photo)
      const details=['running','sent','depositing','error','blocked','check','elsewhere'].includes(s.state)
      return <div key={row.id} className={'sh-robot-card'+(included?' is-picked':'')} data-photo-state={s.state||'ready'}>
        <label><input type="checkbox" checked={included} disabled={needsUpdate||preparing||!ready||!available.includes(row)||(!included&&picked.length>=queueLimit)} onChange={()=>toggle(row.id)}/>
          {photo&&<img src={photo} alt="" loading="lazy" referrerPolicy="no-referrer"/>}
          <span><strong title={row.product?.title}>{row.product?.title||row.sku}</strong><small>{row.sku}</small>
            <small>{s.cost||'Taille '+row.size_label}</small></span></label>
        <div className="sh-robot-card-foot"><span className="sh-photo-state">{sorting[row.id]?'À trier sur la fiche':listing[row.id]?listingLabel[listing[row.id].state]:s.deposited?'Photos déposées':statusLabel[s.state]||'À lancer'}</span>
          {s.url&&<a href={s.url} target="_blank" rel="noreferrer">Ouvrir le chat ↗</a>}</div>
        {details&&s.text&&<small className="sh-robot-detail">{s.text}</small>}
        {robe(row,s)}
      </div>
    })}</div>
    {awayToCheck.length>0&&<div className="sh-robot-away"><h3>À vérifier sur les autres comptes · {awayToCheck.length}</h3>
      <div className="sh-robot-choices">{awayToCheck.map(row=>{
        const s=state(row.id)
        return <div key={row.id} className="sh-robot-card" data-photo-state={s.state}>
          <strong title={row.product?.title}>{row.product?.title||row.sku}</strong><small>{[accountName(row.account),row.sku,'Taille '+row.size_label].filter(Boolean).join(' · ')}</small>
          <div className="sh-robot-card-foot"><span className="sh-photo-state">{statusLabel[s.state]||'À vérifier'}</span>
            {s.url&&<a href={s.url} target="_blank" rel="noreferrer">Ouvrir le chat ↗</a>}
            <button type="button" className="sh-confirm-photos" onClick={()=>setOthers(({[row.id]:hidden,...rest})=>rest)}>Masquer</button></div>
          {s.text&&<small className="sh-robot-detail">{s.text}</small>}
          {robe(row,s)}
        </div>
      })}</div></div>}
    {error&&<p role="alert">{error}</p>}
    {journal}
  </section>
}
