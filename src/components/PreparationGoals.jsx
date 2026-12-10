import {useCallback,useEffect,useRef,useState} from 'react'
import {Shortage} from './SupplierRules'
import {catalogRequest} from '../lib/api'
import {parisDay} from '../lib/publications'
import {CATEGORIES} from '../lib/library'

export const preparationLink=(account,lot)=>'#alicia/preparations'+(account?'?'+new URLSearchParams(lot?{account,lot}:{account}):'')
const dayLabel=day=>new Intl.DateTimeFormat('fr-FR',{weekday:'long',day:'numeric',month:'long',timeZone:'Europe/Paris'}).format(new Date(day+'T12:00:00Z'))
const orders=[['oldest','Les plus anciennes d’abord'],['newest','Les plus récentes d’abord'],['sold','Déjà vendues d’abord']]
const plural=(n,one,many=one+'s')=>n+' '+(n>1?many:one)

export default function PreparationGoals({selection=[],onClearSelection}){
  const [plan,setPlan]=useState(null),[sizes,setSizes]=useState({}),[quantities,setQuantities]=useState({}),[editing,setEditing]=useState({})
  const [results,setResults]=useState({}),[errors,setErrors]=useState({})
  const [category,setCategory]=useState(''),[order,setOrder]=useState('oldest'),[useSelection,setUseSelection]=useState(true)
  const [preview,setPreview]=useState(null),[previewing,setPreviewing]=useState(false),[savingCategory,setSavingCategory]=useState('')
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
  // Any change of a previewed parameter makes the preview obsolete, even while it is loading.
  const previewVersion=useRef(0)
  useEffect(()=>{previewVersion.current++;setPreview(null)},[category,order,useSelection,selection.join(),sizes,quantities])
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
  async function showPreview(rows){
    if(previewing||!rows.length)return
    if(!fresh){await refresh();return}
    const version=previewVersion.current,request={accounts:payload(rows),scope:scope()}
    setPreviewing(true);setError('')
    try{
      const report=await catalogRequest('POST',{action:'distribute-preview',day:plan.day,...request})
      if(mounted.current&&version===previewVersion.current)setPreview({rows,request,report})
    }catch(e){if(mounted.current)setError(e.message)}
    finally{if(mounted.current)setPreviewing(false)}
  }
  // Validation sends the previewed request as it was, pinned to the previewed articles. An account with no article
  // is still sent (with an empty plan) so its shortage is recorded and stays readable.
  function confirmPreview(){
    const byAccount=new Map(preview.report.map(r=>[r.account,r]))
    const entries=preview.request.accounts.flatMap(entry=>{
      const r=byAccount.get(entry.account)
      if(!r||r.error)return []
      // Size of the preview, not whatever the planning says now. The quantity stays the one typed (capped by the need):
      // a retry after an interruption then matches the recorded order.
      return [{...entry,...(r.size?{size:r.size}:{}),...(r.quantity>=1?{cap:Math.min(250,r.quantity)}:{}),...(r.resume?{resume:true}:{}),plan:r.items.map(i=>i.product_id)}]
    })
    return assign(preview.rows,entries,preview.request.scope)
  }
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
      if(mounted.current){setPreview(null);await refresh();if(mounted.current)setActive('')}
      running.current=false
    }
  }
  const login=id=>accounts.find(a=>a.account===id)?.login||id
  const categoryLabel=id=>CATEGORIES.find(([c])=>c===id)?.[1]||id
  // Saved on the account at once and kept from one day to the next ("only dresses on this account").
  async function saveCategory(a,value){
    if(savingCategory)return
    // The old preview no longer matches, and a refresh already in flight would show the old category again.
    previewVersion.current++;setPreview(null);revision.current++;setRefreshing(false)
    setSavingCategory(a.account);setErrors(old=>({...old,[key(a)]:''}))
    try{
      const saved=await catalogRequest('POST',{action:'account-category',account:a.account,category:value||null})
      if(!mounted.current)return
      previewVersion.current++;setPreview(null);revision.current++;setRefreshing(false)
      setPlan(p=>p&&{...p,accounts:p.accounts.map(x=>x.account===a.account?{...x,category:saved.category}:x)})
    }catch(e){if(mounted.current)setErrors(old=>({...old,[key(a)]:e.message}))}
    finally{if(mounted.current)setSavingCategory('')}
  }
  return <section className="sh-prep sh-day" aria-label="Répartition du jour">
    <div className="sh-day-head"><div><h2>{plan?dayLabel(plan.day):'Aujourd’hui'}</h2><p>Le planning déduit les publications, les réservations, les articles en préparation et les brouillons utilisables.</p></div>
      <div className="sh-day-buttons"><button type="button" className="sh-secondary" disabled={!!active||refreshing} onClick={refresh} aria-label="Actualiser le planning">Actualiser</button>
      <button type="button" className="sh-primary" disabled={!!active||previewing||!!savingCategory||!fresh||!eligible.length} onClick={()=>showPreview(eligible)}>
        {previewing?'Préparation de l’aperçu…':'Aperçu pour tous'}{!previewing&&eligible.length>0&&' · '+eligible.reduce((n,a)=>n+quantityOf(a),0)}</button></div></div>
    <div className="sh-day-scope" role="group" aria-label="Articles à répartir" style={{display:'flex',flexWrap:'wrap',gap:'.5rem 1rem',alignItems:'center',marginBottom:'.75rem',fontSize:'.86rem'}}>
      {selection.length>0&&<label><input type="checkbox" checked={useSelection} onChange={e=>setUseSelection(e.target.checked)}/> Seulement ma sélection du catalogue ({plural(selection.length,'article')})
        {onClearSelection&&<> · <button type="button" style={{textDecoration:'underline'}} onClick={onClearSelection}>Vider la sélection</button></>}</label>}
      <label>Catégorie pour cette répartition <select value={category} onChange={e=>setCategory(e.target.value)}><option value="">Toutes</option>{CATEGORIES.map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
      <label>Ordre <select value={order} onChange={e=>setOrder(e.target.value)}>{orders.map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
    </div>
    {plan&&accounts.length>0&&<p role="status" style={{fontSize:'.86rem',marginBottom:'.6rem'}}>{plural(eligible.length,'compte prêt','comptes prêts')}{withoutSize>0&&' · '+plural(withoutSize,'compte sans taille','comptes sans taille')+' : renseigne la taille pour l’inclure'}{full>0&&' · '+plural(full,'compte complet','comptes complets')}</p>}
    {error&&<p role="alert">{error}</p>}
    {plan?.sync_delayed&&<p className="sh-warning">Synchronisation Scalency retardée. Les quantités utilisent le dernier planning disponible.</p>}
    {!plan&&!error&&<p role="status">Lecture du planning…</p>}
    {plan&&!accounts.length&&<p>Aucun compte actif disponible.</p>}
    {preview&&<PreviewPanel preview={preview} login={login} busy={!!active||!!savingCategory} onCancel={()=>setPreview(null)} onConfirm={confirmPreview}/>}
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
          {errors[key(a)]&&<small role="alert">{errors[key(a)]}</small>}</th>
          <td>{a.needed>0?(a.size&&!editing[a.account]?<span className="sh-default-size">{a.size} <button type="button" style={{textDecoration:'underline',fontSize:'.78rem'}} disabled={!!active} onClick={()=>setEditing(old=>({...old,[a.account]:true}))} aria-label={'Changer la taille pour '+a.login}>changer</button></span>
            :<input aria-label={'Taille pour '+a.login} list="sh-day-sizes" maxLength={80} placeholder={a.size||'Taille'} value={sizes[a.account]||''} disabled={!!active} onChange={e=>setSizes(old=>({...old,[a.account]:e.target.value}))}/>)
            :<span>—</span>}</td>
          <td><select aria-label={'Catégorie fixe pour '+a.login} value={a.category||''} disabled={!!active||!!savingCategory} onChange={e=>saveCategory(a,e.target.value)}>
            <option value="">Toutes</option>{CATEGORIES.map(([id,label])=><option key={id} value={id}>{label+' uniquement'}</option>)}</select>
            {savingCategory===a.account&&<small role="status">Enregistrement…</small>}
            {a.category&&category&&category!==a.category&&<small>Prioritaire sur « {categoryLabel(category)} »</small>}</td>
          <td>{a.needed>0?<><input type="number" aria-label={'Nombre d’articles pour '+a.login} min={1} max={Math.min(a.needed,250)} value={quantities[a.account]??Math.min(a.needed,250)} disabled={!!active}
            onChange={e=>setQuantities(old=>({...old,[a.account]:e.target.value}))}/><small>sur {a.needed}</small></>:<strong className="sh-amount sh-zero">0</strong>}</td>
          <td><div className="sh-day-actions">{a.needed>0&&<button type="button" disabled={!!active||previewing||!!savingCategory||!fresh||!actionable(a)} onClick={()=>showPreview([a])} aria-label={'Aperçu pour '+a.login}>{active===a.account?'En cours…':'Aperçu'}</button>}
            {(a.pending>0||lots.length>0)&&<a href={preparationLink(a.account)}>Voir les articles du compte →</a>}
            {lot&&!lots.some(o=>o.lot===lot)&&<a href={preparationLink(a.account,lot)}>Ouvrir le lot →</a>}</div></td></tr>
      })}</tbody></table></div>}
    <datalist id="sh-day-sizes">{['XS','S','M','L','XL','2XL','3XL','4XL'].map(s=><option key={s}>{s}</option>)}</datalist>
  </section>
}

function PreviewPanel({preview,login,busy,onCancel,onConfirm}){
  const total=preview.report.reduce((n,r)=>n+(r.items?.length||0),0),usable=preview.report.some(r=>!r.error)
  return <section aria-label="Aperçu de la répartition" style={{border:'1px solid var(--line)',borderRadius:11,padding:'.75rem .9rem',marginBottom:'.85rem',background:'#fbfcfa'}}>
    <div className="sh-day-head"><div><h3 style={{fontWeight:700}}>Aperçu · {plural(total,'article')}</h3><p>Rien n’est encore attribué. Si le catalogue change d’ici la validation, le choix peut légèrement différer.</p></div>
      <div className="sh-day-buttons"><button type="button" className="sh-secondary" disabled={busy} onClick={onCancel}>Annuler</button>
        <button type="button" className="sh-primary" disabled={busy||!usable} onClick={onConfirm}>{busy?'Répartition en cours…':total?'Valider la répartition':'Enregistrer le bilan'}</button></div></div>
    {preview.report.map(r=><details key={r.account} open={preview.report.length<=3} style={{marginTop:'.4rem'}}>
      <summary style={{cursor:'pointer'}}><strong>{login(r.account)}</strong>{r.error?' · '+r.error:' · '+plural(r.items.length,'article')+(r.size?' · taille '+r.size:'')+(r.category?' · '+(CATEGORIES.find(([c])=>c===r.category)?.[1]||r.category):'')+(r.resume?' · reprise d’une répartition interrompue (réglages d’origine)':'')+(r.missing>0?' · '+plural(r.missing,'place non pourvue','places non pourvues'):'')}</summary>
      {r.items?.length>0&&<ul style={{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(15rem,1fr))',gap:'.4rem',margin:'.5rem 0'}}>{r.items.map(item=><li key={item.product_id} style={{display:'flex',gap:'.5rem',alignItems:'center',fontSize:'.84rem'}}>
        {item.photo?<img src={item.photo} alt="" loading="lazy" referrerPolicy="no-referrer" style={{width:36,height:46,objectFit:'cover',borderRadius:5}}/>:<span aria-hidden="true">◇</span>}
        <span><strong style={{fontWeight:600}}>{item.title||item.sku}</strong><small style={{display:'block',color:'var(--muted)'}}>{item.sku} · taille {item.size}{item.shared&&' · aussi proposé à un autre compte'}</small></span></li>)}</ul>}
      {r.missing>0&&<Shortage order={{...r,assigned:r.items.length}}/>}
    </details>)}
  </section>
}
