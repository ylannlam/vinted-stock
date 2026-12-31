import {useEffect,useRef,useState} from 'react'
import {act,query} from '../lib/scalency'
import {scalencyQueueUrl} from '../lib/lotTransfer'
import {publicationDate,publicationProgress} from '../lib/publicationTracking'
import {parisDay} from '../lib/publications'
import {dayTitle} from '../lib/publicationPlan'
import {launchPlan,launchTitle} from '../lib/batchSelection'
import PublicationLots from './PublicationLots'
import PublicationPlanning from './PublicationPlanning'
import MovePublications,{moveSelectionIssue} from './MovePublications'
import DailyPublicationCount from './DailyPublicationCount'
import PostAllAccounts from './PostAllAccounts'
import {useCadence} from './PublicationCadence'
import {isPublicationProfile,useAccountHealth} from './ScalencyAccountHealth'
import {useCachedState} from '../lib/useCachedState'
import MoreMenu from './MoreMenu'
import './PublicationTracker.css'

const tabs=[['planning','Planning'],['queue','À publier'],['drafts','Brouillons'],['live','Mises en ligne'],['history','Historique'],['lots','Par lot']]
const operations={
  move:{label:'Déplacer le créneau'},
  launch:{label:'Mettre en file',description:'Scalency publiera ces annonces au rythme du compte.'},
  'stop-local':{label:'Arrêter',description:'Les fiches sélectionnées reviendront dans les brouillons.'},
  cancel:{label:'Arrêter',description:'Scalency tentera d’arrêter les publications sélectionnées. Une annonce déjà en ligne reste publiée.'},
  remove:{label:'Retirer de Vinted',description:'Scalency recevra une demande de suppression pour chaque annonce sélectionnée.'},
  discard:{label:'Supprimer le brouillon',plural:'Supprimer les brouillons',description:'Les brouillons sélectionnés seront supprimés de Stock Vinted.'}
}
const keyOf=r=>r.kind+'-'+r.id
const titleOf=r=>r.title||r.sku||'Annonce sans titre'
function progress(row){
  if(row.removal==='deleted')return {label:'Retirée de Vinted',tone:'muted'}
  if(row.removal==='removing')return {label:'Retrait demandé',tone:'planned'}
  if(row.removal==='remove-failed')return {label:'Retrait à reprendre',tone:'warning'}
  if(row.kind==='job')return publicationProgress(row)
  if(row.state==='preparing')return {label:row.scheduled_for&&row.actions.includes('move')?'Programmée sur Stock Vinted':row.actions.length?'En attente d’envoi':'Transmission en cours',tone:'pending'}
  if(row.state==='attention'||['error','review'].includes(row.batch))return {label:'À vérifier',tone:'warning',detail:row.reason}
  if(row.batch==='ready')return {label:'Prête à publier',tone:'success'}
  if(row.batch==='running')return {label:'Génération en cours',tone:'pending'}
  return {label:'Brouillon',tone:'muted'}
}
function pageLink(tab,account,stage=''){
  const params=new URLSearchParams({tab})
  if(account)params.set('account',account)
  if(stage)params.set('stage',stage)
  return '#publication?'+params
}
function Confirm({choice,onClose,onApply,busy}){
  const dialog=useRef(null)
  useEffect(()=>{dialog.current?.showModal()},[])
  const action=operations[choice.action],n=choice.rows.length,kept=choice.kept?.length||0
  return <dialog className="pub-dialog" ref={dialog} aria-labelledby="pub-confirm" onCancel={e=>{if(busy)e.preventDefault();else onClose()}}>
    <h2 id="pub-confirm">{choice.action==='launch'?launchTitle(n,kept):<>{action.plural&&n>1?action.plural:action.label} · {n} annonce{n>1?'s':''}</>}</h2>
    <p>{action.description}</p>
    {kept>0&&<p role="status">Le plafond du jour ne laisse partir que {n===1?'cette annonce':'ces '+n+' annonces'}. {kept===1?'L’autre reste':'Les '+kept+' autres restent'} en brouillon, toujours cochée{kept>1?'s':''}.</p>}<ul>{choice.rows.map(r=><li key={keyOf(r)}>{titleOf(r)}{r.size&&' · '+r.size}</li>)}</ul>
    <footer><button autoFocus disabled={busy} onClick={onClose}>Revenir</button><button className={choice.action==='launch'?'pub-primary':'pub-danger'} disabled={busy} onClick={onApply}>{busy?'Traitement…':'Confirmer'}</button></footer>
  </dialog>
}
function Listing({row,login,selected,onSelect,onAction,disabled}){
  const info=progress(row),title=titleOf(row)
  const date=row.kind==='draft'?row.scheduled_for||row.date:row.done_at||row.sent_at||row.not_before||row.created_at
  // Un seul bouton par ligne : mettre en file ou déplacer le créneau d'abord, sinon la première action. Le reste est dans « ⋯ ».
  const items=[...(row.kind==='draft'&&row.state==='draft'?[{key:'edit',href:'#annonces?draft='+row.id,label:'Modifier'}]:[]),...row.actions.map(a=>({key:a,action:a,label:a==='discard'?'Supprimer':operations[a].label}))]
  const lead=items.find(i=>['launch','move'].includes(i.action))||items[0],rest=items.filter(i=>i!==lead)
  const show=(i,main)=>i.href?<a key={i.key} href={i.href}>{i.label}</a>
    :<button type="button" disabled={disabled} key={i.key} className={main?(['launch','move'].includes(i.action)?'pub-launch':'pub-action'):i.action==='discard'?'danger':undefined} onClick={()=>onAction(i.action,[row])}>{i.label}</button>
  return <article className={'pub-row'+(selected?' chosen':'')}>
    <input type="checkbox" aria-label={'Sélectionner '+title} checked={selected} disabled={disabled||!row.actions.length} onChange={onSelect}/>
    {/* Toucher la photo coche l'annonce : sur téléphone, la case seule (17 px) est trop petite à viser. */}
    <div className="pub-cover" style={disabled||!row.actions.length?undefined:{cursor:'pointer'}} onClick={disabled||!row.actions.length?undefined:onSelect}>{row.photo?<img src={row.photo} alt="" loading="lazy"/>:<span aria-label="Sans photo">◇</span>}</div>
    <div className="pub-copy"><h3>{title}</h3><p>{[login,row.size&&'Taille '+row.size,row.sku&&'SKU '+row.sku].filter(Boolean).join(' · ')}</p>
      <span className={'pt-badge '+info.tone}>{info.label}</span>{date&&<time dateTime={date}>{row.kind==='job'&&row.not_before===date?'Scalency · au plus tôt le ':''}{publicationDate(date)}</time>}
      {row.kind==='job'&&<details><summary>Détails du suivi</summary><p>{info.detail||row.reason||info.label}</p>
        <p>Demande n° {row.id}</p>{row.new_item_id&&row.removal!=='deleted'&&<a target="_blank" rel="noreferrer" href={'https://www.vinted.fr/items/'+row.new_item_id}>Voir sur Vinted ↗</a>}</details>}
      {row.kind==='draft'&&info.detail&&<p>{info.detail}</p>}
    </div>
    <div className="pub-row-actions">{lead&&show(lead,true)}{rest.length>0&&<MoreMenu label={'Autres actions pour '+title}>{rest.map(i=>show(i))}</MoreMenu>}</div>
  </article>
}

// Planning, tous comptes : un seul bouton met en file les fiches prêtes de chaque compte.
function PostAll({profiles,health,disabled,onDone}){
  const cadence=useCadence()
  return <PostAllAccounts profiles={profiles} health={health} cadence={cadence} disabled={disabled} buttonClass="pub-primary" onDone={()=>{cadence.refresh();onDone()}}/>
}
export default function PublicationTracker({params}){
  const tab=params.lot?'lots':tabs.some(([key])=>key===params.tab&&key!=='planning')?params.tab:params.job||params.draft||params.stage?'queue':'planning'
  const account=params.account||'',job=params.job||'',draft=params.draft||''
  const stage=tab==='queue'&&!job&&!draft&&['local','scalency','site'].includes(params.stage)?params.stage:''
  const planningView=useRef({day:params.jour,filter:params.vue})
  const showAccountFilter=!job&&!draft&&!params.lot
  const directory=useAccountHealth(showAccountFilter)
  const directoryReady=!!directory.report&&!directory.error
  const linkedAccounts=directoryReady?directory.report.accounts.filter(isPublicationProfile).sort((a,b)=>a.login.localeCompare(b.login,'fr')):[]
  const accountAvailable=linkedAccounts.some(a=>a.id===account)
  useEffect(()=>{
    if(showAccountFilter&&directoryReady&&!directory.report.partial&&account&&!accountAvailable)window.location.replace(pageLink(tab,'',stage))
  },[showAccountFilter,directoryReady,account,accountAvailable,tab,stage])
  const [error,setError]=useState(''),[loading,setLoading]=useState(false)
  const [input,setInput]=useState(''),[search,setSearch]=useState(''),[page,setPage]=useState(0),[cursors,setCursors]=useState([''])
  const [selection,setSelection]=useState({}),[choice,setChoice]=useState(null),[busy,setBusy]=useState(false),[receipt,setReceipt]=useState(null),[revision,setRevision]=useState(0)
  const lock=useRef(false),scope=[tab,account,job,draft,stage].join('|'),[viewScope,setViewScope]=useState(scope)
  if(scope!==viewScope){setViewScope(scope);setSearch('');setInput('');setPage(0);setCursors(['']);setSelection({});setChoice(null);setReceipt(null)}
  const cursor=cursors[cursors.length-1]
  // Chaque liste garde son dernier contenu : y revenir l'affiche tout de suite, puis il est relu.
  const [data,setData]=useCachedState(query,JSON.stringify(['publication-tracking',scope,search,page,cursor]),null)
  useEffect(()=>{setError('')},[scope,search,page,cursor])
  useEffect(()=>{const t=setTimeout(()=>{setSearch(input.trim());setPage(0);setCursors(['']);setSelection({})},280);return ()=>clearTimeout(t)},[input])
  useEffect(()=>{
    if(tab==='planning')return
    let alive=true,reading=false
    async function read(){
      if(reading||!alive)return
      reading=true;setLoading(true)
      try{const next=await query('publication-tracking',{tab,account,job,draft,stage,search,cursor,draftPage:page});if(alive){setData(next);setError('')}}
      catch(e){if(alive)setError(e.message)}finally{reading=false;if(alive)setLoading(false)}
    }
    read()
    const visible=()=>{if(document.visibilityState==='visible')read()}
    const timer=setInterval(visible,30000);document.addEventListener('visibilitychange',visible)
    return ()=>{alive=false;clearInterval(timer);document.removeEventListener('visibilitychange',visible)}
  },[scope,tab,account,job,draft,stage,search,page,cursor,revision])
  const logins=new Map([...(data?.accounts||[]),...linkedAccounts].map(a=>[a.id,a.login]))
  const rows=[...(data?.drafts||[]),...(data?.jobs||[])],eligible=rows.filter(r=>r.actions.length)
  const picked=eligible.filter(r=>selection[keyOf(r)])
  function toggle(row){setSelection(old=>({...old,[keyOf(row)]:!old[keyOf(row)]}))}
  async function ask(action,items){
    if(!items.length)return
    const issue=action==='move'&&moveSelectionIssue(items)
    if(issue){setReceipt([{ok:false,text:issue}]);return}
    if(action!=='launch'){setChoice({action,rows:items});return}
    // Mettre en file : les places du jour sont lues avant la confirmation. Le serveur refuse un lot entier dès qu'il
    // dépasse le plafond ; on ne propose donc que les annonces qui tiennent, les autres restent cochées.
    if(lock.current)return
    lock.current=true;setBusy(true)
    try{
      const places=new Map()
      await Promise.all([...new Set(items.map(r=>r.account))].map(async acct=>{
        try{places.set(acct,(await query('lot-capacity',{account:acct,day:parisDay()})).remaining)}
        catch{/* Plafond illisible : le serveur tranchera à l'envoi. */}
      }))
      const plan=launchPlan(items,places)
      if(plan.send.length)setChoice({action,rows:plan.send,kept:plan.keep})
      else setReceipt([{ok:false,text:'Plus de place aujourd’hui sur '+[...new Set(items.map(r=>logins.get(r.account)||r.account))].join(', ')+' : aucune annonce ne part. La sélection est conservée.'}])
    }finally{lock.current=false;setBusy(false)}
  }
  async function apply(){
    if(lock.current||!choice)return
    lock.current=true;setBusy(true);const results=[],failed=new Set()
    try{
      if(choice.action==='launch'){
        const groups=new Map()
        for(const r of choice.rows)groups.set(r.account,[...(groups.get(r.account)||[]),r])
        for(const [acct,rs] of groups){
          let href
          try{
            const lot=await act('accept-lot',{account:acct,entries:rs.map(({id,version})=>({id,version}))})
            href='#publication?lot='+lot.id
            results.push({ok:true,text:'Transmission automatique à Scalency en cours.',href})
          }catch(e){results.push({ok:false,text:(logins.get(acct)||acct)+' · '+e.message,href});for(const r of rs)failed.add(keyOf(r))}
        }
      }else for(const row of choice.rows){
        const operation=choice.action==='cancel'&&row.kind==='draft'?'stop-local':choice.action
        try{const r=await act('manage-publication',{operation,id:row.id,version:row.version,account:row.account});results.push({ok:true,text:titleOf(row)+' · '+r.message})}
        catch(e){results.push({ok:false,text:titleOf(row)+' · '+e.message});failed.add(keyOf(row))}
      }
      // Les annonces en échec restent cochées : pas besoin de les retrouver une à une pour réessayer.
      // Celles gardées faute de place aussi : elles partiront à la prochaine place libre.
      const held=new Set((choice.kept||[]).map(keyOf))
      if(held.size)results.push({ok:true,text:held.size+(held.size>1?' annonces gardées en brouillon, toujours cochées':' annonce gardée en brouillon, toujours cochée')+' : plafond du jour atteint.'})
      setReceipt(results);setSelection(old=>Object.fromEntries(Object.entries(old).filter(([k,on])=>on&&(failed.has(k)||held.has(k)))));setChoice(null);setRevision(n=>n+1)
    }finally{lock.current=false;setBusy(false)}
  }
  const allSelected=eligible.length>0&&picked.length===eligible.length
  const bulk=[...new Set(picked.flatMap(r=>r.actions.map(a=>a==='stop-local'?'cancel':a)))]
  const groupFor=a=>picked.filter(r=>r.actions.includes(a)||(a==='cancel'&&r.actions.includes('stop-local')))
  const pageCount=Math.ceil((data?.draftTotal||0)/(data?.pageSize||20))
  const postAll=tab==='planning'&&!account
  return <main className="sc-work pt-work pub-console cl-wide">
    <header className="pub-header"><div><h1>Publication</h1><p>{dayTitle(parisDay())}, heure de Paris</p></div>
      <div className="pub-header-actions"><a className={postAll?'pub-secondary':'pub-primary'} href={'#annonces?nouvelle=1'+(account?'&account='+encodeURIComponent(account):'')}>Nouvelle annonce</a>
        {/* Reste monté pendant un envoi : une lecture des comptes en échec ne doit pas fermer le bilan en cours. */}
        {postAll&&<PostAll profiles={linkedAccounts} health={directory} disabled={!directoryReady} onDone={()=>setRevision(n=>n+1)}/>}</div></header>
    <nav className="pub-tabs" aria-label="Étapes de publication">{tabs.map(([value,label])=><a key={value} aria-current={!job&&tab===value?'page':undefined} href={pageLink(value,account)}>{label}</a>)}</nav>
    {tab!=='planning'&&<DailyPublicationCount/>}
    <div className="pub-filters">{!job&&!draft&&tab!=='lots'&&tab!=='planning'&&<label>Rechercher<input type="search" placeholder="Titre ou SKU" maxLength={120} value={input} onChange={e=>{setInput(e.target.value);setSelection({})}}/></label>}
      {showAccountFilter&&<label>Compte<select value={accountAvailable?account:''} disabled={!directoryReady} onChange={e=>{
        let url=pageLink(tab,e.target.value,stage)
        if(tab==='planning'){
          const {day,filter}=planningView.current
          if(day)url+='&jour='+encodeURIComponent(day)
          if(filter==='added')url+='&vue=added'
        }
        window.location.hash=url
      }}><option value="">{directoryReady?'Tous les comptes':directory.error?'Comptes indisponibles':'Chargement des comptes…'}</option>{linkedAccounts.map(a=><option key={a.id} value={a.id}>{a.login}</option>)}</select></label>}
      <button disabled={loading||busy} onClick={()=>{setRevision(n=>n+1);if(showAccountFilter)directory.refresh()}}>{loading?'Actualisation…':'Actualiser'}</button></div>
    {tab==='queue'&&!job&&!draft&&<nav className="pub-stages" aria-label="Étape d’envoi">{[['','Toutes'],['local','À transmettre'],['site','Envoyées par Stock Vinted'],['scalency','Toute la file Scalency']].map(([key,label])=><a key={key} aria-current={key===stage?'page':undefined} href={pageLink(tab,account,key)}>{label}</a>)}</nav>}
    {showAccountFilter&&directory.error&&<p className="sc-error" role="alert">La liste des comptes reliés à Scalency est indisponible. Clique sur Actualiser pour réessayer.</p>}
    {error&&<p className="sc-error" role="alert">{error}</p>}
    {receipt&&<div className="pub-receipt" role="status"><strong>Résultat de la sélection</strong><button onClick={()=>setReceipt(null)} aria-label="Fermer le résultat">×</button>{receipt.map((r,i)=><p key={i} className={r.ok?'':'sc-error'}>{r.text} {r.href&&<a href={r.href}>Suivre le lot</a>}</p>)}</div>}
    {tab==='planning'?<PublicationPlanning account={account} health={directory} revision={revision} initialDay={params.jour} initialFilter={params.vue}
      onViewChange={(day,filter)=>{planningView.current={day,filter}}}/>:tab==='lots'&&!job?<PublicationLots key={account+(params.lot||'')+revision} account={account} lotId={params.lot||''}/>:<section className="pub-panel" aria-busy={loading}>
      <div className="pub-panel-head"><h2>{job||draft?'Annonce sélectionnée':({queue:'En attente et en cours',drafts:'Brouillons du site',live:'Annonces mises en ligne',history:'Arrêts et incidents'})[tab]}</h2>
        {(job||draft)&&<a href={pageLink(tab,account)}>Retour à la liste</a>}</div>
      {eligible.length>0&&<div className="pub-select"><label><input type="checkbox" aria-label="Sélectionner toutes les annonces disponibles sur cette page" checked={allSelected} disabled={busy} onChange={()=>setSelection(allSelected?{}:Object.fromEntries(eligible.map(r=>[keyOf(r),true])))}/> {picked.length?picked.length+' sélectionnée(s)':'Sélectionner la page'}</label>
        {bulk.map(a=><button key={a} disabled={busy} onClick={()=>ask(a,groupFor(a))}>{(groupFor(a).length>1&&operations[a].plural)||operations[a].label} ({groupFor(a).length})</button>)}</div>}
      {rows.map(row=><Listing key={keyOf(row)} row={row} login={logins.get(row.account)||row.account} selected={!!selection[keyOf(row)]} disabled={busy} onSelect={()=>toggle(row)} onAction={ask}/>)}
      {!rows.length&&<div className="pub-empty">{loading?'Chargement des annonces…':error?'Informations indisponibles.':search?'Aucun résultat sur les pages consultées.':tab==='queue'?'Aucune mise en ligne en attente sur cette page.':'Aucune annonce dans cette vue.'}</div>}
      {pageCount>1&&<div className="pub-pager"><button disabled={page===0||busy} onClick={()=>{setPage(page-1);setSelection({})}}>Précédent</button><span>Brouillons · {page+1} / {pageCount}</span><button disabled={page+1>=pageCount||busy} onClick={()=>{setPage(page+1);setSelection({})}}>Suivant</button></div>}
      {(cursors.length>1||data?.nextCursor)&&<div className="pub-pager"><button disabled={cursors.length<2||busy} onClick={()=>{setCursors(c=>c.slice(0,-1));setSelection({})}}>Précédent</button><span>Scalency · page {cursors.length}</span><button disabled={!data?.nextCursor||busy} onClick={()=>{setCursors(c=>[...c,data.nextCursor]);setSelection({})}}>Suivant</button></div>}
    </section>}
    <footer className="pub-foot"><span>{data?.checkedAt&&'Actualisé le '+publicationDate(data.checkedAt)+' · Paris'}</span><a href={scalencyQueueUrl} target="_blank" rel="noreferrer">Programmées par l’API dans Scalency ↗</a><a href="#publication?section=actions">Journal Scalency ↗</a></footer>
    {choice?.action==='move'?<MovePublications rows={choice.rows} login={logins.get(choice.rows[0].account)||choice.rows[0].account} onClose={()=>setChoice(null)}
      onResult={results=>{setReceipt(results);setSelection({});setChoice(null);setRevision(n=>n+1)}}/>:choice&&<Confirm choice={choice} busy={busy} onClose={()=>{if(!lock.current)setChoice(null)}} onApply={apply}/>}
  </main>
}
