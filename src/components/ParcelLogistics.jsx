import {useCallback,useEffect,useRef,useState} from 'react'
import {logisticsRequest} from '../lib/logisticsRequest'
import {deliveryDay,orderPage,returnInfo,saleKey} from '../lib/parcelLogistics'
import {sameSize} from '../lib/dailyPurchases'
import {query} from '../lib/scalency'
import {returnGroups} from '../lib/sheinReturns'
import {useCachedState} from '../lib/useCachedState'
import {collectorBridge} from '../lib/collectorBridge'
import BatchLabelsDialog from './BatchLabelsDialog'
import MoreMenu from './MoreMenu'
import SheinReturns from './SheinReturns'
import SmallPhoto from './SmallPhoto'
import ScanButton from './ScanButton'
import {receiveBody,receivePlan} from '../lib/receiveAll'
import './ParcelLogistics.css'

const statuses={requested:'Demandé',deposited:'Déposé',refunded:'Remboursé'}
const day=value=>value?value.split('-').reverse().join('/'):''
const clean=v=>String(v||'').toLowerCase().trim()
function group(piece,today,linked){
  if(piece.return_stage==='refunded')return 'refunded'
  if(piece.return_stage)return 'returns'
  if(piece.physical.status==='envoye'||piece.physical.status==='vendu'&&linked?.shipped)return 'sent'
  if(piece.physical.status==='vendu')return 'send'
  return returnInfo(piece,today).due?'returns':'stock'
}
function Photo({article}){
  return article.photo?<SmallPhoto className="log-photo" loading="lazy" src={article.photo} alt=""/>:null
}
function Choices({choices=[],value,onChange,required=false}){
  return <label>Vente Vinted<select required={required} value={value} onChange={e=>onChange(e.target.value)}>
    <option value="">{required?'Choisir la vente':'Garder en stock'}</option>{choices.map(c=><option key={c.key} value={c.key}>
      {c.login} · commande {c.sale} · {c.size||'taille à vérifier'} · {c.color||'couleur à vérifier'}
    </option>)}</select></label>
}
function ReceiveLine({order,article,pieces,choices,associated=[],suggested=[],today,save,busy}){
  const received=pieces.filter(p=>p.supplier_line===article.id)
  const free=Array.from({length:article.quantity},(_,n)=>n+1).filter(n=>!received.some(p=>p.unit_no===n))
  const linked=choices.filter(c=>associated.some(a=>a.sale===c.sale&&a.line===c.sale_line&&(a.account===c.account||a.login===c.login)))
  const known=linked.length?linked:choices.filter(c=>suggested.some(s=>s.sale===c.sale&&s.sale_line===c.sale_line))
  const [chosen,setChosen]=useState(null),[slot,setSlot]=useState(''),[location,setLocation]=useState('')
  const [date,setDate]=useState(deliveryDay(order.parcel)),[verified,setVerified]=useState(false),[existing,setExisting]=useState('')
  const legacy=order.legacy.filter(s=>(!s.sku||clean(s.sku)===clean(article.sku))&&sameSize(s.size,article.size))
  const unit=free.includes(Number(slot))?Number(slot):free[0]
  const choice=chosen===null?(known.length===1?known[0]:null):choices.find(c=>c.key===chosen),matched=legacy.find(l=>l.id===existing)
  // Pièce existante déjà « vendu » dans Stock physique : sans sa vente elle resterait bloquée dans « À réexpédier ».
  const sold=matched?.status==='vendu'
  if(!free.length)return <div className="log-row"><Photo article={article}/><div><strong>{article.title}</strong><p>{article.sku} · {article.size} · {article.color} · {received.length} reçu(s)</p></div></div>
  async function submit(e){
    e.preventDefault()
    if(sold&&!choice)return
    const ok=await save({op:'receive',supplier_line:article.id,unit,tracking:order.parcel.tracking_number,
      delivered_on:deliveryDay(order.parcel)||date,location:location.trim()||matched?.location||'',legacy:matched?.id,
      separate:existing==='separate',verified,...(choice&&{account:choice.account,sale:choice.sale,sale_line:choice.sale_line})})
    if(ok){setLocation('');setSlot('');setChosen(null);setExisting('');setVerified(false)}
  }
  return <form className="log-card" onSubmit={submit}><div className="log-row"><Photo article={article}/><div>
    <h3>{article.title||article.sku}</h3><p>{article.sku} · {article.size||'Taille inconnue'} · {article.color||'Couleur inconnue'} · {received.length}/{article.quantity} reçu(s)</p>
  </div></div>
    {associated.map((a,n)=><p key={n}>Vente associée · {a.login||a.account} · {a.sale}{['cancelled','expired'].includes(a.status)?' · annulée':''}</p>)}
    <fieldset disabled={busy}><div className="log-fields">
    {article.quantity>1&&<label>Exemplaire<select value={unit} onChange={e=>setSlot(e.target.value)}>{free.map(n=><option key={n}>{n}</option>)}</select></label>}
    <label>Livraison du colis<input type="date" required min={order.order_date} max={today} value={deliveryDay(order.parcel)||date} readOnly={!!deliveryDay(order.parcel)} onChange={e=>setDate(e.target.value)}/></label>
    {!!legacy.length&&<label>Pièce dans Stock physique<select required value={existing} onChange={e=>setExisting(e.target.value)}>
      <option value="">Choisir la pièce</option>{legacy.map(l=><option key={l.id} value={l.id}>{l.title||l.sku||'Pièce'} · {l.location||l.id.slice(0,8)}{l.status==='vendu'?' · déjà vendue':''}</option>)}
      <option value="separate">J’ai reçu un exemplaire supplémentaire</option></select></label>}
    <label>Emplacement<input required maxLength={40} value={location||matched?.location||''} placeholder="Ex. B3" onChange={e=>setLocation(e.target.value)}/></label>
    <Choices choices={choices} value={choice?.key||''} onChange={setChosen} required={sold}/>
  </div>{sold&&<p role="status">{choices.length?'Cette pièce est déjà marquée vendue dans Stock physique : choisis la vente Vinted à laquelle elle part.':
    'Cette pièce est déjà marquée vendue dans Stock physique et aucune vente à envoyer ne lui correspond. Remets-la en stock dans Stock physique, ou choisis « J’ai reçu un exemplaire supplémentaire ».'}</p>}
  {order.parcel_count>1&&<label className="log-check"><input type="checkbox" required checked={verified} onChange={e=>setVerified(e.target.checked)}/>J’ai vérifié la référence et la variante sur le sachet de ce colis.</label>}
    <button className="log-primary" disabled={sold&&!choices.length}>Confirmer la réception</button></fieldset></form>
}
// Tout le carton en un clic : chaque robe a déjà sa place, et sa vente quand elle est connue.
export function ReceiveAll({plan,busy,onReceive}){
  const [places,setPlaces]=useState({}),[sure,setSure]=useState(false)
  const rows=plan.auto,place=r=>places[r.key]??r.location,n=rows.length,sold=rows.filter(r=>r.choice).length
  return <form className="log-card log-all" onSubmit={e=>{e.preventDefault();onReceive(rows,Object.fromEntries(rows.map(r=>[r.key,place(r)])))}}>
    <h2>Tout recevoir · {n} robe{n>1?'s':''}</h2>
    <p>{sold?sold+' déjà vendue'+(sold>1?'s':'')+' : à emballer tout de suite. ':''}{n-sold?(n-sold)+' sans vente : au stock, à la place indiquée.':''}</p>
    <ul>{rows.map(r=><li key={r.key} className="log-row"><Photo article={r.article}/>
      <div><strong>{r.article.title||r.article.sku}</strong><p>{[r.article.size,r.article.color,r.article.quantity>1&&'exemplaire '+r.unit].filter(Boolean).join(' · ')}</p>
        <p>{r.choice?'Vente de '+r.choice.login+' : à emballer':'Sans vente : au stock'}</p></div>
      <label>Place<input required maxLength={40} size={6} value={place(r)} placeholder="Ex. B3" aria-label={'Place de '+(r.article.title||r.article.sku)} onChange={e=>setPlaces({...places,[r.key]:e.target.value})}/></label></li>)}</ul>
    {plan.split&&<label className="log-check"><input type="checkbox" required checked={sure} onChange={e=>setSure(e.target.checked)}/>Commande en plusieurs colis : j’ai vérifié que ces robes sont bien dans ce carton.</label>}
    <button className="log-primary" disabled={busy}>{busy?'Réception en cours…':'Recevoir '+(n>1?'les '+n+' robes':'cette robe')}</button>
    {plan.manual.length>0&&<p>{plan.manual.length>1?plan.manual.length+' autres robes sont':'Une autre robe est'} à recevoir à la main, plus bas : {[...new Set(plan.manual.map(m=>m.reason))].join(' ; ')}.</p>}
  </form>
}
function Piece({piece:p,tab,today,choices,linked,save,busy,onLabel,focused}){
  const [chosen,setChosen]=useState(''),[terms,setTerms]=useState(false),[eligible,setEligible]=useState(''),[by,setBy]=useState(''),[pick,setPick]=useState(false)
  const info=returnInfo(p,today),article=p.article,choice=choices.find(c=>c.key===chosen)
  // Pièce « vendu » reprise à la réception sans vente : elle sort d’ici par une affectation ou par un envoi confirmé.
  const stuck=tab==='send'&&!p.sale
  const change=(op,fields={})=>save({op,id:p.stock_id,revision:p.revision,...fields})
  function editTerms(){setBy(info.estimated?'':info.deadline);setEligible(info.eligible==null?'':String(info.eligible));setTerms(true)}
  const shown=useRef(false)
  const reveal=el=>{if(el&&!shown.current){shown.current=true;el.scrollIntoView({block:'center'})}}
  const stage=p.return_stage,open=['stock','returns'].includes(tab)&&!stage,ask=open&&info.eligible!==false
  const assign=()=>change('assign',{account:choice.account,sale:choice.sale,sale_line:choice.sale_line})
  // Un seul bouton par ligne : la prochaine chose à faire. Le reste est dans « ⋯ ».
  const main=stuck?null:tab==='send'?(linked?.hasLabel?['Ouvrir le bordereau',()=>onLabel(p),true]:p.sale?['Confirmer la réexpédition',()=>change('send')]:null)
    :stage==='requested'?['J’ai déposé le colis retour',()=>change('deposited')]:stage==='deposited'?['Remboursement reçu',()=>change('refunded')]
    :ask&&info.due?['J’ai demandé le retour sur SHEIN',()=>change('requested')]:null
  const more=[
    tab==='send'&&!stuck&&linked?.hasLabel&&p.sale&&<button key="send" type="button" disabled={busy} onClick={()=>change('send')}>Confirmer la réexpédition</button>,
    open&&<a key="order" href={orderPage(article.order_ref)} target="_blank" rel="noreferrer">Ouvrir la commande et le retour SHEIN ↗</a>,
    open&&<button key="terms" type="button" disabled={busy} onClick={editTerms}>Renseigner les conditions</button>,
    open&&!!choices.length&&<button key="sale" type="button" aria-pressed={pick} onClick={()=>setPick(!pick)}>Affecter à une vente</button>,
    ask&&!info.due&&<button key="ask" type="button" disabled={busy} onClick={()=>change('requested')}>J’ai demandé le retour sur SHEIN</button>,
    stage==='requested'&&<button key="cancel" type="button" disabled={busy} onClick={()=>change('cancel_return')}>Annuler la demande de retour</button>,
  ].filter(Boolean)
  return <article className="log-card log-piece" ref={focused?reveal:undefined} style={focused?{outline:'2px solid #2563eb',outlineOffset:2}:undefined}><div className="log-line"><Photo article={article}/><div className="log-what"><h3>{article.title||article.sku}</h3>
    <p>{[article.sku,article.size,article.color,p.physical.emplacement&&'Emplacement '+p.physical.emplacement].filter(Boolean).join(' · ')}</p>
    <p>Commande SHEIN {article.order_ref} · exemplaire {p.unit_no} · livré le {day(p.delivered_on)}</p></div>
    <div className="log-state">{p.sale&&<p>{linked?.login||p.account} · vente Vinted {p.sale}</p>}
      {tab==='send'&&!stuck&&!linked?.hasLabel&&<p>Bordereau indisponible</p>}
      {stage?<p>Retour SHEIN · <strong>{statuses[stage]}</strong></p>:null}
      {open&&(info.eligible===false?<p>Article indiqué comme non retournable.</p>:<p><strong>{info.due?'Retour à traiter':'À remettre en vente jusqu’au '+day(info.actionDay)}</strong> · échéance {info.estimated?'estimée':'SHEIN'} le {day(info.deadline)}{info.eligible==null?' · éligibilité à vérifier':''}</p>)}</div>
    <div className="log-act">{main&&<button type="button" className="log-primary" disabled={!main[2]&&busy} onClick={main[1]}>{main[0]}</button>}
      {more.length>0&&<MoreMenu label={'Autres actions pour '+(article.title||article.sku)}>{more}</MoreMenu>}</div></div>
    {stuck&&<><p>Pièce marquée vendue dans Stock physique, sans vente Vinted associée. Associe-la à sa vente, ou confirme son envoi si elle est déjà partie. Si elle n’est finalement pas vendue, remets-la en stock depuis Stock physique.</p>
      <div className="log-fields">{!!choices.length&&<><Choices choices={choices} value={choice?.key||''} onChange={setChosen} required/>
        <button disabled={busy||!choice} onClick={assign}>Affecter cette pièce à la vente</button></>}
        <button disabled={busy} onClick={()=>change('send',{unlinked:true})}>Confirmer l’envoi sans vente associée</button></div></>}
    {open&&terms&&<form className="log-fields" onSubmit={async e=>{e.preventDefault();if(await change('terms',{eligible:eligible===''?null:eligible==='true',return_by:by||null}))setTerms(false)}}>
      <label>Éligibilité indiquée<select value={eligible} onChange={e=>setEligible(e.target.value)}><option value="">À vérifier</option><option value="true">Retournable</option><option value="false">Non retournable</option></select></label>
      <label>Date limite affichée par SHEIN<input type="date" min={p.delivered_on} value={by} onChange={e=>setBy(e.target.value)}/></label><button disabled={busy}>Enregistrer</button><button type="button" onClick={()=>setTerms(false)}>Fermer</button></form>}
    {open&&pick&&!!choices.length&&<div className="log-fields"><Choices choices={choices} value={choice?.key||''} onChange={setChosen}/>
      <button disabled={busy||!choice} onClick={assign}>Affecter cette pièce à la vente</button></div>}
  </article>
}

export default function ParcelLogistics({canSync=false,stock=[]}){
  const params=new URLSearchParams(window.location.hash.split('?')[1])
  const code=params.get('tracking')||''
  const initial=/^[A-Z0-9-]{6,40}$/i.test(code)?code.toUpperCase():''
  const focus=initial?'':params.get('piece')||''
  const [tracking,setTracking]=useState(initial),[search,setSearch]=useState(initial),[tab,setTab]=useState(()=>!initial&&(focus||params.get('view')==='stock')?'stock':!initial&&['receive','returns'].includes(params.get('view'))?params.get('view'):!initial?'returns':'receive')
  const [data,setData]=useCachedState(logisticsRequest,'logistics/'+search,null)
  const [error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[label,setLabel]=useState(null),[received,setReceived]=useState(null),[returns,setReturns]=useState(null)
  const serial=useRef(0),write=useRef(false),located=useRef(false)
  async function sync(){
    if(write.current)return
    write.current=true;setBusy(true);setError('');setNotice('')
    try{
      const state=await collectorBridge('status')
      if(!state?.connected)throw new Error('Connecte l’extension dans le catalogue fournisseur, puis reprends ici.')
      if(state.orders?.phase==='blocked')throw new Error('Ouvre l’onglet SHEIN pour terminer la vérification, puis reprends la synchronisation dans l’extension.')
      const next=await collectorBridge('orders_start',{mode:'full'})
      setNotice(next?.orders?.message||'Synchronisation lancée. Le suivi sera actualisé après la lecture des commandes.')
    }catch(e){setError(e.message)}finally{write.current=false;setBusy(false)}
  }
  const load=useCallback(async()=>{
    const id=++serial.current
    try{const next=await logisticsRequest(search?{tracking:search}:{},null,new AbortController().signal)
      if(id===serial.current){setData(next);setError('')}
    }catch(e){if(id===serial.current)setError(e.message)}
  },[search,setData])
  useEffect(()=>{load();const refresh=()=>{if(document.visibilityState==='visible'&&!write.current)load()}
    const timer=setInterval(refresh,60000);window.addEventListener('focus',refresh)
    return ()=>{serial.current++;clearInterval(timer);window.removeEventListener('focus',refresh)}
  },[load])
  // Ouverte sur une autre liste, la page lit une fois le nombre de retours à décider pour sa case.
  useEffect(()=>{
    if(tab==='returns'||returns!=null)return
    let on=true
    Promise.resolve().then(()=>logisticsRequest({view:'returns'})).then(d=>{if(on){const g=returnGroups(d?.rows||[]);setReturns(g.toReturn.length+g.decide.length)}}).catch(()=>{})
    return()=>{on=false}
  },[tab,returns])
  async function save(body){
    if(write.current)return false
    write.current=true;setBusy(true);setNotice('');setError('')
    try{await logisticsRequest({},body);setNotice('Enregistré pour les deux espaces.');await load();return true}
    catch(e){setError(e.message);return false}
    finally{write.current=false;setBusy(false)}
  }
  // Une demande par robe, à la suite : une robe refusée n'empêche pas les autres, et sa raison reste affichée.
  async function receiveAll(rows,places){
    if(write.current)return
    write.current=true;setBusy(true);setNotice('');setError('');setReceived(null)
    const done=[]
    try{
      for(const row of rows){
        const base={title:row.article.title||row.article.sku,size:row.article.size,sale:row.choice?.login||'',location:String(places[row.key]||'').trim()}
        try{await logisticsRequest({},receiveBody(row,places[row.key]));done.push({...base,ok:true})}
        catch(e){done.push({...base,ok:false,error:e.message})}
      }
      await load()
    }finally{write.current=false;setBusy(false);setReceived(done)}
  }
  const pieces=data?.pieces||[],taken=new Map()
  for(const p of pieces)if(p.sale){const key=saleKey(p.account,p.sale,p.sale_line);taken.set(key,(taken.get(key)||0)+1)}
  const choices=id=>(data?.choices[id]||[]).filter(c=>(taken.get(c.key)||0)<c.quantity)
  const groups={send:[],stock:[],returns:[],refunded:[],sent:[]}
  if(data)for(const p of pieces)groups[group(p,data.today,data.linked[p.stock_id])].push(p)
  // Pièce ouverte depuis le panier SHEIN : afficher la liste qui la contient.
  useEffect(()=>{const p=focus&&!located.current&&data?.pieces.find(x=>x.stock_id===focus)
    if(p){located.current=true;const g=group(p,data.today,data.linked[p.stock_id]);setTab(g==='refunded'?'returns':g)}},[data,focus])
  const plan=tab==='receive'&&data&&search?receivePlan({orders:data.orders||[],pieces,choices,associated:data.associated||{},suggested:data.suggested||{},stock,today:data.today}):null
  const got=received?.filter(r=>r.ok)||[],missed=received?.filter(r=>!r.ok)||[]
  groups.returns.sort((a,b)=>Number(!!a.return_stage)-Number(!!b.return_stage)||returnInfo(a,data.today).deadline.localeCompare(returnInfo(b,data.today).deadline))
  // Vue d'ensemble : une case par liste, avec son nombre. La case choisie affiche sa liste en dessous.
  const count=id=>id==='returns'?returns??'…':id==='receive'?'＋':data?groups[id].length:'…'
  return <main className="logistics cl-wide"><h1>Colis et retours</h1>
    <nav aria-label="Gestion des colis" className="cl-tiles log-tiles">{[['returns','Retours SHEIN à décider'],['receive','Recevoir un colis'],['send','À réexpédier'],['stock','Stock à revendre'],['sent','Réexpédiés']].filter(([id])=>['returns','receive',tab].includes(id)||groups[id]?.length).map(([id,name])=><button key={id} type="button" aria-pressed={tab===id} onClick={()=>setTab(id)}><b>{count(id)}</b><span>{name}</span></button>)}</nav>
    {error&&<p role="alert">{error} <button onClick={load}>Actualiser</button></p>}
    {notice&&<p role="status">{notice}</p>}
    {tab==='receive'&&<><form className="log-search" onSubmit={e=>{e.preventDefault();const next=tracking.trim().toUpperCase();setNotice('');setReceived(null);if(next===search)load();else{setData(null);setSearch(next)}}}>
      <ScanButton onCode={code=>{setTracking(code);setNotice('');setReceived(null);setData(null);setSearch(code)}}/>
      <label>Numéro de suivi SHEIN<input type="search" value={tracking} onChange={e=>setTracking(e.target.value)} placeholder="Saisir ou scanner le suivi du carton" required maxLength={40}/></label>
      <button className="log-primary" disabled={busy}>Rechercher le colis</button></form>
      <details className="log-connect"><summary>Connexion SHEIN</summary><p>Le robot Windows lit tes commandes et les délais de retour toutes les heures environ. L’extension reste disponible pour une lecture immédiate.</p>
      <div className="log-actions">{canSync&&<button disabled={busy} onClick={sync}>Synchroniser les commandes SHEIN</button>}<a download href="/downloads/shein-catalogue.zip?v=0.10.0">Télécharger l’extension</a><a href="#catalogue">Catalogue fournisseur</a></div></details>
      {data&&search&&!data.orders.length&&<p>Aucun colis trouvé pour {search}. Vérifie le numéro et la synchronisation de l’extension SHEIN.</p>}
      {received&&<div className="log-card" role="status">
        {got.length>0&&<><p><strong>{got.length>1?got.length+' robes reçues.':'Robe reçue.'}</strong></p>
          <ul>{got.map((r,n)=><li key={n}>{r.title}{r.size?' · '+r.size:''} : {r.sale?'à emballer pour '+r.sale+' (place '+r.location+' en attendant)':'range-la en '+r.location}</li>)}</ul>
          {got.some(r=>r.sale)&&<p className="log-actions"><a href="#ventes?etape=emballer">Emballer maintenant</a></p>}</>}
        {missed.length>0&&<><p><strong>{missed.length>1?missed.length+' robes n’ont pas pu être reçues':'Une robe n’a pas pu être reçue'} :</strong></p>
          <ul>{missed.map((r,n)=><li key={n}>{r.title}{r.size?' · '+r.size:''} : {r.error}</li>)}</ul></>}
      </div>}
      {plan?.auto.length>0&&<ReceiveAll key={search} plan={plan} busy={busy} onReceive={receiveAll}/>}
      {data?.orders.map(order=>{
        const skus=order.parcel.skus||[],articles=order.articles.filter(a=>!skus.length||skus.some(s=>clean(s)===clean(a.sku)))
        return <section key={order.ref}><h2>Commande {order.ref}</h2>
          {order.parcel_count>1&&<p>Commande en plusieurs colis. Confirme uniquement les exemplaires présents dans ce carton.</p>}
          {!articles.length&&<p>Aucune ligne d’article identifiée sur cette commande.</p>}
          {articles.map(a=><ReceiveLine key={order.parcel.tracking_number+a.id} order={order} article={a} pieces={pieces} associated={data.associated?.[a.id]||[]} suggested={data.suggested?.[a.id]||[]} choices={choices(a.id)} today={data.today} save={save} busy={busy}/>)}</section>
      })}</>}
    {!data&&!error&&tab!=='returns'&&<p role="status">Chargement…</p>}
    {tab==='returns'&&<SheinReturns admin={canSync} onCount={setReturns}/>}
    {tab==='returns'&&data&&groups.returns.length>0&&<h2>Pièces réceptionnées à retourner</h2>}
    {tab!=='receive'&&data&&(tab!=='returns'||groups.returns.length>0)&&(groups[tab].length?groups[tab].map(p=><Piece key={p.stock_id} piece={p} tab={tab} choices={choices(p.supplier_line)} linked={data.linked[p.stock_id]} today={data.today} save={save} busy={busy} onLabel={setLabel} focused={p.stock_id===focus}/>):<p>{tab==='returns'&&groups.refunded.length?'Aucun retour à traiter.':'Aucune pièce dans cette liste.'}</p>)}
    {tab==='returns'&&data&&groups.refunded.length>0&&<details><summary>Retours remboursés · {groups.refunded.length}</summary>{groups.refunded.map(p=><Piece key={p.stock_id} piece={p} tab={tab} choices={[]} linked={data.linked[p.stock_id]} today={data.today} save={save} busy={busy} onLabel={setLabel}/>)}</details>}
    {label&&<BatchLabelsDialog lines={[{id:label.sale,title:label.article.title}]} original request={async(_method,{id})=>({pdf:await (await query('label',{id})).arrayBuffer()})} onClose={()=>setLabel(null)}/>}
  </main>
}
