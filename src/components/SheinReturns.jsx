import {useCallback,useEffect,useRef,useState} from 'react'
import {logisticsRequest} from '../lib/logisticsRequest'
import {orderPage} from '../lib/parcelLogistics'
import {returnGroups} from '../lib/sheinReturns'
import {LotBuilder,ReturnLots} from './ReturnLots'
import SmallPhoto from './SmallPhoto'
import './SheinReturns.css'

const day=value=>value?value.split('-').reverse().join('/'):''
const euro=value=>value==null?'Prix à vérifier':value.toLocaleString('fr-FR',{style:'currency',currency:'EUR'})
const total=rows=>rows.reduce((sum,r)=>sum+(r.expected||0),0)
const plural=(n,word)=>n+' '+word+(n>1?'s':'')
function remaining(r){
  if(r.expired)return {tone:'late',label:'Délai de retour expiré'}
  if(r.refused)return {tone:'neutral',label:'Retour impossible sur SHEIN'}
  if(r.daysLeft==null)return {tone:'late',label:'Délai inconnu : vérifie sur SHEIN'}
  const about=r.certainty==='estimated'?'environ ':''
  if(r.daysLeft<0)return {tone:'late',label:'Délai dépassé depuis le '+day(r.deadline)}
  if(r.daysLeft===0)return {tone:'late',label:'Dernier jour aujourd’hui'}
  return {tone:r.daysLeft<=3?'late':r.daysLeft<=7?'soon':'fine',label:'Reste '+about+plural(r.daysLeft,'jour')+' · jusqu’au '+day(r.deadline)}
}
function Article({row,busy,onChoice,noSales}){
  const left=remaining(row),open=['decide','sold','toReturn','closed'].includes(row.group)
  return <article className="sr-card">
    {row.photo?<SmallPhoto className="sr-photo" src={row.photo} alt="" loading="lazy" referrerPolicy="no-referrer"/>:<div className="sr-photo" aria-hidden="true"/>}
    <div className="sr-body">
      <h3><a href={row.url} target="_blank" rel="noopener noreferrer">{row.title||row.sku}</a></h3>
      <p className="sr-facts">{[row.color,row.size,row.quantity>1?row.quantity+' exemplaires':'',euro(row.expected)].filter(Boolean).join(' · ')}</p>
      {open&&<p><span className={'sr-left '+left.tone}>{left.label}</span></p>}
      {row.group==='returning'&&<p><span className={'sr-left '+(row.late?'late':'soon')}>{row.late?'Remboursement en retard':'Remboursement attendu'}</span> {row.since&&'Retour vu le '+day(row.since)}</p>}
      {row.group==='refunded'&&<p><span className="sr-left fine">Remboursé</span> {row.refundedOn&&'vu le '+day(row.refundedOn)}</p>}
      <p className="sr-facts">{row.linked>=row.quantity?'Vendu':row.linked?plural(row.linked,'exemplaire')+' vendu'+(row.linked>1?'s':'')+' sur '+row.quantity:noSales?'Ventes illisibles pour l’instant':'Aucune vente associée'}{row.delivered&&' · reçu le '+day(row.delivered)}{row.partial&&' · une partie est déjà en retour ou remboursée'}</p>
      {row.sales?.map(s=><p key={s.sale+s.sale_line} className="sr-facts">Vente de {s.login} du {day(s.date)}{s.size?' · '+s.size:''}{s.label?' · '+s.label:''}{s.before?' · article acheté avant cette vente':''}</p>)}
      {open&&row.maybe?.length>0&&<p className="sr-warn">Même SKU vendu par {[...new Set(row.maybe.map(s=>s.login))].join(', ')}, mais la taille est inconnue : vérifie avant de retourner.</p>}
      {open&&row.certainty==='estimated'&&<p className="sr-facts">Délai supposé de 30 jours : SHEIN ne l’a pas encore affiché. Certains articles n’ont que 14 jours.</p>}
      {row.terms&&<p className="sr-facts">SHEIN : {row.terms}</p>}
      <div className="sr-actions">
        {open&&row.choice!=='return'&&!row.refused&&<button type="button" disabled={busy} onClick={()=>onChoice(row,'return')}>Retourner</button>}
        {open&&row.choice!=='keep'&&row.group!=='closed'&&<button type="button" disabled={busy} onClick={()=>onChoice(row,'keep')}>Garder</button>}
        {open&&row.choice&&<button type="button" className="sr-link" disabled={busy} onClick={()=>onChoice(row,null)}>Annuler mon choix</button>}
        <a href={orderPage(row.ref)} target="_blank" rel="noopener noreferrer">Voir la commande</a>
      </div>
    </div>
  </article>
}
function Group({title,hint,rows,folded,top,...props}){
  if(!rows.length)return null
  const list=<div className="sr-list">{rows.map(r=><Article key={r.id} row={r} {...props}/>)}</div>
  return folded?<details className="sr-group"><summary>{title} · {rows.length}</summary>{hint&&<p className="sr-facts">{hint}</p>}{list}</details>
    :<section className="sr-group"><h2>{title} · {rows.length}</h2>{hint&&<p className="sr-facts">{hint}</p>}{top}{list}</section>
}
export default function SheinReturns({request=logisticsRequest}){
  const [data,setData]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false)
  const serial=useRef(0),writing=useRef(false)
  const load=useCallback(async()=>{
    const id=++serial.current
    try{const next=await request({view:'returns'});if(id===serial.current){setData(next);setError('')}}
    catch(e){if(id===serial.current)setError(e.message)}
  },[request])
  useEffect(()=>{
    load()
    const refresh=()=>{if(document.visibilityState==='visible'&&!writing.current)load()}
    const timer=setInterval(refresh,60000);window.addEventListener('focus',refresh)
    return()=>{serial.current++;clearInterval(timer);window.removeEventListener('focus',refresh)}
  },[load])
  async function choose(row,choice){
    if(writing.current)return
    writing.current=true;setBusy(true);setError('')
    try{await request({},{op:'return_choice',item:row.id,choice});await load()}
    catch(e){setError(e.message)}finally{writing.current=false;setBusy(false)}
  }
  async function act(body){
    if(writing.current)return null
    writing.current=true;setBusy(true);setError('')
    try{const result=await request({},body);if(body.op!=='return_lot_label')await load();return result}
    catch(e){setError(e.message);return null}finally{writing.current=false;setBusy(false)}
  }
  // L'onglet s'ouvre pendant le clic : sinon le navigateur le bloque.
  async function openLabel(lot){
    const tab=window.open('','_blank'),result=await act({op:'return_lot_label',id:lot.id})
    if(!result?.url)return tab?.close()
    if(tab){tab.opener=null;tab.location.href=result.url}else window.location.href=result.url
  }
  if(!data)return error?<p role="alert">{error} <button type="button" onClick={load}>Réessayer</button></p>:<p role="status">Chargement des retours…</p>
  const g=returnGroups(data.rows),late=g.returning.filter(r=>r.late)
  const urgent=[...g.toReturn,...g.decide].filter(r=>r.daysLeft!=null&&r.daysLeft<=7)
  const read=data.sync?.read_at,props={busy,onChoice:choose,noSales:data.sales_unavailable}
  return <div className="sr">
    {error&&<p role="alert">{error} <button type="button" onClick={load}>Réessayer</button></p>}
    {data.sync?.blocked&&<p role="alert">Le robot attend ton aide : connecte-toi à SHEIN, ou termine la vérification, dans sa fenêtre Edge.</p>}
    {data.sales_unavailable&&<p role="alert">Les ventes n’ont pas pu être lues : ne décide pas d’un retour maintenant, actualise la page.</p>}
    <p className="sr-facts">{read?'Commandes lues le '+new Date(read).toLocaleString('fr-FR',{timeZone:'Europe/Paris',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}):'Commandes pas encore lues'} · le robot repasse toutes les heures environ.</p>
    <dl className="sr-summary">
      <div className={urgent.length?'alert':''}><dt>À décider ou renvoyer sous 7 jours</dt><dd>{urgent.length}</dd></div>
      <div><dt>Remboursements attendus</dt><dd>{g.returning.length} · {euro(total(g.returning))}</dd></div>
      <div className={late.length?'alert':''}><dt>Remboursements en retard</dt><dd>{late.length}</dd></div>
    </dl>
    <ReturnLots lots={data.lots} busy={busy} onAction={(op,lot)=>act({op,id:lot.id})} onLabel={openLabel}/>
    <Group title="À renvoyer" rows={g.toReturn} {...props} top={<LotBuilder rows={g.toReturn} others={data.rows} busy={busy} onCreate={lot=>act({op:'return_lot_create',...lot})}/>}/>
    <Group title="À décider" hint={'Articles livrés sans vente associée (même SKU, même taille). Clique sur « Retourner » pour les mettre dans un lot. Les délais les plus courts sont en premier.'+(data.nameless?' '+data.nameless+' vente(s) n’ont pas de SKU : le robot ne peut pas les rapprocher.':'')} rows={g.decide} {...props}/>
    <Group title="Remboursements attendus" hint="Montants payés : compare-les au remboursement reçu. Un retard est signalé après 14 jours." rows={g.returning} {...props}/>
    <Group title="Remboursés" rows={g.refunded} folded {...props}/>
    <Group title="Vendus" rows={g.sold} folded {...props}/>
    <Group title="Gardés ou délai dépassé" rows={g.closed} folded {...props}/>
    {!data.rows.length&&<p>Aucun article livré pour l’instant.</p>}
  </div>
}
