import {useEffect,useRef,useState} from 'react'
import {catalogRequest} from '../lib/api'
import {inFilter,itemFor,itemLine,longDay,orderFilters,orderLabel,orderLink,ordersLine,orderTotal,parcelLine} from '../lib/temuOrders'
import './TemuOrders.css'

// Suivi des commandes passées sur Temu : ce que le robot a lu sur la page « Vos commandes » de Temu. Lecture seule.
const when=t=>new Date(t).toLocaleString('fr-FR',{timeZone:'Europe/Paris',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}).replace(',',' à')
// L'année est écrite quand ce n'est pas celle en cours (une commande peut dater de plusieurs mois).
const day=t=>new Date(t).toLocaleDateString('fr-FR',{timeZone:'Europe/Paris',day:'numeric',month:'short',...(new Date(t).getFullYear()!==new Date().getFullYear()&&{year:'numeric'})})
export default function TemuOrders(){
  const [data,setData]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[filter,setFilter]=useState('all'),asked=useRef(0)
  const load=async()=>{
    const mine=++asked.current
    try{const next=await catalogRequest('GET',undefined,'?view=temu-orders');if(mine===asked.current){setData(next);setError('')}}
    catch(e){if(mine===asked.current)setError(e.message||'Lecture des commandes Temu impossible.')}
  }
  useEffect(()=>{
    load()
    // Page visible seulement : un onglet oublié ne relit rien, et la liste est relue au retour.
    const seen=()=>{if(document.visibilityState==='visible')load()},timer=setInterval(seen,120000)
    document.addEventListener('visibilitychange',seen)
    return ()=>{clearInterval(timer);document.removeEventListener('visibilitychange',seen)}
  },[])
  const send=async body=>{
    setBusy(true)
    try{await catalogRequest('POST',{action:'temu-orders-config',...body});await load()}
    catch(e){setError(e.message||'Réglage non enregistré.')}
    finally{setBusy(false)}
  }
  if(error&&!data)return <p className="shop-alert" role="alert">{error}</p>
  if(!data)return <p role="status" className="shop-empty">Chargement des commandes Temu…</p>
  const {status,orders,counts}=data,shown=orders.filter(o=>inFilter(o,filter)),count={all:orders.length,...counts}
  return <section className="temu-orders" aria-label="Commandes Temu">
    {error&&<p className="shop-alert" role="alert">{error}</p>}
    <p className="temu-status" role="status">{ordersLine(status,when)}</p>
    <div className="temu-bar">
      <nav className="shop-views" aria-label="État des commandes">{orderFilters.map(([key,label])=><a key={key} href="#ventes/temu" onClick={e=>{e.preventDefault();setFilter(key)}} aria-current={filter===key?'page':undefined}>{label} · {count[key]||0}</a>)}</nav>
      <div className="temu-bar">
        <button type="button" className="shop-button" disabled={busy||!status.on} onClick={()=>send({now:true})}>Relire maintenant</button>
        <button type="button" className="shop-button" disabled={busy} aria-pressed={status.on} onClick={()=>send({on:!status.on})}>{status.on?'Suivi allumé':'Suivi éteint'}</button>
      </div>
    </div>
    {!shown.length&&<p className="shop-empty">{orders.length?'Aucune commande dans cet état.':status.read_at?(status.since?'Aucune commande Temu depuis le '+longDay(status.since)+'. Tes prochaines commandes s’affichent ici toutes seules.':'Aucune commande sur ton compte Temu.'):'Les commandes s’affichent ici après la première lecture du robot.'}</p>}
    {shown.map(o=>{const label=orderLabel(o.state);return <article className="temu-order" key={o.sn}>
      <div className="temu-head"><span className={'pack-badge '+label.tone}>{label.text}</span><strong>{day(o.at)}{orderTotal(o)&&' · '+orderTotal(o)}</strong><small>{o.sn}{o.status_text&&label.text.toLowerCase()!==o.status_text.toLowerCase()?' · Temu : '+o.status_text:''}</small>
        <a className="shop-link" href={orderLink(o.sn)} target="_blank" rel="noreferrer">Voir sur Temu</a></div>
      {o.items.map((i,k)=><div className="temu-item" key={i.sn||k}>
        {i.image?<img src={i.image} alt="" loading="lazy" referrerPolicy="no-referrer"/>:<span className="temu-nophoto" aria-hidden="true"/>}
        <p>{i.title||'Article Temu'}<small>{itemLine(i)}</small>{itemFor(i)&&<small className="temu-for">Pour ton annonce {itemFor(i)}</small>}</p>
      </div>)}
      {o.parcels.length>0&&<ul className="temu-parcels">{o.parcels.map(p=><li key={p.sn}>{parcelLine(p,day)}</li>)}</ul>}
    </article>})}
  </section>
}
