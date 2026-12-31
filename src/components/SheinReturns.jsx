import {useCallback,useEffect,useRef,useState} from 'react'
import {logisticsRequest} from '../lib/logisticsRequest'
import {orderPage} from '../lib/parcelLogistics'
import {returnGroups} from '../lib/sheinReturns'
import {ReturnCard,returnCards} from './ReturnLots'
import ReturnPicker,{day,dress,euro,many,remaining,shortDay} from './ReturnPicker'
import SmallPhoto from './SmallPhoto'
import './SheinReturns.css'

const total=rows=>Math.round(rows.reduce((sum,r)=>sum+(r.expected||0),0)*100)/100
const clock=at=>new Date(at).toLocaleString('fr-FR',{timeZone:'Europe/Paris',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})
const plus=(rows,one,more)=>many(rows.length,one,more)+(total(rows)?' · '+euro(total(rows)):'')
// Ligne simple : robe vendue, gardée, hors délai, ou retour dont le suivi n'est pas encore lu.
function Line({row:r,busy,actions,onChoice}){
  const left=remaining(r)
  return <li><span className="sr-line">
    {r.photo?<SmallPhoto className="sr-photo" src={r.photo} alt="" loading="lazy" referrerPolicy="no-referrer"/>:<span className="sr-photo" aria-hidden="true"/>}
    <span className="sr-name"><b>{dress(r)}</b><span>{[r.color,r.size,r.quantity>1?r.quantity+' exemplaires':'',euro(r.expected)].filter(Boolean).join(' · ')}</span>
      {r.sales?.map(s=><span key={s.sale+s.sale_line}>Vente de {s.login} du {day(s.date)}{s.label?' · '+s.label:''}</span>)}
      {r.maybe?.length>0&&<span className="sr-doubt">Peut-être vendue par {[...new Set(r.maybe.map(m=>m.login))].join(', ')} (taille inconnue)</span>}</span></span>
    {r.group==='returning'?<span className={'sr-left '+(r.late?'late':'soon')}>{r.late?'Remboursement en retard':r.since?'Retour vu le '+day(r.since):'Retour en cours'}</span>
      :r.group==='refunded'?<span className="sr-left fine">{r.refundedOn?'Remboursé, vu le '+day(r.refundedOn):'Remboursé'}</span>:<span className={'sr-left '+left.tone}>{left.label}</span>}
    <span className="sr-side"><a href={orderPage(r.ref)} target="_blank" rel="noopener noreferrer">Commande</a>
      {actions?.filter(a=>!a.when||a.when(r)).map(a=><button key={a.label} type="button" disabled={busy} onClick={()=>onChoice(r,a.choice)}>{a.label}</button>)}</span>
  </li>
}
const autoWhy={sales:'les ventes sont illisibles pour l’instant.',busy:'un autre retour est en cours ou arrêté. Règle-le d’abord.'}
// Retour automatique : ce qu'il fera, quand, et pourquoi il attend. Rien ne part si un doute existe.
export function AutoReturn({auto,rows,busy,admin,onSet}){
  if(!auto)return null
  const on=auto.state!=='off',n=auto.units,what=n?many(n,'robe')+', '+euro(auto.value):'',sends=auto.mode==='submit'
  const mine=on&&auto.ids?rows.filter(r=>auto.ids.includes(r.id)):[]
  return <section className={'sr-group sr-auto'+(auto.state==='blocked'?' alert':'')}><h2>Retour automatique · {on?'allumé':'éteint'}</h2>
    {auto.state==='off'&&<p className="sr-facts">Allumé, le robot prépare seul le retour des robes sans vente, 3 jours avant leur date limite, puis s’arrête : rien ne part sans ton oui. Jamais une robe vendue ou peut-être vendue, jamais de frais acceptés, un seul colis par jour. Tu es prévenu sur l’accueil 2 jours avant.</p>}
    {on&&<p className="sr-facts">{sends?'Il envoie sans te demander.':auto.waits?'Il enverra sans te demander après ton premier retour réussi avec le robot. D’ici là, il prépare et attend ton oui.':'Il prépare, s’arrête avant l’envoi et attend ton oui.'}</p>}
    {auto.state==='none'&&<p className="sr-facts">Aucune robe à renvoyer pour l’instant.</p>}
    {auto.state==='planned'&&<p><strong>{sends?'Prochain envoi':'Prochain retour préparé'} le {shortDay(auto.on)} : {what}.</strong> <span className="sr-facts">Date limite le {shortDay(auto.deadline)}. Clique « Garder » sur une robe pour la retirer de ce colis.</span></p>}
    {auto.state==='due'&&<p><strong>{sends?'Envoi':'Préparation'} aujourd’hui : {what}.</strong> <span className="sr-facts">Le robot s’en occupe à son prochain passage{sends?'':', puis te demande ton oui'}.</span></p>}
    {auto.state==='blocked'&&<p className="sr-warn">En attente ({what}, prévu le {shortDay(auto.on)}) : {auto.why==='nameless'?<>{many(auto.nameless,'vente')} sans SKU, une de ces robes est peut-être vendue. <a href="#ventes/panier">Compléter les SKU</a></>:autoWhy[auto.why]}</p>}
    {mine.length>0&&<ul className="sr-mini">{mine.map(r=><li key={r.id}>{r.photo&&<SmallPhoto src={r.photo} alt="" loading="lazy" referrerPolicy="no-referrer"/>}<span>{[r.color,r.size].filter(Boolean).join(' · ')}<br/>{euro(r.expected)}</span></li>)}</ul>}
    {admin&&<div className="sr-actions">
      <button type="button" className={on?undefined:'sr-main'} disabled={busy} onClick={()=>onSet({enabled:!on})}>{on?'Éteindre':'Allumer le retour automatique'}</button>
      {on&&<button type="button" disabled={busy} onClick={()=>onSet({send:!(sends||auto.waits)})}>{sends||auto.waits?'Me demander avant chaque envoi':'Envoyer sans me demander'}</button>}
      {on&&mine.length>0&&<button type="button" disabled={busy} onClick={()=>onSet({skip:auto.ids})}>Pas ce colis</button>}
      {on&&auto.skipped>0&&<button type="button" disabled={busy} onClick={()=>onSet({skip:[]})}>Reprendre {many(auto.skipped,'robe écartée','robes écartées')}</button>}
    </div>}
  </section>
}
function Folded({title,hint,rows,alert,...props}){
  if(!rows.length)return null
  return <details className={'sr-group'+(alert?' alert':'')}><summary>{title}</summary>{hint&&<p className="sr-facts">{hint}</p>}<ul className="sr-pick">{rows.map(r=><Line key={r.id} row={r} {...props}/>)}</ul></details>
}
export default function SheinReturns({request=logisticsRequest,admin=false,onCount}){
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
  // La page qui affiche cette liste montre le nombre de robes à décider dans sa case.
  useEffect(()=>{if(data&&onCount){const g=returnGroups(data.rows);onCount(g.toReturn.length+g.decide.length)}},[data,onCount])
  async function act(body){
    if(writing.current)return null
    writing.current=true;setBusy(true);setError('')
    try{const result=await request({},body);if(body.op!=='return_lot_label')await load();return result}
    catch(e){setError(e.message);return null}finally{writing.current=false;setBusy(false)}
  }
  const choose=(row,choice)=>act({op:'return_choice',item:row.id,choice})
  // L'onglet s'ouvre pendant le clic : sinon le navigateur le bloque.
  async function openLabel(lot){
    const tab=window.open('','_blank'),result=await act({op:'return_lot_label',id:lot.id})
    if(!result?.url)return tab?.close()
    if(tab){tab.opener=null;tab.location.href=result.url}else window.location.href=result.url
  }
  if(!data)return error?<p role="alert">{error} <button type="button" onClick={load}>Réessayer</button></p>:<p role="status">Chargement des retours…</p>
  const g=returnGroups(data.rows),open=[...g.toReturn,...g.decide].sort((a,b)=>(a.daysLeft??-1)-(b.daysLeft??-1)),cards=returnCards(data.lots,data.parcels)
  const told=new Set((data.parcels||[]).flatMap(p=>p.goods.map(x=>x.row).filter(Boolean)))
  const going=cards.filter(c=>!c.done),paid=cards.filter(c=>c.done),blind=g.returning.filter(r=>!told.has(r.id)),oldPaid=g.refunded.filter(r=>!told.has(r.id))
  const waiting=total([...g.returning,...data.rows.filter(r=>r.group==='lot'&&['submitted','ready','deposited'].includes(r.lot.state))]),back=paid.reduce((n,c)=>n+(c.parcel.amount??c.parcel.expected??0),0)+total(oldPaid)
  const {seen_at:seen,read_at:read}=data.sync||{},asleep=seen&&Date.now()-Date.parse(seen)>15*60000
  const card={busy,onAction:(op,lot,more)=>act({op,id:lot.id,...more}),onLabel:openLabel},line={busy,onChoice:choose}
  return <div className="sr">
    {error&&<p role="alert">{error} <button type="button" onClick={load}>Réessayer</button></p>}
    {data.sync?.blocked&&<p role="alert">Le robot attend ton aide : connecte-toi à SHEIN, ou termine la vérification, dans sa fenêtre Edge.</p>}
    {asleep&&<p role="alert">Le robot est éteint depuis le {clock(seen)} : rallume-le sur le PC portable, les retours partiront tout seuls.</p>}
    {data.sales_unavailable&&<p role="alert">Les ventes n’ont pas pu être lues : ne décide pas d’un retour maintenant, actualise la page.</p>}
    <p className="sr-facts">{read?'Commandes lues le '+clock(read):'Commandes pas encore lues'}{data.sync?.tracked_at?' · suivi des retours lu le '+clock(data.sync.tracked_at):''}</p>
    {going.length+blind.length>0&&<section className="sr-group"><h2>Retours en cours · {going.length+blind.length}{waiting?' · '+euro(waiting)+' attendus':''}</h2>
      {going.length>0&&<ul className="sr-list">{going.map(({key,...c})=><ReturnCard key={key} {...c} {...card}/>)}</ul>}
      {blind.length>0&&<ul className="sr-pick">{blind.map(r=><Line key={r.id} row={r} {...line}/>)}</ul>}</section>}
    {open.length>0?<ReturnPicker rows={open} others={data.rows} today={data.today} busy={busy} blocked={!!data.sales_unavailable} error={error}
      onKeep={r=>choose(r,'keep')} onClear={r=>choose(r,null)} onCreate={lot=>act({op:'return_lot_create',...lot})}/>
      :<section className="sr-group"><h2>À renvoyer ou à garder</h2><p>Rien à décider : chaque robe livrée est vendue, gardée ou déjà renvoyée.</p></section>}
    <AutoReturn auto={data.auto} rows={data.rows} busy={busy} admin={admin} onSet={change=>act({op:'return_auto_set',...change})}/>
    <Folded alert title={'Hors délai, pas vendues · '+plus(g.missed,'robe')} hint={'SHEIN ne les reprend plus : remets-les en vente, ou range-les si elles sont déjà parties.'+(data.nameless?' '+many(data.nameless,'vente')+' sans SKU : certaines de ces robes sont peut-être déjà vendues.':'')} rows={g.missed} {...line} actions={[{label:'Ranger',choice:'keep'}]}/>
    {paid.length+oldPaid.length>0&&<details className="sr-group"><summary>Remboursés · {paid.length+oldPaid.length}{back?' · '+euro(Math.round(back*100)/100):''}</summary>
      {paid.length>0&&<ul className="sr-list">{paid.map(({key,...c})=><ReturnCard key={key} {...c} {...card}/>)}</ul>}
      {oldPaid.length>0&&<ul className="sr-pick">{oldPaid.map(r=><Line key={r.id} row={r} {...line}/>)}</ul>}</details>}
    <Folded title={'Vendues · '+many(g.sold.length,'robe')} hint="Une robe revenue d’une cliente peut repartir chez SHEIN tant que le délai court." rows={g.sold} {...line} actions={[{label:'Renvoyer quand même',choice:'return',when:r=>!r.refused&&!(r.daysLeft<0)}]}/>
    <Folded title={'Gardées · '+many(g.kept.length,'robe')} rows={g.kept} {...line} actions={[{label:'Remettre à décider',choice:null}]}/>
    {!data.rows.length&&<p>Aucun article livré pour l’instant.</p>}
  </div>
}
