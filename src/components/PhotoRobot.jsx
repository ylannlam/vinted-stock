import {useEffect,useRef,useState} from 'react'
import {mergeGalleryPhotos} from '../../tools/shein-collector/photos.mjs'
import {accountGenerationPrompt,photoFile} from '../lib/photoRobot'
import {authenticatedFetch} from '../lib/api'
import {reasonLabels} from '../lib/sheinRules'
import {awaitPriceCheck} from '../lib/preparationPriceCheck'

const transfers=new Map()
const download='/downloads/robot-photos-chatgpt.zip'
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
async function submit(row,mode,{getTask,getResources,requestPriceCheck,readPriceCheck,onTaskChecked},signal,update) {
  let detail=await getTask(row.id)
  signal.throwIfAborted()
  sameTask(row,detail)
  if(detail.rule_reason==='unverified'){
    await awaitPriceCheck(row.id,requestPriceCheck,readPriceCheck,signal,text=>update({state:'waiting',text}))
    detail=await getTask(row.id)
    signal.throwIfAborted()
    onTaskChecked?.(row.id)
    sameTask(row,detail)
  }
  if(detail.rule_reason||detail.rule_warning) {
    const label=reasonLabels[detail.rule_reason]
    return {state:'blocked',text:[...new Set([label,detail.rule_warning].filter(Boolean))].join(' · ')||'Critères de prix non confirmés.'}
  }
  const cost=detail.verified_purchase_price
  if(!Number.isFinite(cost)||cost<=0) throw Error('Le prix SHEIN de cette taille reste à confirmer.')
  const confirmed='Taille '+row.size_label+' · '+cost.toLocaleString('fr-FR',{style:'currency',currency:'EUR'})
  update({state:'running',text:confirmed+' · préparation du chat…'})
  const resources=await getResources(row.id)
  signal.throwIfAborted()
  const photos=mergeGalleryPhotos([detail.product.photo_url],detail.product.photos)
  const prompt=accountGenerationPrompt(resources||{})
  if(!resources?.background||!prompt) throw Error('Renseigne le fond et le prompt de ce compte.')
  if(!photos.length) throw Error('Aucune photo fournisseur disponible.')
  const urls=[resources.background,...photos]
  const token=crypto.randomUUID()
  transfers.set(token,async index=>{
    if(!Number.isInteger(index)||index<0||index>=urls.length) throw Error('Photo inconnue.')
    const {blob,ext}=await photoFile(await readImage(row.id,urls[index],index))
    if(blob.size>20*1024*1024) throw Error('Une photo dépasse 20 Mo.')
    return {ext,base64:await base64(blob)}
  })
  window.stockVintedReadRobotPhoto=(token,index)=>{
    const read=transfers.get(token)
    if(!read) throw Error('Transfert expiré. Relance cet article.')
    return read(index)
  }
  try {
    const result=await window.stockVintedPhotoRobot({action:'run',id:row.id,token,mode,count:urls.length,
      prompt:prompt+'\n\nRéférence de suivi : '+row.sku+'. Ne pas inscrire cette référence sur les images.'})
    return result.state==='sent'?{...result,cost:confirmed}:result
  } finally {transfers.delete(token)}
}

export default function PhotoRobot({rows,getTask,getResources,requestPriceCheck,readPriceCheck,onTaskChecked}) {
  const connected=typeof window.stockVintedPhotoRobot==='function'
  const ids=JSON.stringify(rows.map(r=>r.id))
  const [status,setStatus]=useState({}),[local,setLocal]=useState({}),[checked,setChecked]=useState(null)
  const [mode,setMode]=useState('extra'),[busy,setBusy]=useState(false),[ready,setReady]=useState(false),[error,setError]=useState('')
  const lock=useRef(false),live=useRef(true),controller=useRef(null)
  const [batchIds,setBatchIds]=useState([])
  useEffect(()=>{
    live.current=true
    return ()=>{live.current=false;controller.current?.abort()}
  },[])
  useEffect(()=>{
    if(!connected||ids==='[]') return
    let current=true,timer
    async function refresh() {
      try {
        const next=await window.stockVintedPhotoRobot({action:'status',ids:JSON.parse(ids)})
        if(current){setStatus(next);setReady(true);setError('')}
      } catch(e){if(current){setReady(false);setError(e.message)}}
      if(current) timer=setTimeout(refresh,1000)
    }
    refresh()
    return ()=>{current=false;clearTimeout(timer)}
  },[connected,ids])
  const state=id=>status[id]?.state==='running'?status[id]:local[id]||status[id]||{}
  const available=rows.filter(r=>!r.submitted_at&&!['sent','waiting','running','check'].includes(state(r.id).state))
  const picked=busy?batchIds:checked===null?available.slice(0,4).map(r=>r.id):checked.filter(id=>available.some(r=>r.id===id))
  const counts={}
  for(const id of batchIds){const key=state(id).state;counts[key]=(counts[key]||0)+1}
  function toggle(id) {
    setChecked(picked.includes(id)?picked.filter(v=>v!==id):[...picked,id].slice(0,4))
  }
  async function launch() {
    if(lock.current||!ready||!picked.length) return
    lock.current=true;setBatchIds(picked);setBusy(true)
    controller.current=new AbortController()
    const signal=controller.current.signal
    const batch=rows.filter(r=>picked.includes(r.id))
    setLocal(old=>({...old,...Object.fromEntries(batch.map(r=>[r.id,{state:'running',text:'Lecture de la fiche…'}]))}))
    await Promise.all(batch.map(async row=>{
      let result
      const update=value=>{if(live.current)setLocal(old=>({...old,[row.id]:value}))}
      try {result=await submit(row,mode,{getTask,getResources,requestPriceCheck,readPriceCheck,onTaskChecked},signal,update)}
      catch(e){result=e.name==='AbortError'?{state:'cancelled',text:'Attente arrêtée'}:{state:'error',text:e.message||'Transfert interrompu.'}}
      update(result)
    }))
    lock.current=false
    if(live.current){setBusy(false);setChecked(null)}
  }
  async function reset(row) {
    if(!window.confirm('As-tu vérifié le chat de '+row.sku+' ? Autoriser un nouvel envoi peut créer une deuxième génération.')) return
    try {
      await window.stockVintedPhotoRobot({action:'reset',id:row.id})
      setLocal(s=>({...s,[row.id]:{state:'ready',text:''}}))
      setChecked([row.id])
    } catch(e){setError(e.message)}
  }
  if(!rows.length&&!batchIds.length)return null
  if(!connected) return <details className="sh-source"><summary>Robot photo pour ChatGPT</summary>
    <p>Extrais le ZIP sur ton PC et ouvre <strong>Demarrer.cmd</strong>. Connecte-toi aux deux sites dans la fenêtre du robot.</p>
    <a className="underline" href={download} download>Télécharger le robot Windows</a></details>
  return <section className="sh-source sh-photo-robot" aria-label="Robot photo pour ChatGPT">
    <h2>Générer les photos dans ChatGPT</h2>
    <p>Sélectionne jusqu’à quatre articles. Chaque robe aura son propre chat.</p>
    <div className="sh-robot-choices">{rows.map(row=>{
      const s=state(row.id),included=picked.includes(row.id)
      return <div key={row.id}><label><input type="checkbox" checked={included} disabled={busy||!ready||!available.includes(row)||(!included&&picked.length>=4)} onChange={()=>toggle(row.id)}/>
        <span>{row.product?.title||row.sku}<small>{row.sku} · Taille {row.size_label}</small></span></label>
        {s.text&&<small>{s.text}</small>}{s.cost&&<small>{s.cost}</small>}
        {['check','sent'].includes(s.state)&&<button type="button" className="underline" disabled={busy} onClick={()=>reset(row)}>Autoriser un nouvel envoi</button>}</div>
    })}</div>
    <div className="sh-robot-actions"><label>Réflexion <select value={mode} disabled={busy} onChange={e=>setMode(e.target.value)}>
      <option value="extra">Très élevé</option><option value="high">Élevé</option></select></label>
      <button className="sh-primary" type="button" disabled={busy||!ready||!picked.length} onClick={launch}>
        {busy?'Envoi en cours…':'Lancer '+picked.length+' chat'+(picked.length>1?'s':'')}</button>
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
  </section>
}
