import {useEffect,useRef,useState} from 'react'
import {catalogRequest} from '../lib/api'
import {requestPhotoExtension,watchPhotoDiagnostics} from '../lib/chatPhotoExtension'
import {attemptStates,diagnosticDate,diagnosticOutcome,diagnosticStep,diagnosticText,eventDetails,failedStep,syncPhotoDiagnostics} from '../lib/photoDiagnostics'

const saveAttempts=attempts=>catalogRequest('POST',{action:'photo-diagnostics',attempts})

export default function PhotoExtensionJournal({connected,rows}){
  const [open,setOpen]=useState(false),[revision,setRevision]=useState(0)
  const [saved,setSaved]=useState([]),[local,setLocal]=useState([])
  const [syncIssue,setSyncIssue]=useState(false),[readIssue,setReadIssue]=useState(false),[loading,setLoading]=useState(false)
  const [unmatched,setUnmatched]=useState(false)
  const [selected,setSelected]=useState(''),[copied,setCopied]=useState(''),[copyText,setCopyText]=useState('')
  const copyField=useRef(null)
  useEffect(()=>{
    if(!connected&&!open)return
    let active=true,timer,busy=false,dirty=false
    let lastRead=0,unreadable=false
    async function refresh(){
      busy=true;dirty=false
      let written=0,unsynced=false
      if(connected){
        try{
          const result=await syncPhotoDiagnostics(saveAttempts)
          written=result.uploaded
          if(active&&result.discarded)setUnmatched(true)
        }
        catch{unsynced=true}
        if(!active)return
        setSyncIssue(unsynced)
      }
      if(open&&(written||!lastRead||Date.now()-lastRead>=10000)){
        lastRead=Date.now()
        try{
          const result=await catalogRequest('GET',undefined,'?view=photo-diagnostics')
          if(!Array.isArray(result?.attempts))throw Error()
          unreadable=false
          if(active){setSaved(result.attempts);setReadIssue(false)}
        }catch{unreadable=true;if(active)setReadIssue(true)}
        if(!active)return
        setLoading(false)
      }
      if(open&&connected&&(unsynced||unreadable)){
        try{
          const {attempts}=await requestPhotoExtension({action:'diagnostics',limit:12})
          if(active)setLocal(attempts)
        }catch{/* The next worker wake will retry. */}
      }else if(active)setLocal([])
      busy=false
      if(active)timer=setTimeout(refresh,dirty&&!unsynced?1000:open?10000:30000)
    }
    function wake(){
      if(!active)return
      if(busy){dirty=true;return}
      clearTimeout(timer);timer=setTimeout(refresh,650)
    }
    if(open)setLoading(true)
    const unsubscribe=connected?watchPhotoDiagnostics(wake):()=>{}
    window.addEventListener('focus',wake)
    refresh()
    return ()=>{active=false;clearTimeout(timer);unsubscribe();window.removeEventListener('focus',wake)}
  },[connected,open,revision])

  const byId=new Map(saved.map(a=>[a.attemptId,a]))
  const skuByTask=new Map(rows.map(r=>[r.id,r.sku]))
  // Local attempts can outlive a login change. Show them only if this account can read the task or the saved attempt.
  for(const a of local){
    const stored=byId.get(a.attemptId)
    if((stored||skuByTask.has(a.taskId))&&(!stored||stored.updatedAt<a.updatedAt))byId.set(a.attemptId,{...a,sku:stored?.sku})
  }
  const attempts=[...byId.values()].sort((a,b)=>b.updatedAt-a.updatedAt)
  const attempt=byId.get(selected)||attempts[0]
  const incident=attempts.find(a=>failedStep(a))
  const sku=a=>a.sku||skuByTask.get(a.taskId)||''
  const label=a=>sku(a)||'Article '+a.taskId.slice(0,8)
  const failure=failedStep(attempt)
  useEffect(()=>{setCopied('');setCopyText('')},[attempt?.attemptId])
  useEffect(()=>{if(copyText){copyField.current?.focus();copyField.current?.select()}},[copyText])
  async function copy(){
    const text=diagnosticText(attempt,sku(attempt))
    try{await navigator.clipboard.writeText(text);setCopied(attempt.attemptId);setCopyText('')}
    catch{setCopyText(text)}
  }
  return <details className="sh-source mt-3" onToggle={e=>{if(e.currentTarget===e.target)setOpen(e.currentTarget.open)}}>
    <summary>Journal de l’extension{syncIssue&&connected?' · synchronisation en attente':''}</summary>
    {open&&<div className="mt-2 space-y-3">
      {syncIssue&&connected&&<p role="status">Synchronisation en attente. L’extension réessaiera depuis ce navigateur.</p>}
      {unmatched&&<p>Une tentative locale n’a pas pu être rattachée à une fiche du site.</p>}
      {readIssue&&<p role="alert">Impossible de lire le journal enregistré sur Stock Vinted.</p>}
      <button type="button" className="underline" onClick={()=>setRevision(n=>n+1)}>Actualiser le journal</button>
      {loading&&!attempt&&<p>Lecture du journal…</p>}
      {!loading&&!attempt&&!readIssue&&<p>Aucune tentative enregistrée. Le journal commence quand l’extension reçoit une robe.</p>}
      {attempt&&<>
        {incident&&incident!==attempt&&<p>Dernier incident · <button type="button" className="underline" onClick={()=>setSelected(incident.attemptId)}>{label(incident)} · {diagnosticStep(failedStep(incident))} · {diagnosticDate(incident.updatedAt)}</button></p>}
        <label className="block text-sm">Tentative
          <select className="block mt-1 max-w-full" value={attempt.attemptId} onChange={e=>setSelected(e.target.value)}>
            {attempts.map(a=><option key={a.attemptId} value={a.attemptId}>{label(a)} · {attemptStates[a.state]||'État inconnu'} · {diagnosticDate(a.startedAt)}</option>)}
          </select>
        </label>
        {failure&&<p className="sh-warning"><strong>Étape en échec · {diagnosticStep(failure)}</strong>
          <br/>{[diagnosticDate(failure.at),diagnosticOutcome(failure),eventDetails(failure)].filter(Boolean).join(' · ')}</p>}
        <ol aria-label="Étapes de la tentative" className="max-h-64 space-y-1 overflow-y-auto text-sm">
          {(attempt.events||[]).map(e=><li key={e.seq}>
            <time>{diagnosticDate(e.at)}</time> · <strong>{diagnosticStep(e)}</strong> · {diagnosticOutcome(e)}
            {eventDetails(e)&&<span> · {eventDetails(e)}</span>}
          </li>)}
        </ol>
        <p>Extension {attempt.version} · <button type="button" className="underline" onClick={copy}>Copier le diagnostic</button>
          {copied===attempt.attemptId&&<span role="status"> · Diagnostic copié.</span>}</p>
        {copyText&&<label className="block text-sm">Copie le texte sélectionné avec Ctrl+C.
          <textarea ref={copyField} className="block w-full" aria-label="Diagnostic à copier" value={copyText} readOnly rows={5}/></label>}
      </>}
    </div>}
  </details>
}
