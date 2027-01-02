import {useEffect,useRef,useState} from 'react'
import MoreMenu from './MoreMenu'
import {ShopCover} from './ShopControls'
import {closedLine} from '../lib/scalencyOrderStatus'
import {arrivalInfo,deadlineInfo,dressMissing,dueText,packStage,placeOf,stalledSale} from '../lib/packing'
import {calendar,price} from '../lib/shopView'
import {saleDateLabel} from '../lib/salesOrder'
import {saleCartNotes} from '../lib/sheinCart'
import {dropLink} from '../lib/realArticles'
import {copyText} from '../lib/copyText'

function saleDate({date,estimated}){
  if(!Number.isFinite(Date.parse(date)))return 'Date inconnue'
  if(estimated)return 'Vendue vers le '+calendar(date)
  return 'Vendue le '+(/[T ]\d{2}:\d{2}/.test(date)?saleDateLabel(date):calendar(date))
}
// Refonte épurée (31/12/2026) : grande photo, un seul bouton par ligne (la prochaine chose à faire), le reste dans « ⋯ ».
// La date limite est écrite telle quelle, jamais « en retard ».
// `main` : la vente la plus urgente porte le bouton vert plein. `choosing` : les cases à cocher sont affichées.
export default function PackingRow({row:r,lines,arrivals,checked,busy,main,racks,choosing=false,onToggle,onPhoto,onPrint,onMark,cart,cartBusy,onCart}){
  const [note,setNote]=useState(''),timer=useRef(null)
  useEffect(()=>()=>clearTimeout(timer.current),[])
  const copy=async sku=>{
    clearTimeout(timer.current)
    try{await copyText(String(sku));setNote('SKU copié')}catch{setNote('Copie impossible : SKU '+sku)}
    timer.current=setTimeout(()=>setNote(''),3500)
  }
  const unread=r.unread>0?'Lot incomplet : '+r.unread+' article'+(r.unread>1?'s':'')+' pas encore lu'+(r.unread>1?'s':'')+' par Scalency. Vérifie la vente sur Vinted avant de fermer le colis.':''
  const stage=packStage(r,r.isPacked),deadline=deadlineInfo(r.deadline),arrival=arrivalInfo(r,arrivals)
  // Payée depuis plus d'une semaine, ni bordereau ni date limite : Vinted ne l'a pas fait avancer.
  const stalled=stage==='waiting'?stalledSale(r):null
  // Panier SHEIN : la robe y est-elle ? « Achat SHEIN non retrouvé » serait faux à côté de « Dans ton panier ».
  const live=lines.filter(line=>!closedLine(line)),notes=saleCartNotes(r,live,cart,arrivals)
  const open='#ventes?'+new URLSearchParams({id:r.id,account:r.accountId||r.account})
  // Le bouton de la ligne : l'action du panier SHEIN si la robe en attend une, sinon le bordereau.
  const acts=onCart?notes.filter(n=>n.action):[],first=acts[0],canPrint=stage!=='waiting'&&r.hasLabel,print=stage==='packed'||r.printed?'Réimprimer':'Imprimer'
  const shops=[...new Map(live.map(line=>dropLink(line.dropUrl)).filter(Boolean).map(shop=>[shop.url,shop])).values()]
  // Article repris d'un concurrent, pas encore commandé : la prochaine chose à faire est de l'acheter dans sa boutique.
  const order=!first&&arrival?.state==='unknown'?shops[0]:null
  return <li className={'pack-row'+(checked?' picked':'')+(choosing?' choosing':'')}>
    {choosing&&<label className="pack-tick"><input type="checkbox" checked={checked} aria-label={'Sélectionner la commande '+r.id} onChange={onToggle}/></label>}
    <div className="pack-lines">{lines.map((line,i)=>{
      const closed=closedLine(line),place=placeOf(r,line,arrivals)
      return <div className={'pack-line'+(closed?' closed':'')} key={line.id||i}>
        {racks&&(place?<b className="pack-rack"><span className="sr-only">Emplacement </span>{place}</b>:<span className="pack-rack none" title="Rayon inconnu" aria-label="Rayon inconnu">–</span>)}
        <button type="button" className="pack-photo" disabled={!line.photo} aria-label={'Agrandir la photo de '+(line.title||'l’article')} onClick={()=>onPhoto(line)}><ShopCover src={line.photo} title={line.title} card/></button>
        <div><a href={open}>{line.title||r.title||'Commande'}</a>
          {closed?<p className="pack-bad">Annulée · ne pas mettre dans le colis</p>:<p className="pack-facts">
            {line.size?<b>Taille {line.size}</b>:<span>Taille inconnue</span>}{line.quantity>1&&<b>× {line.quantity}</b>}{line.quantity===null&&<span>Quantité à vérifier</span>}</p>}
          <small>{line.sku?'SKU '+line.sku:'SKU à identifier'}</small>
          {(line.adUrl||line.rivalUrl)&&<p className="pack-ads">{line.adUrl&&<a href={line.adUrl} target="_blank" rel="noreferrer">Mon annonce ↗</a>}{line.rivalUrl&&<a href={line.rivalUrl} target="_blank" rel="noreferrer">Annonce du concurrent ↗</a>}</p>}</div></div>})}{unread&&<p className="pack-bad">{unread}</p>}</div>
    <div className="pack-sale"><b>{r.account}</b><small>{saleDate(r)}</small><small>{[r.carrier,price(r.amount,r.currency)].filter(Boolean).join(' · ')}</small></div>
    <div className="pack-state">
      {arrival&&(stage!=='packed'||dressMissing(r,arrivals))&&!(arrival.state==='unknown'&&notes.length>0)&&<span className={'pack-badge '+arrival.state}>{arrival.label}</span>}
      {notes.map(n=><span className={'pack-badge '+({on:'arrived',wait:'unknown'}[n.tone]||'')} key={n.brief} title={n.hint||undefined}>{n.brief}</span>)}
      <span className={'pack-due'+(stalled||deadline.soon?' soon':deadline.tone==='none'?' none':'')}>{stalled?'À vérifier sur Vinted':dueText(r.deadline)}</span>
      <small>{stalled?'Payée il y a '+stalled.days+' jours, toujours sans bordereau ni date limite':stage==='waiting'?(r.label||'Vente en cours')+' · bordereau pas encore disponible':r.printed?'Bordereau déjà imprimé':''}</small>
      {(busy||note)&&<small role="status">{busy?'Enregistrement…':note}</small>}</div>
    <div className="pack-actions">
      {first?<button type="button" className="shop-button" disabled={cartBusy} onClick={()=>onCart(first.ids,first.action)}>{first.label}</button>
        :order?<a className="shop-button" href={order.url} target="_blank" rel="noreferrer">Commander sur {order.name} ↗</a>
        :canPrint&&<button type="button" className={main?'shop-primary':'shop-button'} disabled={busy} onClick={onPrint}>{print}</button>}
      <MoreMenu label={'Autres actions pour la commande '+r.id}>
        {(first||order)&&canPrint&&<button type="button" disabled={busy} onClick={onPrint}>{print} le bordereau</button>}
        {acts.slice(1).map(n=><button type="button" key={n.brief} disabled={cartBusy} onClick={()=>onCart(n.ids,n.action)}>{n.label}</button>)}
        {stage==='pack'&&<button type="button" disabled={busy} onClick={()=>onMark(true)}>Marquer emballée</button>}
        {stage==='packed'&&!r.packed&&<button type="button" disabled={busy} onClick={()=>onMark(false)}>Remettre à emballer</button>}
        <a href={open}>Ouvrir la vente</a>
        {live.filter(line=>line.sku).map((line,i)=><button type="button" key={line.id||i} onClick={()=>copy(line.sku)}>Copier le SKU{live.length>1?' · '+(line.title||line.sku):''}</button>)}
        {shops.filter(shop=>shop!==order).map(shop=><a key={shop.url} href={shop.url} target="_blank" rel="noreferrer">Voir sur {shop.name} ↗</a>)}
      </MoreMenu>
    </div>
  </li>
}
