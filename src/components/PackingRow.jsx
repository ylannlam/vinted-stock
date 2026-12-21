import CopySkuButton from './CopySkuButton'
import {ShopCover} from './ShopControls'
import {closedLine} from '../lib/scalencyOrderStatus'
import {arrivalInfo,deadlineInfo,packStage} from '../lib/packing'
import {calendar,price} from '../lib/shopView'
import {saleDateLabel} from '../lib/salesOrder'

function saleDate({date,estimated}){
  if(!Number.isFinite(Date.parse(date)))return 'Date inconnue'
  if(estimated)return 'Vendue vers le '+calendar(date)
  return 'Vendue le '+(/[T ]\d{2}:\d{2}/.test(date)?saleDateLabel(date):calendar(date))
}
export default function PackingRow({row:r,lines,arrivals,checked,busy,onToggle,onPhoto,onPrint,onMark}){
  const unread=r.unread>0?'Lot incomplet : '+r.unread+' article'+(r.unread>1?'s':'')+' pas encore lu'+(r.unread>1?'s':'')+' par Scalency. Vérifie la vente sur Vinted avant de fermer le colis.':''
  const stage=packStage(r,r.isPacked),deadline=deadlineInfo(r.deadline),arrival=arrivalInfo(r,arrivals)
  return <li className={'pack-row'+(checked?' picked':'')}>
    <label className="pack-tick"><input type="checkbox" checked={checked} aria-label={'Sélectionner la commande '+r.id} onChange={onToggle}/></label>
    <div className="pack-lines">{lines.map((line,i)=>{
      const closed=closedLine(line),place=arrivals?.get(r.id+'|'+line.id)?.location||line.location
      return <div className={'pack-line'+(closed?' closed':'')} key={line.id||i}>
        <button type="button" className="pack-photo" disabled={!line.photo} aria-label={'Agrandir la photo de '+(line.title||'l’article')} onClick={()=>onPhoto(line)}><ShopCover src={line.photo} title={line.title} small/></button>
        <div><a href={'#ventes?'+new URLSearchParams({id:r.id,account:r.accountId||r.account})}>{line.title||r.title||'Commande'}</a>
          {closed?<p className="pack-bad">Annulée · ne pas mettre dans le colis</p>:<p className="pack-facts">
            {line.size?<b>Taille {line.size}</b>:<span>Taille inconnue</span>}{line.quantity>1&&<b>× {line.quantity}</b>}{line.quantity===null&&<span>Quantité à vérifier</span>}{place&&<b>Emplacement {place}</b>}</p>}
          <small>{line.sku?'SKU '+line.sku:'SKU à identifier'} <CopySkuButton key={line.sku} sku={line.sku}/></small></div></div>})}{unread&&<p className="pack-bad">{unread}</p>}</div>
    <div className="pack-sale"><b>{r.account}</b><small>{saleDate(r)}</small><small>{[r.carrier,price(r.amount,r.currency)].filter(Boolean).join(' · ')}</small></div>
    <div className="pack-state"><span className={'pack-badge '+deadline.tone}>{deadline.label}</span>
      {arrival&&stage!=='packed'&&<span className={'pack-badge '+arrival.state}>{arrival.label}</span>}
      <small>{stage==='waiting'?(r.label||'Vente en cours')+' · bordereau pas encore disponible':r.printed?'Bordereau déjà imprimé':''}</small></div>
    <div className="pack-actions">
      {stage!=='waiting'&&r.hasLabel&&<button className={stage==='pack'?'shop-primary':'shop-button'} disabled={busy} onClick={onPrint}>{stage==='packed'||r.printed?'Réimprimer':'Imprimer'}</button>}
      {stage==='pack'&&<button className="shop-button" disabled={busy} onClick={()=>onMark(true)}>{busy?'Enregistrement…':'Marquer emballée'}</button>}
      {stage==='packed'&&!r.packed&&<button className="shop-button" disabled={busy} onClick={()=>onMark(false)}>{busy?'Enregistrement…':'Remettre à emballer'}</button>}
    </div>
  </li>
}
