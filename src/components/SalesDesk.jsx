import {useEffect,useMemo,useState} from 'react'
import CopySkuButton from './CopySkuButton'
import useShopBoard from './useShopBoard'
import {PageBar,PrintArticles,SelectionBar,ShopCover,ShopFilters,ShopHeader,useShopSelection} from './ShopControls'
import BatchLabelsDialog from './BatchLabelsDialog'
import ScalencyPurchaseCart from './ScalencyPurchaseCart'
import {calendar,price,printableLabel,saleBucket,salesLabels,sortSales,textMatch} from '../lib/shopView'
import {saleDateLabel} from '../lib/salesOrder'
import {purchaseDay,shiftPurchaseDay} from '../lib/dailyPurchases'
import {salesPeriodLabel} from '../lib/shopPeriod'
import {act,query} from '../lib/scalency'
import {closedLine} from '../lib/scalencyOrderStatus'
import './ShopBoard.css'

const key=r=>JSON.stringify([r.account,r.id])
async function getLabel(method,{id,order_id}){
  // Printing a label packs the sale: it is marked « Emballée » on Scalency right away.
  if(method==='PATCH')return act('pack',{id:order_id,label:true})
  const blob=await query('label',{id})
  return {pdf:await blob.arrayBuffer()}
}
function displaySaleDate({date,estimated}){
  if(!Number.isFinite(Date.parse(date)))return '—'
  if(estimated)return 'Vers le '+calendar(date)
  return /[T ]\d{2}:\d{2}/.test(date)?saleDateLabel(date):calendar(date)
}
// Ouvrir une vente puis revenir à la liste : compte, recherche, tri, page et cases cochées sont retrouvés
// (mémoire de la page, 15 minutes). Un lien qui cible un compte repart d'une liste neuve.
const kept={at:0}
function SalesGrid({board,params,refresh}){
  const [back]=useState(()=>params.login||params.account||Date.now()-kept.at>900000?{}:{...kept})
  const accounts=useMemo(()=>[...new Set(board.sales.map(r=>r.account).filter(Boolean))].sort(),[board])
  const [account,setAccount]=useState(params.login||board.sales.find(r=>r.accountId===params.account)?.account||params.account||back.account||''),[search,setSearch]=useState(back.search||'')
  // Ventes = only what Scalency says is still to send. Cancelled, shipped or finished sales stay out of the packing list.
  const tab='dispatch',[sort,setSort]=useState(back.sort||'recent'),[page,setPage]=useState(back.page||0)
  const [labels,setLabels]=useState(null),[sheets,setSheets]=useState(null)
  // Jour de vente (heure de Paris) : retrouver d'un geste les ventes d'aujourd'hui ou d'hier.
  const today=purchaseDay(),yesterday=shiftPurchaseDay(today,-1),[day,setDay]=useState([today,yesterday].includes(back.day)?back.day:'')
  const soldOn=r=>Number.isFinite(Date.parse(r.date))?purchaseDay(r.date):''
  const selection=useShopSelection(back.keys)
  useEffect(()=>{Object.assign(kept,{at:Date.now(),account,search,sort,page,day,keys:selection.keys})},[account,search,sort,page,day,selection.keys])
  const update=setter=>value=>{setter(value);setPage(0);selection.clear()}
  // Commande sans lignes : l'annonce retrouvée (r.article) sert à l'affichage et à la recherche, jamais aux quantités.
  const shown=r=>r.lines.length?r.lines:[r.article||{title:r.title}]
  const found=board.sales.filter(r=>(!account||account===r.account)&&textMatch(r.article?{...r,lines:shown(r)}:r,search))
  const onDay=value=>found.filter(r=>saleBucket(r)==='dispatch'&&soldOn(r)===value).length
  const match=day?found.filter(r=>soldOn(r)===day):found
  const counts={all:match.filter(r=>saleBucket(r)!=='closed').length}
  for(const r of match){const stage=saleBucket(r);counts[stage]=(counts[stage]||0)+1}
  const rows=sortSales(match.filter(r=>tab==='all'?saleBucket(r)!=='closed':saleBucket(r)===tab),sort)
  const size=32,here=Math.min(page,Math.max(0,Math.ceil(rows.length/size)-1))
  const displayed=rows.slice(here*size,(here+1)*size)
  const picked=rows.filter(r=>selection.keys.has(key(r))),available=picked.filter(printableLabel)
  // Le bouton collectif ne prend que les bordereaux restant à imprimer ; la case d'une ligne permet toujours une réimpression.
  const eligible=rows.filter(r=>printableLabel(r)&&!r.printed&&!r.packed&&!r.localPacked).map(key)
  function printSheets(){
    // Une ligne annulée d'un lot ne va pas dans le colis : elle n'est pas imprimée.
    setSheets(picked.flatMap(r=>shown(r).filter(line=>!closedLine(line)).map(line=>({...line,account:r.account,reference:'Commande '+r.id}))))
  }
  function chooseLabels(){
    setLabels(available.map(r=>({id:r.id,order_id:r.id,account_login:r.account,source:{title:r.title||shown(r)[0].title}})))
  }
  return <><ShopFilters search={search} setSearch={update(setSearch)} hint="Titre, SKU, compte ou n° de commande" account={account} setAccount={update(setAccount)} accounts={accounts}
      sort={sort} setSort={value=>{setSort(value);setPage(0)}} options={[[ 'recent','Ventes récentes'],['due','Échéance la plus proche'],['amount','Montant décroissant']]}/>
    <div className="shop-chips" role="group" aria-label="Jour de vente">{[['','Toutes les ventes',found.filter(r=>saleBucket(r)==='dispatch').length],[today,'Vendues aujourd’hui',onDay(today)],[yesterday,'Vendues hier',onDay(yesterday)]].map(([value,label,count])=>
      <button type="button" key={value} className="shop-button" aria-pressed={day===value} onClick={()=>update(setDay)(value)}>{label} · {count}</button>)}
      <a className="shop-link" href={'#ventes/panier'+(day?'?jour='+day+'&seul=1':'')}>Voir {day?'ce jour':'le reste à commander'} dans le panier SHEIN</a></div>
    <p className="text-sm text-slate-600">{counts.dispatch||0} vente{(counts.dispatch||0)>1?'s':''} à envoyer{day?(day===today?' vendue':' vendue')+((counts.dispatch||0)>1?'s':'')+(day===today?' aujourd’hui':' hier'):''}</p>
    <SelectionBar count={picked.length} totalVisible={rows.length} noun="commandes" selection={selection} pageKeys={displayed.map(key)}>
      {eligible.length>0&&<button className="shop-link" onClick={()=>selection.togglePage(eligible)}>{eligible.every(k=>selection.keys.has(k))?'Décocher':'Cocher'} les bordereaux à imprimer ({eligible.length})</button>}
      <button className="shop-button" disabled={!picked.length} onClick={printSheets}>Fiches articles</button>
      <button className="shop-primary" disabled={!available.length} onClick={chooseLabels}>Imprimer les bordereaux ({available.length})</button>
    </SelectionBar>
    {rows.length?<div className="shop-sales-scroll"><table className="shop-sales"><caption className="sr-only">Ventes et expéditions depuis le 1er octobre 2026</caption>
      <thead><tr><th aria-label="Sélection"></th><th>Articles et SKU</th><th>Compte et vente</th><th>Expédition</th><th>Montant</th></tr></thead>
      <tbody>{displayed.map(r=>{
        const checked=selection.keys.has(key(r)),lines=shown(r),bucket=saleBucket(r)
        return <tr key={key(r)} className={checked?'picked':''}><td className="sale-tick"><input type="checkbox" checked={checked} aria-label={'Sélectionner la commande '+r.id} onChange={()=>selection.toggle(key(r))}/></td>
          <td className="sale-products">{lines.map((line,i)=><div className="sale-product" key={line.id||i}><div className="shop-mini"><ShopCover src={line.photo} title={line.title} small/></div><div>
            <a href={'#ventes?'+new URLSearchParams({id:r.id,account:r.accountId||r.account})}>{line.title||r.title||'Commande'}</a>
            <small>{[closedLine(line)&&'Annulée · ne pas mettre dans le colis',line.sku?'SKU '+line.sku:'SKU à identifier',line.size&&'Taille '+line.size,line.quantity>1&&'× '+line.quantity,line.quantity===null&&'Quantité à vérifier',line.location&&'Emplacement '+line.location].filter(Boolean).join(' · ')}<CopySkuButton key={line.sku} sku={line.sku}/></small></div></div>)}</td>
          <td className="sale-account"><b>{r.account}</b><small>{displaySaleDate(r)}</small></td>
          <td className="sale-state"><span className={'shop-badge '+bucket}>{r.label||salesLabels[bucket]}</span>{(r.packed||r.localPacked)&&<span className="shop-badge complete">Emballée</span>}
            {bucket==='dispatch'&&<small>{r.deadline?'À envoyer avant le '+calendar(r.deadline):'Échéance inconnue'}</small>}
            {bucket==='dispatch'&&<small>{r.printed?'Bordereau déjà imprimé':r.hasLabel?'Bordereau disponible':'Bordereau indisponible'}</small>}</td>
          <td className="sale-price">{price(r.amount,r.currency)}</td></tr>
      })}</tbody></table></div>:<p className="shop-empty">Aucune commande pour cette sélection.</p>}
    <PageBar page={here} setPage={setPage} total={rows.length} size={size}/>
    {available.length>0&&!labels&&<div className="sale-float"><span>{picked.length} en sélection</span><button className="shop-primary" onClick={chooseLabels}>Imprimer les bordereaux ({available.length})</button></div>}
    {labels&&<BatchLabelsDialog lines={labels} original autoPack request={getLabel} onPacked={()=>refresh?.(true)} onClose={()=>setLabels(null)}/>}
    {sheets&&<PrintArticles rows={sheets} onClose={()=>setSheets(null)}/>}
  </>
}
export default function SalesDesk({params}){
  const {board,busy,error,refresh}=useShopBoard(true)
  const cart=params.section==='panier'
  return <main className="shop-work"><ShopHeader title="Ventes et expédition" busy={busy} refresh={refresh}><p>{salesPeriodLabel} · <a href="#dressing/sku">Meilleures ventes par SKU</a></p>
    <nav className="shop-views" aria-label="Ventes"><a href="#ventes" aria-current={!cart?'page':undefined}>Ventes</a><a href="#ventes/panier" aria-current={cart?'page':undefined}>Panier du jour SHEIN</a></nav></ShopHeader>
    {board?.salesCheckedAt&&<p className="text-xs text-slate-600">Dernière vérification des ventes et annulations sur Scalency · {new Date(board.salesCheckedAt).toLocaleString('fr-FR',{timeZone:'Europe/Paris',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})}</p>}
    {error&&<p className="shop-alert" role="alert">{error}</p>}
    {!board&&!error&&<p role="status" className="shop-empty">Chargement des ventes…</p>}
    {board&&(cart?<ScalencyPurchaseCart sales={board.sales} params={params} checkedAt={board.salesCheckedAt} refresh={refresh} busy={busy}/>:<SalesGrid board={board} params={params} refresh={refresh}/>)}
  </main>
}
