import {useCallback,useEffect,useRef,useState} from 'react'
import {act,query} from '../lib/scalency'
import {isPublicationProfile} from './ScalencyAccountHealth'
import {useCachedState} from '../lib/useCachedState'
import './PublicationCadence.css'

export function useCadence(){
  // Le dernier relevé s'affiche tout de suite. En ouvrant la page, ce que la base sait déjà (quick) arrive avant
  // le relevé complet, qui attend Scalency. Le plafond est toujours revérifié par le serveur à l'envoi.
  const [rows,setRows]=useCachedState(query,'cadence',null),[error,setError]=useState(''),[revision,setRevision]=useState(0)
  const saveVersion=useRef(0)
  const applySaved=useCallback((account,capacity)=>{
    saveVersion.current++
    setRows(previous=>previous?.map(row=>row.account===account?{...row,...capacity}:row)??null)
  },[setRows])
  const refresh=useCallback(()=>setRevision(n=>n+1),[])
  useEffect(()=>{
    let live=true,reading=false,first=true
    async function read(){
      if(reading)return
      reading=true
      const version=saveVersion.current
      let settled=false
      if(first)query('cadence',{quick:'1'}).then(result=>{if(live&&!settled&&version===saveVersion.current)setRows(result)}).catch(()=>{})
      first=false
      try{const result=await query('cadence');settled=true;if(live&&version===saveVersion.current){setRows(result);setError('')}}
      catch(e){settled=true;if(live&&version===saveVersion.current)setError(e.message)}
      finally{reading=false}
    }
    const tick=()=>{if(document.visibilityState==='visible')read()}
    read()
    const timer=setInterval(tick,60000)
    document.addEventListener('visibilitychange',tick)
    return ()=>{live=false;clearInterval(timer);document.removeEventListener('visibilitychange',tick)}
  },[revision])
  return {rows:rows??[],loading:rows===null&&!error,error,refresh,applySaved}
}
const rhythm=r=>r.mode==='normal'?'Normal':!r.starter_day?'Démarrage · première publication à venir':r.starter_day<=3?'Démarrage · jour '+r.starter_day+'/3':'Démarrage'
// Ancienneté du compte : date de la première publication passée par le site (jour de Paris).
export function accountAge(r){
  const [y,m,d]=String(r?.first_day||'').split('-')
  if(!d||!r.starter_day)return null
  const days=r.starter_day
  return {date:d+'/'+m+'/'+y,short:'Depuis le '+d+'/'+m+' · jour '+days,days}
}

export function CadenceSettings({row,onSaved,blocked}){
  const [editing,setEditing]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const [mode,setMode]=useState(row.mode),[limit,setLimit]=useState(''),[saved,setSaved]=useState(false)
  function selectMode(value){
    setMode(value)
    setLimit(String(value==='starter'?row.starter_limit:row.normal_limit))
  }
  function open(){selectMode(row.mode);setError('');setSaved(false);setEditing(true)}
  async function save(ev){
    ev.preventDefault()
    if(busy)return
    setBusy(true);setError('')
    try{
      const capacity=await act('cadence-save',{
        account:row.account,mode,
        starter:mode==='starter'?Number(limit):row.starter_limit,
        normal:mode==='normal'?Number(limit):row.normal_limit
      })
      onSaved(row.account,capacity)
      setEditing(false)
      setSaved(true)
    }
    catch(e){setError(e.message)}finally{setBusy(false)}
  }
  return <section className="cadence-card">
    <div><strong>Plafond quotidien de {row.login}</strong>
      <p>{row.day_limit} {row.day_limit===1?'annonce':'annonces'} par jour · {rhythm(row)}</p>
      <p>{(a=>a?'Première publication le '+a.date+' · jour '+a.days:'Aucune publication pour l’instant')(accountAge(row))}</p>
      <p>{blocked||('Places restantes : '+row.remaining+' · '+row.posted+(row.posted>1?' publiées':' publiée')+' · '+row.reserved+(row.reserved>1?' places réservées':' place réservée'))}</p>
      {saved&&<p role="status">Plafond enregistré.</p>}
    </div>
    {!editing&&<button type="button" onClick={open}>Régler le plafond</button>}
    {editing&&<form onSubmit={save}><label>Rythme actif<select disabled={busy} value={mode} onChange={e=>selectMode(e.target.value)}><option value="starter">Démarrage</option><option value="normal">Normal</option></select></label>
      <label>Annonces par jour<input type="number" autoFocus required step="1" min="0" max="2147483647" disabled={busy} value={limit} onChange={e=>setLimit(e.target.value)}/></label>
      <button disabled={busy}>{busy?'Enregistrement…':'Enregistrer'}</button><button type="button" disabled={busy} onClick={()=>setEditing(false)}>Annuler</button>
      {error&&<p role="alert">{error}</p>}</form>}
  </section>
}
export function CadenceOverview({health}){
  const {rows,error,refresh,loading}=useCadence()
  // Un compte Articles n'est pas proposé pour les robes, mais ses places du jour se lisent ici comme les autres.
  const articles=a=>a.block?.kind==='articles',accounts=health.report?.accounts.filter(a=>isPublicationProfile(a)||a.linked===true&&articles(a))||[]
  const byId=new Map(rows.map(r=>[r.account,r]))
  return <section className="cadence-overview"><h2>Comptes reliés, aujourd’hui</h2><p className="cadence-help">Ouvre un compte pour régler son rythme, son plafond et sa marque.</p>
    {health.error?<p>Comptes de publication indisponibles.</p>:error?<p role="alert">{error} <button onClick={refresh}>Réessayer</button></p>:loading||!health.report?<p role="status">Chargement des comptes…</p>:!accounts.length?<p>Aucun compte de publication relié.</p>:<div className="cadence-scroll"><table>
      <thead><tr>{['Compte','Places restantes','Publiées','En file','Rythme','Annonces'].map(label=><th key={label}>{label}</th>)}</tr></thead>
      <tbody>{accounts.map(a=>{
        const r=byId.get(a.id)
        return <tr key={a.id}><th scope="row"><a href={'#comptes/scalency?id='+encodeURIComponent(a.id)}>{a.login}</a></th>
          <td>{!articles(a)&&a.block?.label||(r?<strong>{r.remaining} / {r.day_limit}</strong>:'—')}{articles(a)&&<small style={{display:'block'}}>Compte Articles</small>}</td><td>{r?.posted??'—'}</td><td>{r?.queued??'Indisponible'}</td><td>{r?rhythm(r):'—'}</td><td>{a.block&&!articles(a)?'—':<a href={'#annonces?account='+encodeURIComponent(a.id)}>Ouvrir</a>}</td></tr>
      })}</tbody></table></div>}
  </section>
}
