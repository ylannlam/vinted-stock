import {useCallback,useEffect,useId,useRef,useState} from 'react'
import {Shortage} from './SupplierRules'
import {catalogRequest} from '../lib/api'
import {parisDay} from '../lib/publications'
import {CATEGORIES} from '../lib/library'
import {usePersistedState} from '../lib/usePersistedState'
import {useCachedState} from '../lib/useCachedState'

export const preparationLink=(account,lot)=>'#alicia/preparations'+(account?'?'+new URLSearchParams(lot?{account,lot}:{account}):'')
const dayLabel=day=>new Intl.DateTimeFormat('fr-FR',{weekday:'long',day:'numeric',month:'long',timeZone:'Europe/Paris'}).format(new Date(day+'T12:00:00Z'))
const orders=[['oldest','Les plus anciennes d’abord'],['newest','Les plus récentes d’abord'],['sold','Déjà vendues d’abord'],['performance','Vendues, puis les plus vues, puis ajoutées du jour']]
const plural=(n,one,many=one+'s')=>n+' '+(n>1?many:one)
const categoryLabel=id=>CATEGORIES.find(([c])=>c===id)?.[1]||id
const categoryIds=CATEGORIES.map(([id])=>id)
// One category was saved as a text, several as a list: both are read, in the order of the list.
const pickedCategories=value=>{const own=[].concat(value||[]);return categoryIds.filter(id=>own.includes(id))}
// Fixed categories being saved, per account. Kept outside the component: closing and reopening the panel must not start a second queue.
const wantedCategories=new Map()
const withWanted=data=>wantedCategories.size&&data?.accounts?{...data,accounts:data.accounts.map(a=>wantedCategories.has(a.account)?{...a,category:wantedCategories.get(a.account).category}:a)}:data

// Plusieurs catégories à la fois : une liste de cases à cocher qui s’ouvre comme une liste déroulante.
// La liste est posée par-dessus la page (position fixe), pour ne pas être coupée par le tableau des comptes qui défile.
function CategoryPicker({value,onChange,label,name,disabled=false,small=false,only=false}){
  const box=useRef(null),list=useRef(null),id=useId(),[place,setPlace]=useState(null)
  useEffect(()=>{
    const close=()=>{if(box.current?.open)box.current.open=false}
    const outside=e=>{if(!box.current?.contains(e.target))close()}
    // Faire défiler la page ou le tableau éloigne le bouton de sa liste : elle se ferme.
    const moved=e=>{if(!list.current?.contains(e.target))close()}
    document.addEventListener('pointerdown',outside);window.addEventListener('scroll',moved,true);window.addEventListener('resize',close)
    return ()=>{document.removeEventListener('pointerdown',outside);window.removeEventListener('scroll',moved,true);window.removeEventListener('resize',close)}
  },[])
  const position=()=>{
    if(!box.current?.open)return setPlace(old=>old&&null)
    // Sous le bouton ; au-dessus quand la place manque en bas.
    const r=box.current.getBoundingClientRect(),below=window.innerHeight-r.bottom-12,above=r.top-12,up=below<240&&above>below
    const next={left:Math.max(8,Math.min(r.left,window.innerWidth-190)),minWidth:r.width,maxHeight:Math.max(120,Math.min(576,up?above:below)),...(up?{bottom:window.innerHeight-r.top+4}:{top:r.bottom+4})}
    setPlace(old=>old&&JSON.stringify(old)===JSON.stringify(next)?old:next)
  }
  // Après chaque affichage : une note qui apparaît sous le bouton le déplace, la liste le suit.
  useEffect(position)
  // La liste se ferme dès que le clavier en sort (Tab) ; Échap la ferme et rend la main au bouton.
  const left=e=>{if(box.current?.open&&e.relatedTarget&&!box.current.contains(e.relatedTarget))box.current.open=false}
  const escape=e=>{if(e.key==='Escape'&&box.current?.open){e.stopPropagation();box.current.open=false;box.current.querySelector('summary')?.focus()}}
  // Kept in the order of the list, whatever the order of the clicks.
  const toggle=c=>onChange(categoryIds.filter(x=>x===c?!value.includes(c):value.includes(x)))
  const shown=!value.length?'Toutes':value.length===1&&only?categoryLabel(value[0])+' uniquement':value.length<=2?value.map(categoryLabel).join(', '):value.length+' catégories'
  return <div className={'sh-multi-field'+(small?' sh-multi-small':'')}>{label&&<span id={id+'l'}>{label}</span>}
    <details ref={box} className="sh-multi" onToggle={position} onBlur={left} onKeyDown={escape}>
      <summary {...(label?{'aria-labelledby':id+'l '+id+'v'}:{'aria-label':name+' : '+(value.map(categoryLabel).join(', ')||'Toutes')})} aria-disabled={disabled||undefined}
        title={value.length>1?value.map(categoryLabel).join(', '):undefined} onClick={e=>{if(disabled&&!box.current?.open)e.preventDefault()}}><span id={id+'v'}>{shown}</span></summary>
      <div ref={list} className="sh-multi-list" role="group" aria-label={name||label} style={place||{visibility:'hidden'}}>
        <label><input type="checkbox" checked={!value.length} disabled={disabled} onChange={()=>onChange([])}/> Toutes</label>
        {CATEGORIES.map(([c,text])=><label key={c}><input type="checkbox" checked={value.includes(c)} disabled={disabled} onChange={()=>toggle(c)}/> {text}</label>)}
      </div></details></div>
}

export default function PreparationGoals({selection=[],onClearSelection}){
  const [plan,setPlan]=useCachedState(catalogRequest,'daily-goals',null),[sizes,setSizes]=useState({}),[quantities,setQuantities]=useState({}),[editing,setEditing]=useState({})
  const [results,setResults]=useState({}),[errors,setErrors]=useState({})
  // The category and order of the last distribution are kept from one visit to the next.
  const [savedCategory,setCategory]=usePersistedState('distribution-category',''),[savedOrder,setOrder]=usePersistedState('distribution-order','performance')
  const categories=pickedCategories(savedCategory)
  const order=orders.some(([id])=>id===savedOrder)?savedOrder:'oldest'
  const [useSelection,setUseSelection]=useState(true)
  const [savingCategory,setSavingCategory]=useState({}),[savingStock,setSavingStock]=useState({})
  const savingAny=Object.keys(savingCategory).length>0||Object.keys(savingStock).length>0
  const [error,setError]=useState(''),[refreshing,setRefreshing]=useState(false),[active,setActive]=useState('')
  const running=useRef(false),revision=useRef(0),mounted=useRef(true)
  // verified: Scalency has confirmed the planning since the panel was opened. patient: it had its chance (6 s).
  const [verified,setVerified]=useState(false),[patient,setPatient]=useState(true)
  // quick: the planning known by the base is shown at once (about 1 s) while the full one waits for Scalency (20 s or more).
  // Resolves as soon as one of the two is on screen.
  const refresh=useCallback(({quick=false}={})=>{
    const version=++revision.current,current=()=>mounted.current&&version===revision.current
    let settled=false
    setRefreshing(true)
    const full=catalogRequest('GET',undefined,'?view=daily-goals').then(data=>{
      settled=true
      // A choice still being saved is not replaced by what the server had before it.
      if(current()){setPlan(withWanted(data));setVerified(true);setError('')}
    }).catch(e=>{if(current())setError(e.message)}).finally(()=>{if(current())setRefreshing(false)})
    if(!quick)return full
    const early=catalogRequest('GET',undefined,'?view=daily-goals&quick=1').then(data=>{
      if(!settled&&current())setPlan(withWanted(data))
    }).catch(()=>full)
    return Promise.race([full,early])
  },[setPlan])
  useEffect(()=>{
    mounted.current=true
    // Scalency is slow: the check of listings already online starts now, so the click on Répartir is quick.
    catalogRequest('POST',{action:'warm-listings'}).catch(()=>{})
    refresh({quick:true})
    const resume=()=>{if(!running.current&&document.visibilityState==='visible')refresh()}
    const timer=setInterval(resume,60000)
    document.addEventListener('visibilitychange',resume)
    return ()=>{mounted.current=false;revision.current++;clearInterval(timer);document.removeEventListener('visibilitychange',resume)}
  },[refresh])
  const shown=!!plan
  useEffect(()=>{
    if(!shown||verified)return
    const timer=setTimeout(()=>setPatient(false),6000)
    return ()=>clearTimeout(timer)
  },[shown,verified])
  useEffect(()=>{if(selection.length)setUseSelection(true)},[selection.length])
  const accounts=plan?.accounts||[],key=a=>plan.day+'/'+a.account
  // Un compte « stock seulement » n'a pas besoin de taille : chaque robe part dans celle de la pièce en rayon.
  const sizeOf=a=>a.stock_only?'Stock':(sizes[a.account]||'').trim()||a.size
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
  // Distributing waits for Scalency a few seconds at most: the server recomputes every quantity at the click anyway.
  const checking=!!plan&&!verified&&patient
  const fresh=plan?.day===parisDay()&&!checking
  const actionable=a=>a.needed>0&&sizeOf(a)&&quantityOf(a)!=null&&results[key(a)]?.request_id!==a.request_id
  const eligible=accounts.filter(actionable)
  const withoutSize=accounts.filter(a=>a.needed>0&&!sizeOf(a)).length,full=accounts.filter(a=>!a.needed).length
  const scoped=useSelection&&selection.length>0
  const scope=()=>{
    const value={order,...(categories.length?{category:categories.length>1?categories:categories[0]}:{}),...(scoped?{product_ids:selection}:{})}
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
    if(checking)return
    if(!fresh){await refresh({quick:true});return}
    running.current=true;revision.current++;setRefreshing(false)
    setActive(entries.length===1?entries[0].account:'all')
    setError('');setErrors({})
    // The accounts leave three at a time: each group tells the server what the previous ones received,
    // so the fourth account does not get the first one's dress again.
    const taken={}
    try{
      for(let offset=0;offset<entries.length;offset+=3){
        const part=entries.slice(offset,offset+3)
        try{
          const body={action:'distribute-today',day:plan.day,accounts:part,scope:chosen,...(Object.keys(taken).length?{taken}:{})}
          // No answer in time: the server went on working. The same request picks up its order, never a second one.
          const report=await catalogRequest('POST',body).catch(e=>{if(!e.transient||!mounted.current)throw e;return catalogRequest('POST',body)})
          for(const result of report)for(const id of result?.product_ids||[])taken[id]=(taken[id]||0)+1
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
      if(mounted.current){await refresh({quick:true});if(mounted.current)setActive('')}
      running.current=false
    }
  }
  const login=id=>accounts.find(a=>a.account===id)?.login||id
  // « Stock seulement » : le compte ne reçoit que les robes rangées dans l'onglet Stock. Gardé d'un jour à l'autre.
  async function saveStock(a,only){
    const show=stock_only=>setPlan(p=>p&&{...p,accounts:p.accounts.map(x=>x.account===a.account?{...x,stock_only}:x)})
    // Une lecture du planning déjà partie remettrait l'ancien réglage à l'écran.
    revision.current++;setRefreshing(false);show(only);setErrors(old=>({...old,[key(a)]:''}))
    setSavingStock(old=>({...old,[a.account]:true}))
    try{
      const kept=(await catalogRequest('POST',{action:'account-stock',account:a.account,only})).stock_only
      if(mounted.current){revision.current++;setRefreshing(false);show(kept)}
    }catch(e){
      // La réponse a pu se perdre alors que le réglage est gardé : le planning est relu.
      if(mounted.current){revision.current++;show(!only);setErrors(old=>({...old,[key(a)]:e.message}));refresh()}
    }finally{if(mounted.current)setSavingStock(({[a.account]:_,...rest})=>rest)}
  }
  // Saved on the account at once and kept from one day to the next ("only dresses and trousers on this account").
  async function saveCategory(a,list){
    const show=category=>setPlan(p=>p&&{...p,accounts:p.accounts.map(x=>x.account===a.account?{...x,category}:x)})
    const choice={category:list.length>1?list:list[0]||null}
    // A refresh already in flight would show the old categories again.
    revision.current++;setRefreshing(false)
    // Shown at once; several boxes ticked quickly are saved one request at a time, always with the latest choice.
    show(choice.category);setErrors(old=>({...old,[key(a)]:''}))
    const waiting=wantedCategories.has(a.account)
    wantedCategories.set(a.account,choice)
    if(waiting)return
    setSavingCategory(old=>({...old,[a.account]:true}))
    let kept=a.category||null,sent=null,failed=null
    // A failed request does not drop a newer choice: the latest one is always tried.
    while(wantedCategories.get(a.account)!==sent){
      sent=wantedCategories.get(a.account)
      try{kept=(await catalogRequest('POST',{action:'account-category',account:a.account,category:sent.category})).category;failed=null}
      catch(e){failed=e}
    }
    wantedCategories.delete(a.account)
    if(!mounted.current)return
    // Back to what the server last kept; a planning read that came back meanwhile may carry older categories.
    revision.current++;setRefreshing(false);show(kept)
    setSavingCategory(({[a.account]:_,...rest})=>rest)
    // The answer may have been lost while the choice was kept: the planning is read again.
    if(failed){setErrors(old=>({...old,[key(a)]:failed.message}));refresh()}
  }
  return <section className="sh-prep sh-day" aria-label="Répartition du jour">
    <div className="sh-day-head"><div><h2>{plan?dayLabel(plan.day):'Aujourd’hui'}</h2><p>Le planning déduit les publications, les réservations, les articles en préparation et les brouillons utilisables.</p></div>
      <div className="sh-day-buttons"><button type="button" className="sh-secondary" disabled={!!active||refreshing} onClick={()=>refresh({quick:true})} aria-label="Actualiser le planning">Actualiser</button>
      <button type="button" className="sh-primary" disabled={!!active||savingAny||!fresh||!eligible.length} onClick={()=>distribute(eligible)}>
        {active==='all'?'Répartition en cours…':'Répartir pour tous'}{!active&&eligible.length>0&&' · '+eligible.reduce((n,a)=>n+quantityOf(a),0)}</button></div></div>
    <div className="sh-day-scope" role="group" aria-label="Articles à répartir" style={{display:'flex',flexWrap:'wrap',gap:'.5rem 1rem',alignItems:'center',marginBottom:'.75rem',fontSize:'.86rem'}}>
      {selection.length>0&&<label><input type="checkbox" checked={useSelection} onChange={e=>setUseSelection(e.target.checked)}/> Seulement ma sélection du catalogue ({plural(selection.length,'article')})
        {onClearSelection&&<> · <button type="button" style={{textDecoration:'underline'}} onClick={onClearSelection}>Vider la sélection</button></>}</label>}
      <CategoryPicker label="Catégories pour cette répartition" value={categories} onChange={setCategory}/>
      <label>Ordre <select value={order} onChange={e=>setOrder(e.target.value)}>{orders.map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
    </div>
    {plan&&withoutSize>0&&<p role="alert" style={{color:'#b91c1c',fontWeight:600,border:'1px solid #fca5a5',background:'#fef2f2',borderRadius:8,padding:'.5rem .7rem',marginBottom:'.6rem'}}>⚠ {plural(withoutSize,'compte n’a','comptes n’ont')} pas de taille et ne {withoutSize>1?'recevront':'recevra'} rien : {accounts.filter(a=>a.needed>0&&!sizeOf(a)).map(a=>a.login).join(', ')}. Indique la taille dans la colonne « Taille ».</p>}
    {plan&&accounts.length>0&&<p role="status" style={{fontSize:'.86rem',marginBottom:'.6rem'}}>{plural(eligible.length,'compte prêt','comptes prêts')}{full>0&&' · '+plural(full,'compte complet','comptes complets')}</p>}
    {error&&<p role="alert">{error}</p>}
    {plan?.sync_delayed&&<p className="sh-warning">Synchronisation Scalency retardée. Les quantités utilisent le dernier planning disponible.</p>}
    {checking&&!error&&<p role="status" style={{fontSize:'.86rem',marginBottom:'.6rem'}}>Dernière vérification chez Scalency…</p>}
    {plan&&!verified&&!patient&&refreshing&&<p role="status" style={{fontSize:'.86rem',marginBottom:'.6rem'}}>Scalency répond lentement. Tu peux répartir : les quantités sont recalculées au clic.</p>}
    {!plan&&!error&&<p role="status">Lecture du planning…</p>}
    {plan&&!accounts.length&&<p>Aucun compte actif disponible.</p>}
    {!!accounts.length&&<div className="sh-day-scroll"><table className="sh-day-table"><thead><tr><th>Compte</th><th>Taille</th><th title="Réglages gardés d’un jour à l’autre">Ce que le compte reçoit</th><th>À ajouter</th><th><span className="sr-only">Action</span></th></tr></thead>
      <tbody>{accounts.map(a=>{
        const result=results[key(a)],lots=a.shortage||[],lot=result?.assigned?result.lot:a.latest_lot,fixed=pickedCategories(a.category)
        const shortage=result?.missing>0?result:lots[0]
        const drafts=[a.drafts_ready>0&&a.drafts_ready+' prêt'+(a.drafts_ready>1?'s':''),a.drafts_todo>0&&a.drafts_todo+' à compléter',a.drafts_error>0&&a.drafts_error+' en erreur (non compté'+(a.drafts_error>1?'s':'')+')'].filter(Boolean)
        return <tr key={a.account}><th scope="row"><a href={preparationLink(a.account)}>{a.login}</a>
          {a.pending>0&&<small>{a.pending} à préparer</small>}
          {drafts.length>0&&<small>Brouillons : {drafts.join(' · ')}{a.drafts_others>0&&' · dont '+a.drafts_others+' d’un autre opérateur'}</small>}
          {result&&!result.error&&<small role="status">{result.assigned} article{result.assigned>1?'s':''} attribué{result.assigned>1?'s':''} sur {result.quantity}</small>}
          {shortage&&<Shortage order={shortage}>{a.stock_only&&<small>Compte « stock seulement » : il ne reçoit que les robes de ton stock, chacune dans la taille de la pièce.</small>}{shortage.lot&&<a href={preparationLink(a.account,shortage.lot)}>Ouvrir le lot →</a>}</Shortage>}
          {errors[key(a)]&&<small role="alert">{errors[key(a)]}</small>}
          {a.needed>0&&!sizeOf(a)&&<small style={{color:'#b91c1c',fontWeight:600}}>Taille à renseigner : ce compte ne recevra rien</small>}</th>
          <td>{a.stock_only?<span className="sh-default-size" title="Chaque robe part dans la taille de la pièce en rayon">Toutes</span>:a.needed>0?(a.size&&!editing[a.account]?<span className="sh-default-size">{a.size} <button type="button" style={{textDecoration:'underline',fontSize:'.78rem'}} disabled={!!active} onClick={()=>setEditing(old=>({...old,[a.account]:true}))} aria-label={'Changer la taille pour '+a.login}>changer</button></span>
            :<input aria-label={'Taille pour '+a.login} list="sh-day-sizes" maxLength={80} placeholder={a.size||'Taille'} style={a.needed>0&&!sizeOf(a)?{borderColor:'#dc2626',boxShadow:'0 0 0 2px #fecaca'}:undefined} aria-invalid={a.needed>0&&!sizeOf(a)||undefined} value={sizes[a.account]||''} disabled={!!active} onChange={e=>setSizes(old=>({...old,[a.account]:e.target.value}))}/>)
            :<span className="sh-default-size">{a.size||'—'}</span>}</td>
          <td><CategoryPicker small only name={'Catégories fixes pour '+a.login} value={fixed} disabled={!!active} onChange={list=>saveCategory(a,list)}/>
            <label style={{display:'flex',alignItems:'center',gap:'.4rem',marginTop:'.2rem',minHeight:32,fontSize:'.84rem',fontWeight:500,cursor:'pointer'}} title="Ce compte ne reçoit que les robes rangées dans l’onglet Stock, dans sa taille">
              <input type="checkbox" style={{width:18,height:18,minHeight:0,maxWidth:'none',padding:0,flex:'none'}} checked={!!a.stock_only} disabled={!!active||!!savingStock[a.account]} onChange={e=>saveStock(a,e.target.checked)}/>Stock seulement</label>
            {(savingCategory[a.account]||savingStock[a.account])&&<small role="status">Enregistrement…</small>}
            {fixed.length>0&&categories.length>0&&fixed.join()!==categories.join()&&<small>Prioritaire sur « {categories.map(categoryLabel).join(', ')} »</small>}</td>
          <td>{a.needed>0?<><input type="number" aria-label={'Nombre d’articles pour '+a.login} min={1} max={Math.min(a.needed,250)} value={quantities[a.account]??Math.min(a.needed,250)} disabled={!!active}
            onChange={e=>setQuantities(old=>({...old,[a.account]:e.target.value}))}/><small>sur {a.needed}</small></>
            // Nothing to add is not a broken account: its places of the day are already covered.
            :<><strong className="sh-amount sh-zero">0</strong><small>{a.remaining>0?'Complet : '+((a.pending||0)+(a.drafts||0))+' déjà en attente pour '+plural(a.remaining,'place'):'Plus de place aujourd’hui'}</small></>}</td>
          <td><div className="sh-day-actions">{a.needed>0&&<button type="button" disabled={!!active||savingAny||!fresh||!actionable(a)} onClick={()=>distribute([a])} aria-label={'Répartir pour '+a.login}>{active===a.account?'En cours…':'Répartir'}</button>}
            <a href={'#catalogue?'+new URLSearchParams({pour:a.account})} aria-label={'Choisir les robes de '+a.login}>Choisir moi-même</a>
            {(a.pending>0||lots.length>0)&&<a href={preparationLink(a.account)}>Voir les articles du compte →</a>}
            {lot&&!lots.some(o=>o.lot===lot)&&<a href={preparationLink(a.account,lot)}>Ouvrir le lot →</a>}</div></td></tr>
      })}</tbody></table></div>}
    <datalist id="sh-day-sizes">{['XS','S','M','L','XL','2XL','3XL','4XL'].map(s=><option key={s}>{s}</option>)}</datalist>
  </section>
}

