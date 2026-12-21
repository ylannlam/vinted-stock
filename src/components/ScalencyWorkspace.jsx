import ScalencyLinkNotice from './ScalencyLinkNotice'
import {orderClosure,closedLine} from '../lib/scalencyOrderStatus'
import {lazy,Suspense,useEffect,useState,useRef} from 'react'
import {useCachedState} from '../lib/useCachedState'
import {useBackCloses} from '../lib/backCloses'
import {query,act,formatDate,formatMoney} from '../lib/scalency'
import {parisDay} from '../lib/publications'
import {dayTitle} from '../lib/publicationPlan'
const Wardrobe = lazy(() => import('./Wardrobe'))
const SalesDesk = lazy(() => import('./SalesDesk'))
import DailyPublicationCount from './DailyPublicationCount'
import ScalencyQuickAccount from './ScalencyQuickAccount'
const ScalencyDraft = lazy(() => import('./ScalencyDraft'))
const PublicationTracker = lazy(() => import('./PublicationTracker'))
const ScalencyBatchStudio = lazy(() => import('./ScalencyBatchStudio'))
import ScalencyRelations from './ScalencyRelations'
import {deadlineInfo,markPacked,packFailure} from '../lib/packing'
const PackingLabels = lazy(() => import('./PackingLabels'))
import '../scalency.css'

const titles={home:'Aujourd’hui',orders:'Ventes & expédition',items:'Annonces du stock',accounts:'Comptes Vinted',jobs:'File de publication',conversations:'Messages',drafts:'Annonces & brouillons'}
const destination={orders:'ventes',items:'dressing',jobs:'publication',accounts:'comptes',conversations:'messages',drafts:'annonces',home:'accueil'}
const go=(kind,params={})=>{window.location.hash=destination[kind]+'?'+new URLSearchParams(params)}
const filters={items:[['unlinked','À associer'],['withdraw','À retirer']],jobs:[['failed','À vérifier']],orders:[['prepare','À préparer'],['archive','Historique des ventes']],conversations:[['unread','Non lus']]}
import {AccountHealthNotice,isPublicationProfile,useAccountHealth} from './ScalencyAccountHealth'
import {CadenceOverview} from './PublicationCadence'

function Picture({url}){return url?<img className="sc-thumb" loading="lazy" src={url} alt=""/>:<span className="sc-thumb blank" aria-hidden="true">◇</span>}
function Notice({text}){return text?<p className="sc-error" role="alert">{text}</p>:null}
const plural=(n,one,many)=>n>1?many:one
// Une ligne par chose à faire, la plus pressée en haut. Un nombre inconnu affiche « — » au lieu de disparaître.
function Home({data,admin,health}){
 const {orders,items,jobs,conversations}=data.groups,late=orders?.late||0,names=rows=>[...new Set((rows||[]).map(row=>(row.payload||row).title||(row.payload||row).type_label).filter(Boolean))].slice(0,2).join(', ')
 const profiles=health.error?null:health.report?.accounts.filter(isPublicationProfile),check=profiles?.filter(a=>a.block?.observed)||[]
 const urgent=[
  [late,'late',plural(late,'colis en retard','colis en retard'),'La date d’envoi est dépassée','Emballer',()=>go('orders',{filter:'prepare'})],
  [conversations?.total,'warn',plural(conversations?.total,'message non lu','messages non lus'),[...new Set((conversations?.rows||[]).map(row=>row.payload?.login).filter(Boolean))].slice(0,3).join(', ')||'Des acheteurs attendent une réponse','Répondre',()=>go('conversations',{filter:'unread'})],
  [items?.total,'warn',plural(items?.total,'annonce à retirer','annonces à retirer'),'Robes déjà vendues, encore en ligne sur un autre compte','Retirer',()=>go('items',{filter:'withdraw'})],
  ...(admin?[[jobs?.total,'warn',plural(jobs?.total,'publication à vérifier','publications à vérifier'),names(jobs?.rows)||'Scalency demande une vérification','Vérifier',()=>go('jobs',{filter:'failed'})]]:[]),
  [check.length,'warn',plural(check.length,'compte à vérifier','comptes à vérifier'),check.map(a=>a.login).slice(0,4).join(', '),'Vérifier',()=>{window.location.hash='comptes/scalency'}]
 ].filter(([n])=>n>0)
 const total=orders?.pack??orders?.total,rest=total==null?null:Math.max(0,total-late)
 const day=rest===0?[]:[[rest??'—','','colis à emballer',late?'En plus des colis en retard':'Imprime le bordereau, puis ferme le colis','Emballer',()=>go('orders',{filter:'prepare'})]]
 if(orders?.waiting>0)day.push([orders.waiting,'',plural(orders.waiting,'vente sans bordereau','ventes sans bordereau'),'Le bordereau n’est pas encore prêt chez Scalency','Voir',()=>go('orders',{filter:'prepare'})])
 const line=([n,tone,title,text,label,open],i,first)=><button type="button" key={title} className={'sc-todo '+tone} onClick={open}><strong>{n}</strong><span><b>{title}</b><small>{text}</small></span><span className={'sc-go'+(first&&!i?' main':'')}>{label}</span></button>
 // Ancienne réponse encore en mémoire : les fiches brutes remplacent les prochains envois.
 const next=orders?.next||(orders?.rows||[]).map(row=>({id:row.remote_id,account:row.account,title:row.payload?.title,deadline:row.payload?.deadline,photo:row.payload?.items?.[0]?.thumbnail}))
 return <div className="sc-home"><section className="sc-panel sc-todos" aria-label="À faire">
  {urgent.length>0&&<><h2 className="sc-group">À traiter en premier</h2>{urgent.map((row,i)=>line(row,i,true))}</>}
  {day.length>0&&<><h2 className="sc-group">Le reste de la journée</h2>{day.map((row,i)=>line(row,i,!urgent.length))}</>}
  {!urgent.length&&!day.length&&<p className="sc-muted">Tout est fait pour aujourd’hui.</p>}</section>
 <div className="sc-side">{next.length>0&&<section className="sc-panel"><div className="sc-side-head"><h2>À emballer</h2><button type="button" className="sc-text" onClick={()=>go('orders',{filter:'prepare'})}>Tout voir</button></div>
  <div className="sc-hang">{next.slice(0,4).map(row=>{const info=deadlineInfo(row.deadline),when=info.tone==='late'?'En retard':info.days===0?'Aujourd’hui':info.days===1?'Demain':info.days==null?'Sans date':'Dans '+info.days+' jours';return <button type="button" key={row.account+row.id} title={row.title} aria-label={(row.title||'Vente')+', '+info.label} onClick={()=>go('orders',{filter:'prepare'})}><Picture url={row.photo}/><small className={info.tone}>{when}</small></button>})}</div></section>}
 {admin&&<DailyPublicationCount/>}
 {admin&&<div className="sc-stats"><button type="button" onClick={()=>{window.location.hash='comptes/scalency'}}><span>Comptes de l’atelier</span><strong>{health.error?'Indisponible':profiles?.length??'…'}</strong></button><a href="#dressing/sku">Suivi par SKU</a></div>}</div></div>
}
function StockPicker({row,done,suggestions=[]}){
 const [rows,setRows]=useState([]),[search,setSearch]=useState(''),[page,setPage]=useState(0),[total,setTotal]=useState(0),[error,setError]=useState(''),[selected,setSelected]=useState(''),[busy,setBusy]=useState(false)
 useEffect(()=>{let live=true;const t=setTimeout(()=>query('stock',{search,page}).then(r=>{if(live){setRows(r.rows);setTotal(r.total)}}).catch(e=>live&&setError(e.message)),180);return()=>{live=false;clearTimeout(t)}},[search,page])
 return <><h3>Associer une pièce du stock</h3>{suggestions.length>0&&<div className="sc-suggestions"><strong>Même référence fournisseur{row.listed_size?' et même taille':''}</strong>{suggestions.map(i=><label key={i.id}><input type="radio" name="stock" checked={selected===i.id} onChange={()=>setSelected(i.id)}/><Picture url={i.photo_url}/>{i.category} · {i.size} · {i.emplacement||'Sans emplacement'}</label>)}</div>}<input aria-label="Rechercher un emplacement" placeholder="Chercher par emplacement" value={search} onChange={e=>{setSearch(e.target.value);setPage(0)}}/><div className="sc-pick">{rows.map(i=><label key={i.id}><input type="radio" name="stock" value={i.id} checked={selected===i.id} onChange={()=>setSelected(i.id)}/><Picture url={i.photo_url}/><span>{i.category} · {i.size}<small>{i.emplacement||'Emplacement à renseigner'}</small></span></label>)}</div><div className="sc-tools"><button disabled={!page} onClick={()=>setPage(page-1)}>Précédent</button><button disabled={(page+1)*36>=total} onClick={()=>setPage(page+1)}>Suivant</button><button className="sc-primary" disabled={!selected||busy} onClick={async()=>{setBusy(true);try{await act('link',{id:row.remote_id,account:row.account,item:selected,previous:row.item_id||null});done()}catch(e){setError(e.message)}finally{setBusy(false)}}}>Associer la pièce</button></div><Notice text={error}/></>
}
function Details({kind,row,close,reload,admin,archived=false,focusLine=null,back=null}){
 const [detail,setDetail]=useState(null),[err,setErr]=useState(''),[note,setNote]=useState(''),[checks,setChecks]=useState({}),[text,setText]=useState(''),[price,setPrice]=useState(''),[busy,setBusy]=useState(false)
 const [candidates,setCandidates]=useState([]),[quickAccounts,setQuickAccounts]=useState([])
 useEffect(()=>{let active=true;if(kind==='accounts'&&admin&&!archived)query('quick-profiles').then(d=>{if(active)setQuickAccounts(d.accounts)}).catch(e=>{if(active)setErr(e.message)});return()=>{active=false}},[kind,admin,archived,row.remote_id])
 const [printing,setPrinting]=useState(null)
 const request=useRef(crypto.randomUUID()), lock=useRef(false), focused=useRef(false)
 const focus=el=>{if(el&&!focused.current){focused.current=true;el.scrollIntoView({block:'center'})}}
 const r=row.payload||row, id=String(row.remote_id||r.id), account=row.account
 useEffect(()=>{let live=true;const view=kind==='orders'&&!r.archive?'order':kind==='conversations'?'thread':null;if(view)query(view,{id,account}).then(d=>live&&setDetail(d)).catch(e=>live&&setErr(e.message));return()=>{live=false}},[kind,id,account])
 async function run(fn){if(lock.current)return;lock.current=true;setBusy(true);setErr('');try{await fn()}catch(e){setErr(e.message)}finally{setBusy(false);lock.current=false}}
 // Même enregistrement que l'écran Ventes : une vente refusée par Scalency (article pas dans son stock) est notée emballée ici.
 const isPacked=!!(detail?.packed_at||detail?.local_packed)
 async function markSale(rows,packed,{printed=false}={}){
  const {failed,local}=await markPacked(rows,packed,{send:act,printed}),error=packFailure(failed,packed)
  if(error)setErr(error)
  else{setDetail(await query('order',{id,account}).catch(()=>detail));setNote(packed?'Vente marquée emballée.':'Vente remise à emballer.');reload()}
  return {failed,local,error}
 }
 const parcel=()=>({id,account:detail.account||account,title:detail.title,isPacked,packed:detail.packed_at,lines:detail.items.map(i=>({id:i.id,title:i.title,sku:i.sku,size:i.size,location:i.location,photo:i.thumbnail,state:i.state}))})
 return <article className={'sc-editor'+(kind==='conversations'?' sc-chat':'')}><div className="sc-title">{kind==='conversations'?<><div className="sc-chat-who"><Picture url={r.thumb}/><div><h2>{r.buyer||r.title||'Conversation'}</h2><p>{[r.buyer&&r.title,r.price!=null&&formatMoney(r.price),r.login&&'Compte '+r.login].filter(Boolean).join(' · ')}</p></div></div><button className="sc-back" onClick={close}>Tous les messages</button></>:<><h2>{r.title||r.login||r.type_label||'Détail'}</h2><button onClick={close}>Fermer</button></>}</div>
 <Notice text={err}/>{note&&<p role="status" className="sc-success">{note}</p>}
 {kind==='items'&&<><p>{row.resolved_sku||r.sku||'SKU à renseigner'} · {formatMoney(r.price)} · {r.sold?'Vendue':r.status==='active'?'En ligne':'Inactive'}</p>{row.item_id&&<p>Pièce associée · {row.size} · {row.emplacement||'Emplacement à renseigner'}</p>}{(row.catalog_url||row.supplier_url||row.source_url)&&/^https?:\/\//.test(row.catalog_url||row.supplier_url||row.source_url)&&<a href={row.catalog_url||row.supplier_url||row.source_url} rel="noreferrer" target="_blank">Ouvrir la fiche fournisseur ↗</a>}{row.item_id&&<button disabled={busy} onClick={()=>run(async()=>{await act('link',{account,id,item:null,previous:row.item_id});reload();close()})}>Dissocier la pièce</button>}<StockPicker row={row} suggestions={candidates} done={()=>{reload();close()}}/></>}
 {r.archive&&<div><p>Vente archivée · {formatDate(r.date)}</p><p>{r.account} · {r.status_fr}</p><p>Coût payé · {formatMoney(r.actual_cost)}</p><p>{r.location} {r.notes}</p></div>}
 {kind==='orders'&&detail&&<><p>{detail.account} · {detail.status_fr||detail.state} · {formatMoney(detail.subtotal,detail.currency)} </p><p>Échéance d’envoi · {formatDate(detail.deadline)}</p>{detail.items.map(i=>{const mine=focusLine!=null&&String(i.id)===focusLine;return <div key={i.id} className="sc-line" ref={mine?focus:undefined} style={mine?{outline:'2px solid #2563eb',outlineOffset:2}:undefined}><Picture url={i.thumbnail}/><div><b>{i.title}</b><small>{i.sku||'SKU à renseigner'} · {i.size||'Taille à vérifier'} · {i.location||'Emplacement à vérifier'}</small><small>{i.actual_cost!=null?'Coût payé '+formatMoney(i.actual_cost):'Coût payé à renseigner'}{i.actual_cost!=null&&i.selling_price!=null?' · Marge après frais renseignés '+formatMoney(i.selling_price-i.actual_cost-(i.fees||0)-(i.refund||0)):''}</small>{i.notes&&<small>{i.notes}</small>}{admin&&i.id&&<details open={mine||undefined}><summary>{i.sku?'Modifier le SKU':'Renseigner le SKU'}</summary><form onSubmit={e=>{e.preventDefault();const sku=new FormData(e.currentTarget).get('sku')?.trim();if(!sku)return;run(async()=>{const result=await act('sku-link',{kind:'sale',account:detail.account||account,id:detail.id||id,line:i.id,sku});if(back){window.location.hash=back+'&maj=sku';return}setDetail(current=>({...current,items:current.items.map(row=>row.id===i.id?{...row,sku:result.sku}:row)}));setNote(result.cachePending?'SKU confirmé sur Scalency. Stock Vinted se mettra à jour au prochain passage.':'SKU confirmé sur Scalency.');reload()})}}><label>SKU de cet article<input name="sku" defaultValue={i.sku||''} maxLength={200} required/></label><button disabled={busy}>Enregistrer sur Scalency</button></form></details>}{admin&&<details><summary>Modifier le coût et les notes</summary><form onSubmit={e=>{e.preventDefault();const values=new FormData(e.currentTarget);run(async()=>{await act('cost',{id,account,line:i.id,cost:values.get('cost'),fees:values.get('fees'),refund:values.get('refund'),confirmed:values.has('confirmed'),notes:values.get('notes')});setDetail(await query('order',{id,account}));setNote('Détails enregistrés.')})}}><label>Coût payé (€)<input name="cost" type="number" min="0" step=".01" defaultValue={i.actual_cost??''}/></label><label>Frais (€)<input name="fees" type="number" min="0" step=".01" defaultValue={i.fees??''}/></label><label>Remboursement (€)<input name="refund" type="number" min="0" step=".01" defaultValue={i.refund??''}/></label><label><input name="confirmed" type="checkbox" defaultChecked={!!i.confirmed}/> Montants vérifiés</label><label>Notes<input name="notes" maxLength={2000} defaultValue={i.notes||''}/></label><button disabled={busy}>Enregistrer</button></form></details>}{closedLine(i)?<small>Annulée · ne pas mettre dans le colis</small>:<label><input type="checkbox" disabled={isPacked} checked={!!checks[i.id]||isPacked} onChange={e=>setChecks({...checks,[i.id]:e.target.checked})}/> Pièce vérifiée</label>}</div></div>})}<div className="sc-tools"><button className="sc-primary" disabled={busy||!!orderClosure(detail)||!detail.has_label} onClick={()=>setPrinting([parcel()])}>{detail.has_label?isPacked?'Réimprimer le bordereau':'Imprimer le bordereau':'Bordereau pas encore disponible'}</button><button disabled={busy||!!orderClosure(detail)||isPacked||!detail.items.length||!detail.items.every(i=>closedLine(i)||checks[i.id])} onClick={()=>run(()=>markSale([parcel()],true))}>{isPacked?'Colis emballé':'Marquer emballé'}</button>{isPacked&&!detail.packed_at&&<button disabled={busy} onClick={()=>run(()=>markSale([parcel()],false))}>Remettre à emballer</button>}</div>
 {printing&&<Suspense fallback={<p role="status">Ouverture des bordereaux…</p>}><PackingLabels rows={printing} mark={markSale} onClose={()=>setPrinting(null)}/></Suspense>}</>}
 {kind==='conversations'&&!detail&&!err&&<p role="status">Ouverture de la conversation…</p>}
 {kind==='conversations'&&detail&&<><div className="sc-thread" ref={el=>{if(el&&!focused.current){focused.current=true;el.scrollTop=el.scrollHeight}}}>{(detail.messages||[]).map((m,i)=><p key={i} className={m.who==='buyer'?undefined:'me'}><b>{m.who==='buyer'?'Acheteur':'Compte vendeur'}</b> {m.text}<small>{formatDate(m.at)}</small></p>)}</div><textarea aria-label="Réponse" rows={3} maxLength={2000} placeholder="Ta réponse à l’acheteur" value={text} onChange={e=>setText(e.target.value)}/><div className="sc-tools sc-reply"><button className="sc-primary" disabled={busy||!text.trim()||!!r.sold} onClick={()=>run(async()=>{await act('reply',{id,account,text,request:request.current});request.current=crypto.randomUUID();setText('');setNote('Réponse mise en file dans Scalency.')})}>Envoyer la réponse</button><input aria-label="Montant de l’offre" type="number" placeholder="Offre en €" value={price} onChange={e=>setPrice(e.target.value)}/><button disabled={busy||!(Number(price)>0)||!!r.sold} onClick={()=>run(async()=>{await act('offer',{id,account,price,request:request.current});request.current=crypto.randomUUID();setPrice('');setNote('Offre mise en file dans Scalency.')})}>Faire l’offre</button></div></>}
 {kind==='jobs'&&<><p>{r.type_label} · {r.status_label||r.status}</p><p>{r.reason}</p><small>Dernière mise à jour · {formatDate(r.updated_at)}</small></>}
 {kind==='accounts'&&<>{!archived&&<><p><a href={'#comptes/fonds?account='+encodeURIComponent(id)}>Fond et prompts de {r.login}</a></p>{r.linked&&<ScalencyQuickAccount fixed accounts={quickAccounts} account={id} onSaved={(key,changes)=>setQuickAccounts(rows=>rows.map(x=>x.id===key?{...x,...changes}:x))}/>}</>}<p>{archived?'Dernier état enregistré · ':''}{r.linked?'Profil relié':'Profil non relié'}{r.agent&&(r.agent.active?' · Bot allumé':' · Bot inactif')}</p>{r.agent?.paused_until&&<p>Pause jusqu’au {formatDate(r.agent.paused_until)}</p>}{(r.agent?.profiles||[]).map((p,i)=><p key={i}>{p.name} · {p.online?'En ligne':'Hors ligne'}</p>)}{!archived&&<a href="https://app.scalencyai.com/" rel="noreferrer" target="_blank">Ouvrir les réglages dans Scalency ↗</a>}</>}
 <ScalencyRelations entity={r.archive?'archive':kind} id={id} account={account} revision={detail?1:0} onCandidates={setCandidates}/>
 </article>
}
export default function ScalencyWorkspace({kind,admin,params={}}){
 const stockWorkflow=params.draft||params.piece||params.product||params.nouvelle==='1'||(params.sku&&params.section!=='sku')||['unlinked','withdraw'].includes(params.filter)
 if(kind==='items'&&!params.id&&!stockWorkflow)return <Wardrobe params={params} admin={admin}/>
 if(kind==='orders'&&!params.id&&params.filter!=='archive')return <SalesDesk params={params}/>
 if(kind==='drafts'&&admin)return <ScalencyBatchStudio params={params}/>
 if(kind==='jobs'&&admin&&!params.id&&!params.filter&&params.section!=='actions')return <PublicationTracker params={params}/>
 return <WorkspaceList kind={kind} admin={admin} params={params}/>
}
function WorkspaceList({kind,admin,params}){
 const [search,setSearch]=useState(''),[filter,setFilter]=useState(params.filter||''),[page,setPage]=useState(0),[rev,setRev]=useState(0),[busy,setBusy]=useState(false),[err,setErr]=useState(''),[selection,setSelected]=useState(null),[editor,setEditor]=useState(params.draft||(params.sku||params.piece||params.product||params.nouvelle==='1'?'new':null))
 const panel=useBackCloses(!!editor,()=>{setEditor(null);reload()})
 function openEditor(id){setEditor(id);panel.opened()}
 function closeEditor(){setEditor(null);reload();panel.closed()}
 const snapshotKey=JSON.stringify([kind,admin,search,filter,page,params.account,params.id])
 const [stored,setData]=useCachedState(query,snapshotKey,null)
 const latest=useRef(stored)
 latest.current=stored
 const archived=kind==='accounts'&&params.filter==='history'
 const currentAccounts=kind==='accounts'&&!archived
 const health=useAccountHealth(admin&&(currentAccounts||kind==='home'))
 const eligible=health.error?[]:health.report?.accounts.filter(isPublicationProfile)||[]
 const selectedProfile=currentAccounts&&eligible.find(a=>a.id===(selection?.remote_id||params.id))
 const selected=currentAccounts?(selectedProfile?{...selection,remote_id:selectedProfile.id,payload:{...selection?.payload,id:selectedProfile.id,login:selectedProfile.login,linked:true}}:null):selection
 let data=stored
 if(currentAccounts){
   data=null
   if(health.report&&!health.error){
     const snapshots=new Map((stored?.rows||[]).map(row=>[String(row.remote_id),row]))
     const term=search.trim().toLocaleLowerCase('fr')
     const matching=eligible.filter(a=>a.login.toLocaleLowerCase('fr').includes(term)).sort((a,b)=>a.login.localeCompare(b.login,'fr'))
     const pageSize=36,rows=matching.slice(page*pageSize,(page+1)*pageSize).map(a=>{
       const snapshot=snapshots.get(a.id)
       return {...snapshot,remote_id:a.id,account:snapshot?.account||'',payload:{...snapshot?.payload,id:a.id,login:a.login,linked:true}}
     })
     data={rows,total:matching.length,pageSize,sync:{updated_at:health.report.checkedAt,complete:true}}
   }
 }
 const opened=useRef(false),syncing=useRef(false)
 // Ouverte depuis le panier SHEIN : « Fermer » et l’enregistrement du SKU ramènent au même jour et au même article.
 const back=kind==='orders'&&params.depuis==='panier'?'ventes/panier?'+new URLSearchParams(Object.entries({jour:params.jour,seul:params.seul,article:params.article}).filter(([,v])=>v)):null
 const reload=()=>setRev(n=>n+1)
 const lastDirectoryPage=currentAccounts&&data?Math.max(0,Math.ceil(data.total/data.pageSize)-1):null
 useEffect(()=>{if(lastDirectoryPage!=null&&page>lastDirectoryPage)setPage(lastDirectoryPage)},[lastDirectoryPage,page])
 useEffect(()=>{let live=true;const timer=setTimeout(()=>{query(kind,{search,filter,page,...(params.account?{account:params.account}:{}),...(params.id&&kind!=='home'?{focus:params.id}:{})}).then(r=>{if(!live)return;setData(r);if(params.id&&!opened.current){let found=r.rows?.find(x=>x.remote_id===params.id);if(found){setSelected(found);opened.current=true}}}).catch(e=>live&&setErr(e.message))},search?200:0);return()=>{live=false;clearTimeout(timer)}},[kind,filter,page,search,rev,params.id,params.account])
 async function sync(older=false,force=true){
   if(syncing.current)return
   const kinds=kind==='home'?['accounts','orders','items','jobs']:kind==='drafts'?['accounts']:[kind]
   const pending=kinds.filter(k=>{
     if(!admin&&!['items','orders'].includes(k))return false
     const stamp=kind==='home'?latest.current?.groups?.[k]?.sync:latest.current?.sync
     const age=Date.now()-Date.parse(stamp?.updated_at)
     return force||older||!(age>=0&&age<60000)
   })
   if(!pending.length)return
   syncing.current=true;setBusy(true);setErr('')
   try{
     let changed=false
     for(const k of pending){
       const result=await act('sync',{kind:k,older,force})
       if(!result?.skipped)changed=true
     }
     if(changed||force)reload()
     if(force&&admin&&(currentAccounts||kind==='home'))health.refresh()
   }catch(e){setErr(e.message)}finally{syncing.current=false;setBusy(false)}
 }
 const hasSnapshot=!!stored
 useEffect(()=>{
   if(!hasSnapshot)return
   sync(false,false)
   const timer=setInterval(()=>{if(document.visibilityState==='visible')sync(false,false)},120000);return()=>clearInterval(timer)
 },[kind,admin,hasSnapshot])
 const byAccount=new Map(health.report?.accounts.map(a=>[a.id,a.block]))
 const rowLabel=(r)=>kind==='orders'?[r.status_fr||r.state,r.account,formatDate(r.deadline)]:kind==='items'?[r.sku||'Sans SKU',r.sold?'Vendue':r.status==='active'?'En ligne':'Inactive',formatMoney(r.price)]:kind==='jobs'?[r.type_label,r.status_label||r.status,formatDate(r.not_before)]:kind==='accounts'?[byAccount.get(String(r.id))?.label,r.linked?'Relié':'Non relié',r.agent&&(r.agent.active?'Bot allumé':'Bot inactif')]:kind==='conversations'?[r.login,r.preview]:[r.fields?.sku||'Sans SKU',formatDate(r.updated_at)]
 function closeDetails(){if(back)window.location.hash=back;else if(params.id&&kind==='accounts')window.location.hash=archived?'comptes/scalency?filter=history':'comptes/scalency';else if(params.id)go(kind,params.filter?{filter:params.filter}:{});else setSelected(null)}
 const stamp=kind==='home'?data?.groups.orders?.sync?.updated_at:null
 const subtitle=kind==='home'?dayTitle(parisDay())+(stamp?', ventes relevées le '+formatDate(stamp):''):kind==='conversations'?'Choisis une conversation, puis réponds à l’acheteur':''
 const split=kind==='conversations'
 const details=selected&&<Details key={kind+selected.account+selected.remote_id} admin={admin} archived={archived} kind={kind} row={selected} focusLine={kind==='orders'?params.ligne??null:null} back={back} close={closeDetails} reload={reload}/>
 return <main className={'sc-work'+(split&&selected?' sc-chat-open':'')}><header className="sc-head"><div><h1>{titles[kind]}</h1>{subtitle&&<p>{subtitle}</p>}{params.login&&<p>Compte · {params.login} <a href={'#'+destination[kind]}>Tous les comptes</a></p>}</div><div className="sc-tools">{kind==='drafts'?<button className="sc-primary" onClick={()=>openEditor('new')}>＋ Nouvelle annonce</button>:<button disabled={busy} onClick={()=>sync()}>{busy?'Synchronisation…':'Actualiser'}</button>}</div></header>
 {kind==='accounts'&&admin&&<nav className="sc-tools sc-pages" aria-label="Annuaire Scalency"><a href="#comptes/scalency" aria-current={archived?undefined:'page'}>Comptes de l’atelier</a><a href="#comptes/scalency?filter=history" aria-current={archived?'page':undefined}>Historique des profils synchronisés</a></nav>}
 {currentAccounts&&admin&&<AccountHealthNotice health={{...health,report:health.report&&{...health.report,accounts:eligible}}} id={selected?.remote_id} overview showOtherBans={false}/>}
  {currentAccounts&&admin&&!selected&&<CadenceOverview health={health}/>}
 <Notice text={err}/>{currentAccounts&&admin&&<ScalencyLinkNotice/>}
 {currentAccounts&&params.id&&health.report&&!health.error&&!eligible.some(a=>a.id===params.id)&&<p>Ce compte ne figure plus dans l’atelier. <a href={'#comptes/scalency?filter=history&id='+encodeURIComponent(params.id)}>Consulter sa fiche historique</a></p>}
 {admin&&['items','orders'].includes(kind)&&<p className="sc-pages"><a href="#dressing/sku">Suivi par SKU</a></p>}
 {kind==='drafts'&&<p className="sc-pages"><a href="#publication">Suivre mes publications</a></p>}
 {kind==='jobs'&&<p className="sc-pages"><a href="#publication">Voir le suivi des publications</a></p>}
 {editor?<ScalencyDraft id={editor==='new'?null:editor} sku={params.sku} piece={params.piece} product={params.product} onClose={closeEditor} onQueued={result=>go('jobs',result?.job?.id?{job:String(result.job.id)}:{})}/>:selected&&!split?details:kind==='home'?(data?<Home data={data} admin={admin} health={health}/>:<p>Chargement du tableau de bord…</p>):<div className={split?'sc-split'+(selected?' open':''):undefined}><div className={split?'sc-list':undefined}>
 <div className="sc-toolbar">{kind!=='drafts'&&filter!=='archive'&&<input aria-label="Rechercher" placeholder={kind==='accounts'?'Rechercher un compte':'Rechercher un titre'} value={search} onChange={e=>{setSearch(e.target.value);setPage(0)}}/>}{split?<div className="sc-chips" role="group" aria-label="Filtrer les messages">{[['','Tous'],['unread','Non lus']].map(([k,l])=><button type="button" key={k} aria-pressed={filter===k} onClick={()=>{setFilter(k);setPage(0)}}>{l}</button>)}</div>:filters[kind]&&<select aria-label="Filtrer la liste" value={filter} onChange={e=>{setFilter(e.target.value);setPage(0)}}><option value="">Tout afficher</option>{filters[kind].map(([k,l])=><option key={k} value={k}>{l}</option>)}</select>}{data&&<span>{data.total} résultat{data.total!==1?'s':''}</span>}</div>
 <section className="sc-panel">{!data?<p>{currentAccounts&&health.error?'Annuaire Scalency indisponible.':'Chargement…'}</p>:!data.rows.length?<p>Aucun résultat pour cette sélection.</p>:data.rows.map(row=>{const r=row.payload||row;return <button className="sc-row" aria-current={split&&selected&&selected.remote_id===row.remote_id&&selected.account===row.account?'true':undefined} key={kind==='drafts'?r.id:row.account+':'+row.remote_id} onClick={()=>kind==='drafts'?openEditor(r.id):setSelected(row)}><Picture url={row.photo||r.photo_url||r.thumb||r.items?.[0]?.thumbnail}/><span><b>{(split&&r.buyer)||r.title||r.login||r.fields?.title||r.type_label||'Brouillon sans titre'}</b><small>{[...rowLabel(r),...(kind==='items'&&row.emplacement?[row.emplacement]:[])].filter(Boolean).join(' · ')}</small></span>{split&&r.unread?<span className="sc-unread">Non lu</span>:<span className="sc-open" aria-hidden="true">↗</span>}</button>})}</section>
 {data&&<div className="sc-tools sc-pages"><button disabled={!page} onClick={()=>setPage(page-1)}>Précédent</button><span>{page+1} / {Math.max(1,Math.ceil(data.total/data.pageSize))}</span><button disabled={(page+1)*data.pageSize>=data.total} onClick={()=>setPage(page+1)}>Suivant</button>{data.sync&&!data.sync.complete&&<button disabled={busy} onClick={()=>sync(true)}>Importer les suivants</button>}{data.sync?.updated_at&&<small>Synchronisé le {formatDate(data.sync.updated_at)}</small>}</div>}</div>
 {split&&(details||<section className="sc-panel sc-chat-empty"><p>Choisis une conversation dans la liste.</p></section>)}</div>}
 </main>
}
