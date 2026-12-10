import {useCallback,useEffect,useRef,useState} from 'react'
import {Shortage} from './SupplierRules'
import {catalogRequest} from '../lib/api'
import {act} from '../lib/scalency'
import {parisDay} from '../lib/publications'
import {CATEGORIES} from '../lib/library'
import {usePersistedState} from '../lib/usePersistedState'

export const preparationLink=(account,lot)=>'#alicia/preparations'+(account?'?'+new URLSearchParams(lot?{account,lot}:{account}):'')
const dayLabel=day=>new Intl.DateTimeFormat('fr-FR',{weekday:'long',day:'numeric',month:'long',timeZone:'Europe/Paris'}).format(new Date(day+'T12:00:00Z'))
const orders=[['oldest','Les plus anciennes d’abord'],['newest','Les plus récentes d’abord'],['sold','Déjà vendues d’abord'],['performance','Les plus vues et vendues d’abord']]
const plural=(n,one,many=one+'s')=>n+' '+(n>1?many:one)

export default function PreparationGoals({selection=[],onClearSelection}){
  const [plan,setPlan]=useState(null),[sizes,setSizes]=useState({}),[quantities,setQuantities]=useState({}),[editing,setEditing]=useState({})
  const [results,setResults]=useState({}),[errors,setErrors]=useState({})
  // The category and order of the last distribution are kept from one visit to the next.
  const [savedCategory,setCategory]=usePersistedState('distribution-category',''),[savedOrder,setOrder]=usePersistedState('distribution-order','performance')
  const category=CATEGORIES.some(([id])=>id===savedCategory)?savedCategory:'',order=orders.some(([id])=>id===savedOrder)?savedOrder:'oldest'
  const [useSelection,setUseSelection]=useState(true)
  const [savingCategory,setSavingCategory]=useState('')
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
    // Scalency is slow: the check of listings already online starts now, so the click on Répartir is quick.
    catalogRequest('POST',{action:'warm-listings'}).catch(()=>{})
    refresh()
    const resume=()=>{if(!running.current&&document.visibilityState==='visible')refresh()}
    const timer=setInterval(resume,60000)
    document.addEventListener('visibilitychange',resume)
    return ()=>{mounted.current=false;revision.current++;clearInterval(timer);document.removeEventListener('visibilitychange',resume)}
  },[refresh])
  useEffect(()=>{if(selection.length)setUseSelection(true)},[selection.length])
  const accounts=plan?.accounts||[],key=a=>plan.day+'/'+a.account
  const sizeOf=a=>(sizes[a.account]||'').trim()||a.size
  const maxOf=a=>Math.min(a.needed,250)
  // Untouched field = the need of the day. Once edited, it must be a whole number between 1 and the need (empty is invalid).
  const quantityOf=a=>{
    if(quantities[a.account]==null)return maxOf(a)
    const raw=String(quantities[a.account]).trim()
    if(!raw)return null
    const n=Number(raw)
    // Above the need (it went down since the entry): the need is used, the account is not blocked.
    return Number.isInteger(n)&&n>=1?Math.min(n,maxOf(a)):null
  }
  const fresh=plan?.day===parisDay()
  const actionable=a=>a.needed>0&&sizeOf(a)&&quantityOf(a)!=null&&results[key(a)]?.request_id!==a.request_id
  const eligible=accounts.filter(actionable)
  const withoutSize=accounts.filter(a=>a.needed>0&&!sizeOf(a)).length,full=accounts.filter(a=>!a.needed).length
  const scoped=useSelection&&selection.length>0
  const scope=()=>{
    const value={order,...(category?{category}:{}),...(scoped?{product_ids:selection}:{})}
    return value.order==='oldest'&&!value.category&&!value.product_ids?undefined:value
  }
  const payload=rows=>rows.map(row=>{
    const override=(sizes[row.account]||'').trim(),quantity=quantityOf(row)
    return {account:row.account,request_id:row.request_id,...(override||!row.size?{size:sizeOf(row)}:{}),...(quantity<maxOf(row)?{quantity}:{})}
  })
  // One click distributes at once: no preview step.
  const distribute=rows=>assign(rows,payload(rows),scope())
  async function assign(rows,entries,chosen){
    if(running.current||!entries.length)return
    if(!fresh){await refresh();return}
    running.current=true;revision.current++;setRefreshing(false)
    setActive(entries.length===1?entries[0].account:'all')
    setError('');setErrors({})
    try{
      for(let offset=0;offset<entries.length;offset+=3){
        const part=entries.slice(offset,offset+3)
        try{
          const report=await catalogRequest('POST',{action:'distribute-today',day:plan.day,accounts:part,scope:chosen})
          if(!mounted.current)return
          const byId=new Map(rows.map(row=>[row.account,row]))
          const saved={},failed={}
          for(const result of report){
            const row=byId.get(result.account)
            if(!row)continue
            if(result.error)failed[key(row)]=result.error
            else saved[key(row)]={...result,request_id:row.request_id}
          }
          setResults(old=>({...old,...saved}));setErrors(old=>({...old,...failed}))
        }catch(e){
          if(!mounted.current)return
          setErrors(old=>({...old,...Object.fromEntries(part.map(entry=>[plan.day+'/'+entry.account,e.message]))}))
        }
      }
    }
    finally{
      if(mounted.current){await refresh();if(mounted.current)setActive('')}
      running.current=false
    }
  }
  const login=id=>accounts.find(a=>a.account===id)?.login||id
  const categoryLabel=id=>CATEGORIES.find(([c])=>c===id)?.[1]||id
  // Saved on the account at once and kept from one day to the next ("only dresses on this account").
  // Clears only what the robot saw, and only if nothing newer was seen since this screen was read.
  async function accountWorks(a){
    if(!window.confirm(a.login+' : tu as vérifié dans Vinted que le compte fonctionne de nouveau ?'))return
    try{await act('account-works',{account:a.account,seen:a.observed_at||null});await refresh()}catch(e){setError(e.message)}
  }
  async function saveCategory(a,value){
    if(savingCategory)return
    // A refresh already in flight would show the old category again.
    revision.current++;setRefreshing(false)
    setSavingCategory(a.account);setErrors(old=>({...old,[key(a)]:''}))
    try{
      const saved=await catalogRequest('POST',{action:'account-category',account:a.account,category:value||null})
      if(!mounted.current)return
      revision.current++;setRefreshing(false)
      setPlan(p=>p&&{...p,accounts:p.accounts.map(x=>x.account===a.account?{...x,category:saved.category}:x)})
    }catch(e){if(mounted.current)setErrors(old=>({...old,[key(a)]:e.message}))}
    finally{if(mounted.current)setSavingCategory('')}
  }
  return <section className="sh-prep sh-day" aria-label="Répartition du jour">
    <div className="sh-day-head"><div><h2>{plan?dayLabel(plan.day):'Aujourd’hui'}</h2><p>Le planning déduit les publications, les réservations, les articles en préparation et les brouillons utilisables.</p></div>
      <div className="sh-day-buttons"><button type="button" className="sh-secondary" disabled={!!active||refreshing} onClick={refresh} aria-label="Actualiser le planning">Actualiser</button>
      <button type="button" className="sh-primary" disabled={!!active||!!savingCategory||!fresh||!eligible.length} onClick={()=>distribute(eligible)}>
        {active==='all'?'Répartition en cours…':'Répartir pour tous'}{!active&&eligible.length>0&&' · '+eligible.reduce((n,a)=>n+quantityOf(a),0)}</button></div></div>
    <div className="sh-day-scope" role="group" aria-label="Articles à répartir" style={{display:'flex',flexWrap:'wrap',gap:'.5rem 1rem',alignItems:'center',marginBottom:'.75rem',fontSize:'.86rem'}}>
      {selection.length>0&&<label><input type="checkbox" checked={useSelection} onChange={e=>setUseSelection(e.target.checked)}/> Seulement ma sélection du catalogue ({plural(selection.length,'article')})
        {onClearSelection&&<> · <button type="button" style={{textDecoration:'underline'}} onClick={onClearSelection}>Vider la sélection</button></>}</label>}
      <label>Catégorie pour cette répartition <select value={category} onChange={e=>setCategory(e.target.value)}><option value="">Toutes</option>{CATEGORIES.map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
      <label>Ordre <select value={order} onChange={e=>setOrder(e.target.value)}>{orders.map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
    </div>
    {plan&&withoutSize>0&&<p role="alert" style={{color:'#b91c1c',fontWeight:600,border:'1px solid #fca5a5',background:'#fef2f2',borderRadius:8,padding:'.5rem .7rem',marginBottom:'.6rem'}}>⚠ {plural(withoutSize,'compte n’a','comptes n’ont')} pas de taille et ne {withoutSize>1?'recevront':'recevra'} rien : {accounts.filter(a=>a.needed>0&&!sizeOf(a)).map(a=>a.login).join(', ')}. Indique la taille dans la colonne « Taille ».</p>}
    {plan&&accounts.length>0&&<p role="status" style={{fontSize:'.86rem',marginBottom:'.6rem'}}>{plural(eligible.length,'compte prêt','comptes prêts')}{full>0&&' · '+plural(full,'compte complet','comptes complets')}</p>}
    {plan?.excluded?.length>0&&<div role="status" style={{fontSize:'.84rem',color:'#92400e',marginBottom:'.6rem'}}>Hors répartition :{plan.excluded.map(a=><span key={a.account} style={{display:'inline-block',marginLeft:'.5rem'}}>
      {a.login} ({a.label}{a.until?' · fin '+new Date(a.until).toLocaleDateString('fr-FR',{timeZone:'Europe/Paris'}):''})
      {'observed_at' in a&&<button type="button" style={{marginLeft:'.3rem',textDecoration:'underline'}} disabled={!!active} onClick={()=>accountWorks(a)}>le compte fonctionne</button>}</span>)}</div>}
    {error&&<p role="alert">{error}</p>}
    {plan?.sync_delayed&&<p className="sh-warning">Synchronisation Scalency retardée. Les quantités utilisent le dernier planning disponible.</p>}
    {!plan&&!error&&<p role="status">Lecture du planning…</p>}
    {plan&&!accounts.length&&<p>Aucun compte actif disponible.</p>}
    {!!accounts.length&&<div className="sh-day-scroll"><table className="sh-day-table"><thead><tr><th>Compte</th><th>Taille</th><th title="Réglage gardé d’un jour à l’autre">Catégorie du compte</th><th>À ajouter</th><th><span className="sr-only">Action</span></th></tr></thead>
      <tbody>{accounts.map(a=>{
        const result=results[key(a)],lots=a.shortage||[],lot=result?.assigned?result.lot:a.latest_lot
        const shortage=result?.missing>0?result:lots[0]
        const drafts=[a.drafts_ready>0&&a.drafts_ready+' prêt'+(a.drafts_ready>1?'s':''),a.drafts_todo>0&&a.drafts_todo+' à compléter',a.drafts_error>0&&a.drafts_error+' en erreur (non compté'+(a.drafts_error>1?'s':'')+')'].filter(Boolean)
        return <tr key={a.account}><th scope="row"><a href={preparationLink(a.account)}>{a.login}</a>
          {a.pending>0&&<small>{a.pending} à préparer</small>}
          {drafts.length>0&&<small>Brouillons : {drafts.join(' · ')}{a.drafts_others>0&&' · dont '+a.drafts_others+' d’un autre opérateur'}</small>}
          {result&&!result.error&&<small role="status">{result.assigned} article{result.assigned>1?'s':''} attribué{result.assigned>1?'s':''} sur {result.quantity}</small>}
          {shortage&&<Shortage order={shortage}>{shortage.lot&&<a href={preparationLink(a.account,shortage.lot)}>Ouvrir le lot →</a>}</Shortage>}
          {errors[key(a)]&&<small role="alert">{errors[key(a)]}</small>}
          {a.needed>0&&!sizeOf(a)&&<small style={{color:'#b91c1c',fontWeight:600}}>Taille à renseigner : ce compte ne recevra rien</small>}</th>
          <td>{a.needed>0?(a.size&&!editing[a.account]?<span className="sh-default-size">{a.size} <button type="button" style={{textDecoration:'underline',fontSize:'.78rem'}} disabled={!!active} onClick={()=>setEditing(old=>({...old,[a.account]:true}))} aria-label={'Changer la taille pour '+a.login}>changer</button></span>
            :<input aria-label={'Taille pour '+a.login} list="sh-day-sizes" maxLength={80} placeholder={a.size||'Taille'} style={a.needed>0&&!sizeOf(a)?{borderColor:'#dc2626',boxShadow:'0 0 0 2px #fecaca'}:undefined} aria-invalid={a.needed>0&&!sizeOf(a)||undefined} value={sizes[a.account]||''} disabled={!!active} onChange={e=>setSizes(old=>({...old,[a.account]:e.target.value}))}/>)
            :<span>—</span>}</td>
          <td><select aria-label={'Catégorie fixe pour '+a.login} value={a.category||''} disabled={!!active||!!savingCategory} onChange={e=>saveCategory(a,e.target.value)}>
            <option value="">Toutes</option>{CATEGORIES.map(([id,label])=><option key={id} value={id}>{label+' uniquement'}</option>)}</select>
            {savingCategory===a.account&&<small role="status">Enregistrement…</small>}
            {a.category&&category&&category!==a.category&&<small>Prioritaire sur « {categoryLabel(category)} »</small>}</td>
          <td>{a.needed>0?<><input type="number" aria-label={'Nombre d’articles pour '+a.login} min={1} max={Math.min(a.needed,250)} value={quantities[a.account]??Math.min(a.needed,250)} disabled={!!active}
            onChange={e=>setQuantities(old=>({...old,[a.account]:e.target.value}))}/><small>sur {a.needed}</small></>:<strong className="sh-amount sh-zero">0</strong>}</td>
          <td><div className="sh-day-actions">{a.needed>0&&<button type="button" disabled={!!active||!!savingCategory||!fresh||!actionable(a)} onClick={()=>distribute([a])} aria-label={'Répartir pour '+a.login}>{active===a.account?'En cours…':'Répartir'}</button>}
            {(a.pending>0||lots.length>0)&&<a href={preparationLink(a.account)}>Voir les articles du compte →</a>}
            {lot&&!lots.some(o=>o.lot===lot)&&<a href={preparationLink(a.account,lot)}>Ouvrir le lot →</a>}</div></td></tr>
      })}</tbody></table></div>}
    <datalist id="sh-day-sizes">{['XS','S','M','L','XL','2XL','3XL','4XL'].map(s=><option key={s}>{s}</option>)}</datalist>
  </section>
}

