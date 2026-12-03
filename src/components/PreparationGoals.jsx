import {useCallback,useEffect,useRef,useState} from 'react'
import {Shortage} from './SupplierRules'
import {catalogRequest} from '../lib/api'
import {parisDay} from '../lib/publications'

export const preparationLink=(account,lot)=>'#alicia/preparations'+(account?'?'+new URLSearchParams(lot?{account,lot}:{account}):'')
const dayLabel=day=>new Intl.DateTimeFormat('fr-FR',{weekday:'long',day:'numeric',month:'long',timeZone:'Europe/Paris'}).format(new Date(day+'T12:00:00Z'))

export default function PreparationGoals(){
  const [plan,setPlan]=useState(null),[sizes,setSizes]=useState({}),[results,setResults]=useState({}),[errors,setErrors]=useState({})
  const [error,setError]=useState(''),[refreshing,setRefreshing]=useState(false),[active,setActive]=useState('')
  const running=useRef(false),revision=useRef(0),mounted=useRef(true)
  const refresh=useCallback(async()=>{
    const version=++revision.current
    setRefreshing(true)
    try{
      const data=await catalogRequest('GET',undefined,'?view=daily-goals')
      if(mounted.current&&version===revision.current){setPlan(data);setError('')}
    }catch(e){if(mounted.current&&version===revision.current)setError(e.message)}
    finally{if(mounted.current&&version===revision.current)setRefreshing(false)}
  },[])
  useEffect(()=>{
    mounted.current=true
    refresh()
    const resume=()=>{if(!running.current&&document.visibilityState==='visible')refresh()}
    const timer=setInterval(resume,60000)
    document.addEventListener('visibilitychange',resume)
    return ()=>{mounted.current=false;revision.current++;clearInterval(timer);document.removeEventListener('visibilitychange',resume)}
  },[refresh])
  const accounts=plan?.accounts||[],key=a=>plan.day+'/'+a.account
  const sizeOf=a=>a.size||(sizes[a.account]||'').trim()
  const fresh=plan?.day===parisDay()
  const actionable=a=>a.needed>0&&sizeOf(a)&&results[key(a)]?.request_id!==a.request_id
  const eligible=accounts.filter(actionable)
  async function assign(rows){
    if(running.current||!rows.length)return
    if(!fresh){await refresh();return}
    running.current=true;revision.current++;setRefreshing(false)
    setActive(rows.length===1?rows[0].account:'all')
    setError('');setErrors({})
    try{
      for(let offset=0;offset<rows.length;offset+=3){
        const part=rows.slice(offset,offset+3)
        const payload=part.map(row=>({account:row.account,request_id:row.request_id,...(!row.size?{size:sizeOf(row)}:{})}))
        try{
          const report=await catalogRequest('POST',{action:'distribute-today',day:plan.day,accounts:payload})
          if(!mounted.current)return
          const byId=new Map(part.map(row=>[row.account,row]))
          const saved={},failed={}
          for(const result of report){
            const row=byId.get(result.account)
            if(result.error)failed[key(row)]=result.error
            else saved[key(row)]={...result,request_id:row.request_id}
          }
          setResults(old=>({...old,...saved}));setErrors(old=>({...old,...failed}))
        }catch(e){
          if(!mounted.current)return
          setErrors(old=>({...old,...Object.fromEntries(part.map(row=>[key(row),e.message]))}))
        }
      }
    }
    finally{
      if(mounted.current){await refresh();if(mounted.current)setActive('')}
      running.current=false
    }
  }
  return <section className="sh-prep sh-day" aria-label="Répartition du jour">
    <div className="sh-day-head"><div><h2>{plan?dayLabel(plan.day):'Aujourd’hui'}</h2><p>Le planning déduit les publications, les réservations et les articles déjà en préparation.</p></div>
      <div className="sh-day-buttons"><button type="button" className="sh-secondary" disabled={!!active||refreshing} onClick={refresh} aria-label="Actualiser le planning">Actualiser</button>
      <button type="button" className="sh-primary" disabled={!!active||!fresh||!eligible.length} onClick={()=>assign(eligible)}>
        {active?'Répartition en cours…':'Répartir pour tous'}{!active&&eligible.length>0&&' · '+eligible.reduce((n,a)=>n+Math.min(250,a.needed),0)}</button></div></div>
    {error&&<p role="alert">{error}</p>}
    {plan?.sync_delayed&&<p className="sh-warning">Synchronisation Scalency retardée. Les quantités utilisent le dernier planning disponible.</p>}
    {!plan&&!error&&<p role="status">Lecture du planning…</p>}
    {plan&&!accounts.length&&<p>Aucun compte actif disponible.</p>}
    {!!accounts.length&&<div className="sh-day-scroll"><table className="sh-day-table"><thead><tr><th>Compte</th><th>Taille</th><th>À ajouter</th><th><span className="sr-only">Action</span></th></tr></thead>
      <tbody>{accounts.map(a=>{
        const result=results[key(a)],lots=a.shortage||[],lot=result?.assigned?result.lot:a.latest_lot
        return <tr key={a.account}><th scope="row"><a href={preparationLink(a.account)}>{a.login}</a>
          {(a.pending>0||a.drafts>0||a.waiting>0)&&<small>{[a.pending>0&&a.pending+' à préparer',a.drafts>0&&a.drafts+' en brouillon',a.waiting>0&&a.waiting+' en attente d’attribution'].filter(Boolean).join(' · ')}</small>}
          {result&&<small role="status">{result.assigned} article{result.assigned>1?'s':''} attribué{result.assigned>1?'s':''}{result.missing>0?' · '+result.missing+' place'+(result.missing>1?'s':'')+' non pourvue'+(result.missing>1?'s':''):''}</small>}
          {result?.missing>0&&<Shortage order={result}/>}
          {errors[key(a)]&&<small role="alert">{errors[key(a)]}</small>}</th>
          <td>{a.size?<span className="sh-default-size">{a.size}</span>:a.needed>0?<input aria-label={'Taille pour '+a.login} list="sh-day-sizes" maxLength={80} placeholder="Taille" value={sizes[a.account]||''} disabled={!!active} onChange={e=>setSizes(old=>({...old,[a.account]:e.target.value}))}/>:<span>—</span>}</td>
          <td><strong className={'sh-amount'+(a.needed?'':' sh-zero')}>{a.needed}</strong></td>
          <td><div className="sh-day-actions">{a.needed>0&&<button type="button" disabled={!!active||!fresh||!actionable(a)} onClick={()=>assign([a])} aria-label={'Répartir pour '+a.login}>{active===a.account?'En cours…':'Répartir'}</button>}
            {(a.pending>0||a.waiting>0||lots.length>0)&&<a href={preparationLink(a.account)}>Voir les articles du compte →</a>}
            {lot&&!lots.some(order=>order.lot===lot)&&<a href={preparationLink(a.account,lot)}>Ouvrir le lot →</a>}</div></td></tr>
      })}</tbody></table></div>}
    <datalist id="sh-day-sizes">{['XS','S','M','L','XL','2XL','3XL','4XL'].map(s=><option key={s}>{s}</option>)}</datalist>
  </section>
}
